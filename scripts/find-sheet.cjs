/* Find the Restock Agent spreadsheet the service account can see. */
const path = require('path');
const { google } = require(path.join(__dirname, '..', 'api', 'node_modules', 'googleapis'));

(async () => {
  const auth = new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, '..', 'secrets', 'service-account.json'),
    scopes: ['https://www.googleapis.com/auth/drive.metadata.readonly'],
  });
  const drive = google.drive({ version: 'v3', auth });
  const res = await drive.files.list({
    q: "mimeType='application/vnd.google-apps.spreadsheet'",
    fields: 'files(id,name)',
    pageSize: 20,
  });
  const files = res.data.files || [];
  if (!files.length) {
    console.log('service account sees no spreadsheets');
  }
  files.forEach((f) => console.log(`${f.id}  ${f.name}`));
})().catch((e) => console.error('DRIVE ERR:', e.message));
