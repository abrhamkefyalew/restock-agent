/* Quick connectivity check: can the service account read the Sheet? */
const path = require('path');
const { google } = require(path.join(__dirname, '..', 'api', 'node_modules', 'googleapis'));

const SHEET_ID = process.argv[2];

(async () => {
  const auth = new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, '..', 'secrets', 'service-account.json'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const client = await auth.getClient();
  console.log('auth as :', client.email || '(service account)');

  const sheets = google.sheets({ version: 'v4', auth });

  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
  console.log('title   :', meta.data.properties.title);
  console.log('tabs    :', meta.data.sheets.map((s) => s.properties.title).join(', '));

  for (const tab of ['inventory', 'suppliers', 'purchase_orders', 'activity_log', 'runs']) {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: `${tab}!A1:Z2`,
    });
    const rows = res.data.values || [];
    console.log(`${tab.padEnd(15)} header=${rows[0] ? rows[0].length : 0} cols, dataRows=${Math.max(0, rows.length - 1)}`);
  }
})().catch((err) => {
  console.error('FAILED:', err.message);
  process.exit(1);
});
