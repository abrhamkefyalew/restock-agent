import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, calendar_v3 } from 'googleapis';
import { resolveCredentialFile } from '../config/credentials';
import { addDays, dateOnly } from '../domain/ids';

const SCOPES = ['https://www.googleapis.com/auth/calendar'];

@Injectable()
export class CalendarService {
  private readonly logger = new Logger(CalendarService.name);
  private readonly client: calendar_v3.Calendar;
  private readonly calendarId: string;

  constructor(private readonly config: ConfigService) {
    const keyFile = resolveCredentialFile(
      this.config.get<string>('GOOGLE_SERVICE_ACCOUNT_FILE') ??
        'secrets/service-account.json',
    );
    const auth = new google.auth.GoogleAuth({ keyFile, scopes: SCOPES });
    this.client = google.calendar({ version: 'v3', auth });
    this.calendarId = this.config.getOrThrow<string>('GOOGLE_CALENDAR_ID');
  }

  async bookDelivery(args: {
    poId: string;
    skuName: string;
    quantity: number;
    supplierName: string;
    expectedDelivery: string;
  }): Promise<{ eventId: string; htmlLink: string | null }> {
    const start = args.expectedDelivery;
    const end = dateOnly(addDays(new Date(`${start}T00:00:00Z`), 1));

    const event: calendar_v3.Schema$Event = {
      summary: `Delivery expected - ${args.skuName} (${args.poId})`,
      description: [
        `Purchase order ${args.poId}`,
        `Supplier: ${args.supplierName}`,
        `Quantity: ${args.quantity} x ${args.skuName}`,
        '',
        'Booked automatically by Restock Agent after human approval.',
      ].join('\n'),
      start: { date: start },
      end: { date: end },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 24 * 60 },
          { method: 'popup', minutes: 60 },
        ],
      },
      extendedProperties: {
        private: { restockPoId: args.poId },
      },
    };

    const response = await this.client.events.insert({
      calendarId: this.calendarId,
      requestBody: event,
    });

    if (!response.data.id) throw new Error('calendar returned no event id');

    this.logger.log(`calendar event ${response.data.id} booked for ${args.poId}`);
    return {
      eventId: response.data.id,
      htmlLink: response.data.htmlLink ?? null,
    };
  }
}
