import { Injectable, Logger } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';

export interface MailMessage {
  to: string;
  subject: string;
  body: string;
  replyTo?: string;
}

export interface MailResult {
  id: string;
  provider: 'resend' | 'smtp';
  deliveredTo: string;
  redirected: boolean;
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  constructor(private readonly settings: SettingsService) {}

  async send(message: MailMessage): Promise<MailResult> {
    const override = this.settings.mailToOverride;
    const to = override ?? message.to;
    const redirected = Boolean(override && override !== message.to);
    const from = process.env.MAIL_FROM ?? 'Restock Agent <onboarding@resend.dev>';

    const provider = this.settings.emailProvider;
    if (provider === 'smtp') {
      return this.sendSmtp({ message, to, from, redirected });
    }
    return this.sendResend({ message, to, from, redirected });
  }

  private async sendResend(args: {
    message: MailMessage;
    to: string;
    from: string;
    redirected: boolean;
  }): Promise<MailResult> {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new Error('RESEND_API_KEY is not set');

    const { Resend } = await import('resend');
    const resend = new Resend(apiKey);

    const { data, error } = await resend.emails.send({
      from: args.from,
      to: [args.to],
      subject: args.message.subject,
      text: args.message.body,
      html: toHtml(args.message.body),
      replyTo: args.message.replyTo ? [args.message.replyTo] : undefined,
    });

    if (error) throw new Error(`Resend: ${error.message}`);
    if (!data?.id) throw new Error('Resend returned no message id');

    this.logger.log(`email ${data.id} delivered to ${args.to}`);
    return {
      id: data.id,
      provider: 'resend',
      deliveredTo: args.to,
      redirected: args.redirected,
    };
  }

  private async sendSmtp(args: {
    message: MailMessage;
    to: string;
    from: string;
    redirected: boolean;
  }): Promise<MailResult> {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT ?? 587);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !user || !pass) {
      throw new Error('EMAIL_PROVIDER=smtp but SMTP_HOST / SMTP_USER / SMTP_PASS are not set');
    }

    const nodemailer = await import('nodemailer');
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });

    const info = await transport.sendMail({
      from: args.from,
      to: args.to,
      subject: args.message.subject,
      text: args.message.body,
      html: toHtml(args.message.body),
      replyTo: args.message.replyTo,
    });

    this.logger.log(`email ${info.messageId} delivered to ${args.to} via SMTP`);
    return {
      id: info.messageId,
      provider: 'smtp',
      deliveredTo: args.to,
      redirected: args.redirected,
    };
  }
}

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function toHtml(body: string): string {
  const paragraphs = escapeHtml(body)
    .split(/\n{2,}/)
    .map((block) => `<p style="margin:0 0 12px">${block.replace(/\n/g, '<br/>')}</p>`)
    .join('');

  return `<div style="font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;max-width:560px">${paragraphs}</div>`;
}
