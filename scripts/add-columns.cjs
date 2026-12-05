/*
 * Append missing header columns to an existing Google Sheets tab.
 *
 *   node scripts/add-columns.cjs            # add what is missing
 *   node scripts/add-columns.cjs --dry-run  # report only
 *
 * This never clears a tab, never rewrites a data row and never touches a
 * value. It only extends the header row, so an existing demo sheet keeps its
 * purchase orders. Re-running it is a no-op once the columns exist.
 */
const fs = require('fs');
const path = require('path');
const { google } = (() => {
  const candidates = [
    path.join(__dirname, '..', 'api', 'node_modules', 'googleapis'),
    path.join(__dirname, '..', 'node_modules', 'googleapis'),
    'googleapis',
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      /* try the next location; Docker mounts this script at /app/scripts */
    }
  }
  throw new Error('googleapis not found; run npm ci in api or the repo root');
})();

const ROOT = path.join(__dirname, '..');
const DRY_RUN = process.argv.includes('--dry-run');

/** Columns the v3 comparison feature needs, per tab. */
const REQUIRED = {
  purchase_orders: [
    'plan_options',
    'chosen_path',
    'chosen_by',
    'chosen_at',
    'ai_decision_trace',
  ],
};

function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return {};
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

/** 1 -> A, 26 -> Z, 27 -> AA. */
function columnLetter(index) {
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

(async () => {
  const env = loadEnv();
  const sheetId = process.env.GOOGLE_SHEET_ID || env.GOOGLE_SHEET_ID;
  const keyFile =
    process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    'secrets/service-account.json';

  if (!sheetId) throw new Error('GOOGLE_SHEET_ID is not set in .env');

  const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(ROOT, keyFile),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
  const sheets = google.sheets({ version: 'v4', auth });

  let changed = 0;

  for (const [tab, required] of Object.entries(REQUIRED)) {
    const current = await sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `${tab}!1:1`,
    });
    const header = (current.data.values?.[0] ?? []).map((value) =>
      String(value).trim(),
    );

    if (header.length === 0) {
      console.log(`${tab}: no header row, skipped`);
      continue;
    }

    const missing = required.filter((column) => !header.includes(column));
    if (missing.length === 0) {
      console.log(`${tab}: up to date (${header.length} columns)`);
      continue;
    }

    const lastNamed = header.reduce(
      (last, value, index) => (value ? index : last),
      -1,
    );
    const start = columnLetter(lastNamed + 2);
    const end = columnLetter(lastNamed + 1 + missing.length);
    console.log(
      `${tab}: adding ${missing.join(', ')} at ${start}1:${end}1`,
    );

    if (DRY_RUN) continue;

    // A fresh sheet can be narrower than its header row suggests. Grow the
    // grid first, otherwise Sheets rejects the header write with a 400.
    const meta = await sheets.spreadsheets.get({
      spreadsheetId: sheetId,
      fields: 'sheets.properties(sheetId,title,gridProperties.columnCount)',
    });
    const properties = (meta.data.sheets || []).find(
      (sheet) => sheet.properties?.title === tab,
    )?.properties;
    const currentColumns = properties?.gridProperties?.columnCount ?? 0;
    const requiredColumns = lastNamed + 1 + missing.length;
    if (properties && currentColumns < requiredColumns) {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [
            {
              appendDimension: {
                sheetId: properties.sheetId ?? 0,
                dimension: 'COLUMNS',
                length: requiredColumns - currentColumns,
              },
            },
          ],
        },
      });
      console.log(
        `${tab}: widened grid ${currentColumns} -> ${requiredColumns} columns`,
      );
    }

    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${tab}!${start}1:${end}1`,
      valueInputOption: 'RAW',
      requestBody: { values: [missing] },
    });
    changed += missing.length;
  }

  console.log(
    DRY_RUN
      ? '\nDry run: nothing written.'
      : `\nDone. ${changed} column(s) added. No data rows were touched.`,
  );
})().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
