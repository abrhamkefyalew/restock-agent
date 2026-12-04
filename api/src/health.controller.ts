import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'restock-agent-api',
      time: new Date().toISOString(),
      config: {
        sheet: Boolean(process.env.GOOGLE_SHEET_ID),
        gemini: Boolean(process.env.GEMINI_API_KEY),
        calendar: Boolean(process.env.GOOGLE_CALENDAR_ID),
        email: process.env.EMAIL_PROVIDER ?? 'resend',
        resend: Boolean(process.env.RESEND_API_KEY),
        forecast: Boolean(process.env.FORECAST_SIDECAR_URL),
      },
    };
  }
}
