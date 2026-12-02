import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, sheets_v4 } from 'googleapis';
import { resolveCredentialFile } from '../config/credentials';
import { Table, padRow } from './table';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

@Injectable()
export class SheetsService implements OnModuleInit {
  private readonly logger = new Logger(SheetsService.name);
  private readonly client: sheets_v4.Sheets;
  readonly spreadsheetId: string;
  private readonly serviceAccountEmail: string;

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
    const res = await this.client.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A1:ZZ`,
    });

    const all = (res.data.values ?? []) as string[][];
    if (all.length === 0) return { header: [], rows: [] };

    const header = all[0].map((h) => String(h).trim());
    const rows = all.slice(1).map((values, i) => ({
      rowNumber: i + 2,
      values: padRow(values.map((v) => (v === null || v === undefined ? '' : String(v))), header.length),
    }));

    return { header, rows };
  }

  async appendRow(tab: string, values: string[]): Promise<number> {
    const res = await this.client.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [values] },
    });

    const updatedRange = res.data.updates?.updatedRange ?? '';
    const match = updatedRange.match(/!A(\d+)/);
    if (!match) throw new Error(`could not determine appended row for ${tab}`);
    return Number(match[1]);
  }

  async appendRows(tab: string, rows: string[][]): Promise<void> {
    if (rows.length === 0) return;
    await this.client.spreadsheets.values.append({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: rows },
    });
  }

  async updateRow(tab: string, rowNumber: number, values: string[]): Promise<void> {
    await this.client.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!A${rowNumber}`,
      valueInputOption: 'RAW',
      requestBody: { values: [values] },
    });
  }

  async updateCell(
    tab: string,
    rowNumber: number,
    columnIndex: number,
    value: string,
  ): Promise<void> {
    const column = columnLetter(columnIndex);
    await this.client.spreadsheets.values.update({
      spreadsheetId: this.spreadsheetId,
      range: `${tab}!${column}${rowNumber}`,
      valueInputOption: 'RAW',
      requestBody: { values: [[value]] },
    });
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
