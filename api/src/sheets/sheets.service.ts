import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, sheets_v4 } from 'googleapis';
import { resolveCredentialFile } from '../config/credentials';
import { Table, padRow } from './table';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

/**
 * A short read cache. One dashboard page load can touch the same tab several
 * times (inventory, quotes, demand), and the Sheets API allows only a few
 * dozen reads per minute. Five seconds coalesces a burst without making a
 * manual Sheet edit feel stale. Every write through this service invalidates
 * the tab immediately, so the app never reads its own stale write.
 */
const TABLE_CACHE_MS = 5_000;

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
  }

  async readTable(tab: string): Promise<Table> {
    const cached = this.tableCache.get(tab);
    if (cached && Date.now() - cached.at < TABLE_CACHE_MS) {
      return cached.table;
    }
    const pending = this.inFlight.get(tab);
    if (pending) return pending;

    const generation = this.generation.get(tab) ?? 0;

    const request = this.client.spreadsheets.values
      .get({
        spreadsheetId: this.spreadsheetId,
        range: `${tab}!A1:ZZ`,
      })
      .then((res) => {
        const all = (res.data.values ?? []) as string[][];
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

  private invalidate(tab: string): void {
    this.tableCache.delete(tab);
    this.inFlight.delete(tab);
    this.generation.set(tab, (this.generation.get(tab) ?? 0) + 1);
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
