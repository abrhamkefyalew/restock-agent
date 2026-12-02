/* Verify the service account can read AND write the Restock Deliveries calendar. */
const path = require('path');
const { google } = require(path.join(__dirname, '..', 'api', 'node_modules', 'googleapis'));

const CAL_ID = process.argv[2];

(async () => {
  const auth = new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, '..', 'secrets', 'service-account.json'),
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });
  const calendar = google.calendar({ version: 'v3', auth });

  const meta = await calendar.calendars.get({ calendarId: CAL_ID });
  console.log('calendar :', meta.data.summary);
  console.log('timezone :', meta.data.timeZone);

  const created = await calendar.events.insert({
    calendarId: CAL_ID,
    requestBody: {
      summary: 'TEST - restock agent connectivity check',
      start: { dateTime: new Date(Date.now() + 86400000).toISOString() },
      end: { dateTime: new Date(Date.now() + 90000000).toISOString() },
    },
  });
  console.log('write    : OK, event', created.data.id);

  await calendar.events.delete({ calendarId: CAL_ID, eventId: created.data.id });
  console.log('cleanup  : test event deleted');
})().catch((e) => console.error('FAILED:', e.message));
