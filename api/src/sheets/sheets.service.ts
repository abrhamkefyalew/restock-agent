import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, sheets_v4 } from 'googleapis';
import { resolveCredentialFile } from '../config/credentials';
import { Table, padRow } from './table';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

/**
 * A short read cache. One dashboard page load can touch the same tab several
 * times (inventory, quotes, demand), and the Sheets API allows only a few
 * dozen reads per minute. Thirty seconds keeps a demo session warm: a page
 * opened twice is served from memory, and a cold Sheets read that spikes to
 * several seconds only happens once. Every write through this service
 * invalidates the tab immediately, so the app never reads its own stale write.
 */
const TABLE_CACHE_MS = 30_000;

/**
 * A Sheets read that times out surfaces as a 500 and blanks the dashboard, so a
 * transient network failure gets one retry. The per-request timeout keeps the
 * worst case bounded: two 10-second attempts, not a request that hangs until the
 * browser gives up. A 404 or a permission error fails immediately.
 */
const READ_ATTEMPTS = 2;
const READ_TIMEOUT_MS = 10_000;
const READ_RETRY_MS = 300;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

@Injectable()
export class SheetsService implements OnModuleInit {
  private readonly logger = new Logger(SheetsService.name);
  private readonly client: sheets_v4.Sheets;
  readonly spreadsheetId: string;
  private readonly serviceAccountEmail: string;
  private readonly tableCache = new Map<string, { at: number; table: Table }>();
  private readonly inFlight = new Map<string, Promise<Table>>();
  /**
   * Bumped on every write. A read that started before the write resolves with
   * pre-write rows, so it must not repopulate the cache: otherwise the queue
   * keeps showing an order for five seconds after it was approved.
   */
  private readonly generation = new Map<string, number>();

  constructor(private readonly config: ConfigService) {
    const keyFile = resolveCredentialFile(
      config.get<string>('GOOGLE_SERVICE_ACCOUNT_FILE') ?? 'secrets/service-account.json',
    );

    const auth = new google.auth.GoogleAuth({ keyFile, scopes: SCOPES });
    this.client = google.sheets({ version: 'v4', auth });
    this.spreadsheetId = config.getOrThrow<string>('GOOGLE_SHEET_ID');
    this.serviceAccountEmail =
      config.get<string>('GOOGLE_SERVICE_ACCOUNT_EMAIL') ?? '(unknown)';

    this.logger.log(`sheets client ready, spreadsheet ${this.spreadsheetId}`);
  }

  async onModuleInit(): Promise<void> {
    try {
      const meta = await this.client.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields: 'properties.title,sheets.properties.title',
      });
      const tabs = (meta.data.sheets ?? []).map((s) => s.properties?.title);
      this.logger.log(`connected to "${meta.data.properties?.title}" as ${this.serviceAccountEmail}`);
      this.logger.log(`tabs: ${tabs.join(', ')}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `could not read spreadsheet ${this.spreadsheetId}: ${message}`,
      );
    }

    // Warm the tabs a demo touches first, so the first page load after
    // `docker compose up` is not the slow one. Fire and forget: the server
    // starts serving immediately and a failed warm-up only logs.
    void this.warm();
  }

  private async warm(): Promise<void> {
    const tabs = [
      'inventory',
      'suppliers',
      'supplier_quotes',
      'budgets',
      'demand_history',
      'purchase_orders',
      'purchase_order_items',
      'runs',
      'agent_memory',
      'activity_log',
    ];
    const startedAt = Date.now();
    let failed = 0;
    for (const tab of tabs) {
      try {
        await this.readTable(tab);
      } catch (error) {
        failed += 1;
        this.logger.warn(`warm-up ${tab} failed: ${describeError(error)}`);
      }
    }
    this.logger.log(
      `warmed ${tabs.length - failed}/${tabs.length} tabs in ${Date.now() - startedAt} ms`,
    );
  }

  async readTable(tab: string): Promise<Table> {
    const cached = this.tableCache.get(tab);
    if (cached && Date.now() - cached.at < TABLE_CACHE_MS) {
      return cached.table;
    }
    const pending = this.inFlight.get(tab);
    if (pending) return pending;

    const generation = this.generation.get(tab) ?? 0;

    const request = this.fetchRange(`${tab}!A1:ZZ`)
      .then((data) => {
        const all = (data.values ?? []) as string[][];
        const table =
          all.length === 0
            ? { header: [], rows: [] }
            : {
                header: all[0].map((h) => String(h).trim()),
                rows: all.slice(1).map((values, i) => ({
                  rowNumber: i + 2,
                  values: padRow(
                    values.map((v) =>
                      v === null || v === undefined ? '' : String(v),
                    ),
                    all[0].length,
                  ),
                })),
              };
        // A write may have landed while this read was in flight. Caching the
        // pre-write rows would show a just-approved order in the queue again.
        if ((this.generation.get(tab) ?? 0) === generation) {
          this.tableCache.set(tab, { at: Date.now(), table });
        }
        return table;
      })
      .finally(() => {
        if (this.inFlight.get(tab) === request) this.inFlight.delete(tab);
      });

    this.inFlight.set(tab, request);
    return request;
  }

  /**
   * One range read with bounded retries. A slow Sheets response is the most
   * common transient failure in this app, and it used to blank the dashboard.
   */
  private async fetchRange(range: string): Promise<sheets_v4.Schema$ValueRange> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
      try {
        const res = await this.client.spreadsheets.values.get(
          {
            spreadsheetId: this.spreadsheetId,
            range,
          },
          { timeout: READ_TIMEOUT_MS, retry: false },
        );
        return res.data;
      } catch (error) {
        lastError = error;
        if (attempt === READ_ATTEMPTS || !this.isTransient(error)) throw error;
        this.logger.warn(
          `sheet read ${range} attempt ${attempt} failed (${describeError(error)}), retrying`,
        );
        await new Promise((resolve) => setTimeout(resolve, READ_RETRY_MS * attempt));
      }
    }
    throw lastError;
  }

  private isTransient(error: unknown): boolean {
    const code = (error as { code?: string })?.code ?? '';
    const status = (error as { response?: { status?: number } })?.response?.status ?? 0;
    return (
      ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(
        code,
      ) ||
      status === 429 ||
      status >= 500
    );
  }

  private invalidate(tab: string): void {
    this.tableCache.delete(tab);
    this.inFlight.delete(tab);
    this.generation.set(tab, (this.generation.get(tab) ?? 0) + 1);
  }

  /**
   * Drop every cached read. The demo reset script writes to the Sheet from a
   * child process, so it cannot invalidate a tab itself; without this the
   * dashboard and the scan could read pre-reset rows for up to the cache
   * window. Bumping every generation also stops an in-flight read from
   * repopulating the cache with the old rows.
   */
  clearCache(): void {
    const tabs = new Set([
      ...this.tableCache.keys(),
      ...this.inFlight.keys(),
      ...this.generation.keys(),
    ]);
    for (const tab of tabs) this.invalidate(tab);
  }

  async appendRow(tab: string, values: string[]): Promise<number> {
    this.invalidate(tab);
    const res = await this.client.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [values] },
    });
    this.invalidate(tab);

    const updatedRange = res.data.updates?.updatedRange ?? '';
    const match = updatedRange.match(/!A(\d+)/);
    if (!match) throw new Error(`could not determine appended row for ${tab}`);
    return Number(match[1]);
  }

  async appendRows(tab: string, rows: string[][]): Promise<void> {
    if (rows.length === 0) return;
    this.invalidate(tab);
    await this.client.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: rows },
    });
    this.invalidate(tab);
  }

  async updateRow(tab: string, rowNumber: number, values: string[]): Promise<void> {
    this.invalidate(tab);
    await this.client.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A${rowNumber}`,
      valueInputOption: 'RAW',
      requestBody: { values: [values] },
    });
    this.invalidate(tab);
  }

  async updateCell(
    tab: string,
    rowNumber: number,
    columnIndex: number,
    value: string,
  ): Promise<void> {
    const column = columnLetter(columnIndex);
    this.invalidate(tab);
    await this.client.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!${column}${rowNumber}`,
      valueInputOption: 'RAW',
      requestBody: { values: [[value]] },
    });
    this.invalidate(tab);
  }

  /**
   * Extends a tab's header row with any missing column names.
   *
   * Only the header row is written, so an existing demo sheet keeps every data
   * row. Safe to call repeatedly: once the columns exist it writes nothing.
   */
  async ensureColumns(
    tab: string,
    columns: string[],
  ): Promise<{ added: string[]; present: string[] }> {
    const table = await this.readTable(tab);
    const header = table.header.map((value) => String(value).trim());
    if (header.length === 0) {
      throw new Error(`tab ${tab} has no header row`);
    }

    const added = columns.filter((column) => !header.includes(column));
    const present = columns.filter((column) => header.includes(column));
    if (added.length === 0) return { added, present };

    // The header can contain a blank cell in the middle, and a range read can
    // add a trailing empty cell. Append after the last named column instead of
    // relying on the array length, or the write lands one column too far right.
    const lastNamed = header.reduce(
      (last, value, index) => (value ? index : last),
      -1,
    );
    const start = lastNamed + 2;
    const end = start + added.length - 1;
    await this.ensureGridColumns(tab, end);
    this.invalidate(tab);
    await this.client.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!${columnLetter(start)}1:${columnLetter(end)}1`,
      valueInputOption: 'RAW',
      requestBody: { values: [added] },
    });
    this.invalidate(tab);

    return { added, present };
  }

  /**
   * A new column can fall outside the sheet's grid. Sheets rejects the write
   * instead of growing the tab, so append the missing columns first. This is
   * the difference between the repair button working and returning a 500 on a
   * spreadsheet that has never been widened.
   */
  private async ensureGridColumns(tab: string, required: number): Promise<void> {
    const meta = await this.client.spreadsheets.get({
      spreadsheetId: this.spreadsheetId,
      fields:
        'sheets.properties(sheetId,title,gridProperties.columnCount)',
    });
    const properties = (meta.data.sheets ?? []).find(
      (sheet) => sheet.properties?.title === tab,
    )?.properties;
    const current = properties?.gridProperties?.columnCount ?? 0;
    if (!properties || current >= required) return;

    await this.client.spreadsheets.batchUpdate({
      spreadsheetId: this.spreadsheetId,
      requestBody: {
        requests: [
          {
            appendDimension: {
              sheetId: properties.sheetId ?? 0,
              dimension: 'COLUMNS',
              length: required - current,
            },
          },
        ],
      },
    });
  }

  /**
   * Clears every data row while keeping the header. Used by the learning-loop
   * reset so the tab shape stays valid.
   */
  async clearRows(tab: string, fromRow = 2): Promise<number> {
    const table = await this.readTable(tab);
    const removed = table.rows.length;
    this.invalidate(tab);
    await this.client.spreadsheets.values.clear({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A${fromRow}:ZZ`,
    });
    this.invalidate(tab);
    return removed;
  }
}

export function columnLetter(index: number): string {
  let n = index;
  let letters = '';
  do {
    letters = String.fromCharCode((n % 26) + 65) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
}
