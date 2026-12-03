import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface GuardrailSettings {
  poCeilingEtb: number;
  maxCoverDays: number;
  safetyStockDays: number;
  reviewWindowDays: number;
}

@Injectable()
export class SettingsService {
  constructor(private readonly config: ConfigService) {}

  private number(key: string, fallback: number): number {
    const raw = this.config.get<string>(key);
    if (raw === undefined || raw === '') return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  get guardrails(): GuardrailSettings {
    return {
      poCeilingEtb: this.number('PO_CEILING_ETB', 50_000),
      maxCoverDays: this.number('MAX_COVER_DAYS', 90),
      safetyStockDays: this.number('SAFETY_STOCK_DAYS', 3),
      reviewWindowDays: this.number('REVIEW_WINDOW_DAYS', 14),
    };
  }

  get primaryModel(): string {
    return this.config.get<string>('GEMINI_MODEL') ?? 'gemini-3.8-flash';
  }

  get fallbackModel(): string {
    return this.config.get<string>('GEMINI_FALLBACK_MODEL') ?? 'gemini-3.5-flash-lite';
  }

  get emailProvider(): string {
    return this.config.get<string>('EMAIL_PROVIDER') ?? 'resend';
  }

  get mailToOverride(): string | null {
    const value = this.config.get<string>('MAIL_TO_OVERRIDE');
    return value && value.trim() !== '' ? value.trim() : null;
  }

  /** Recipient for the post-scan digest. Falls back to the test redirect. */
  get managerEmail(): string | null {
    const value = this.config.get<string>('MANAGER_EMAIL');
    return value && value.trim() !== '' ? value.trim() : this.mailToOverride;
  }

  snapshot() {
    return {
      poCeilingEtb: this.guardrails.poCeilingEtb,
      maxCoverDays: this.guardrails.maxCoverDays,
      safetyStockDays: this.guardrails.safetyStockDays,
      reviewWindowDays: this.guardrails.reviewWindowDays,
      model: this.primaryModel,
      fallbackModel: this.fallbackModel,
      emailProvider: this.emailProvider,
      mailToOverride: this.mailToOverride,
    };
  }
}
