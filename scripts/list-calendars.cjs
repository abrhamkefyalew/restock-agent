/* List every calendar the service account can see - avoids copying the ID by hand. */
const path = require('path');
const { google } = require(path.join(__dirname, '..', 'api', 'node_modules', 'googleapis'));

(async () => {
  const auth = new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, '..', 'secrets', 'service-account.json'),
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });
  const calendar = google.calendar({ version: 'v3', auth });

  const res = await calendar.calendarList.list({ maxResults: 50 });
  const items = res.data.items || [];
  if (!items.length) console.log('no calendars visible to the service account');
  for (const c of items) {
    console.log(`${c.id}\n    summary=${c.summary}  access=${c.accessRole}  tz=${c.timeZone}`);
  }
})().catch((e) => console.error('FAILED:', e.message));
