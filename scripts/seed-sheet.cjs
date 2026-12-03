/*
 * Seed the Google Sheet from ./seed/*.csv.
 *
 *   node scripts/seed-sheet.cjs            # write everything
 *   node scripts/seed-sheet.cjs --dry-run  # parse and report only
 *   node scripts/seed-sheet.cjs --only=agent_memory  # one tab only
 *
 * Creates missing tabs, clears each tab, then writes the header and rows in one
 * call. Safe to re-run: the Sheet always ends up matching the CSV files.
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
const SEED = path.join(ROOT, 'seed');
const DRY_RUN = process.argv.includes('--dry-run');
const ONLY = (() => {
  const arg = process.argv.find((value) => value.startsWith('--only='));
  return arg ? arg.slice('--only='.length).trim() : '';
})();

const ALL_TABS = [
  'inventory',
  'suppliers',
  'supplier_quotes',
  'budgets',
  'demand_history',
  'purchase_orders',
  'purchase_order_items',
  'activity_log',
  'runs',
  'agent_memory',
];

const TABS = ONLY ? ALL_TABS.filter((tab) => tab === ONLY) : ALL_TABS;
if (ONLY && TABS.length === 0) {
  throw new Error(
    `unknown tab "${ONLY}"; choose one of: ${ALL_TABS.join(', ')}`,
  );
}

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

/** Small RFC4180-ish parser; handles quoted fields and embedded newlines. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || row.length) {
    row.push(field.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows.filter((values) => values.some((value) => value.trim() !== ''));
}

function readSeed(tab) {
  const file = path.join(SEED, `${tab}.csv`);
  if (!fs.existsSync(file)) throw new Error(`missing seed file: ${file}`);
  return parseCsv(fs.readFileSync(file, 'utf8'));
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

  const data = new Map(TABS.map((tab) => [tab, readSeed(tab)]));
  for (const [tab, rows] of data) {
    console.log(
      `${tab.padEnd(22)} ${String(rows[0]?.length ?? 0).padStart(2)} cols  ${String(
        Math.max(0, rows.length - 1),
      ).padStart(5)} rows`,
    );
  }
  if (DRY_RUN) {
    console.log('\nDry run: nothing written.');
    return;
  }

  const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId });
  const existing = new Set(
    (meta.data.sheets || []).map((sheet) => sheet.properties.title),
  );
  const missing = TABS.filter((tab) => !existing.has(tab));

  if (missing.length) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: missing.map((title) => ({
          addSheet: { properties: { title } },
        })),
      },
    });
    console.log(`\nCreated tabs: ${missing.join(', ')}`);
  }

  for (const [tab, rows] of data) {
    await sheets.spreadsheets.values.clear({
      spreadsheetId: sheetId,
      range: `${tab}!A1:ZZ`,
    });
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `${tab}!A1`,
      valueInputOption: 'RAW',
      requestBody: { values: rows },
    });
    console.log(`wrote ${tab}: ${rows.length} rows`);
  }

  console.log(`\nDone. Sheet ${sheetId} now matches ./seed.`);
})().catch((error) => {
  console.error('SEED FAILED:', error.message);
  process.exit(1);
});
