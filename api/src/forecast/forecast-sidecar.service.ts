import { Injectable, Logger } from '@nestjs/common';
import {
  forecastDemand,
  ForecastInput,
} from '../domain/forecast.engine';
import { DemandPoint, Forecast } from '../domain/types';

export interface ForecastResult {
  source: 'python' | 'typescript';
  forecast: Forecast;
  /** Present only when a configured sidecar failed and the fallback ran. */
  fallbackReason?: string;
}

const DEFAULT_TIMEOUT_MS = 1500;

function timeoutMs(): number {
  const value = Number(process.env.FORECAST_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Reject partial or malformed sidecar payloads instead of trusting them. */
function asForecast(value: unknown): Forecast | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<Forecast>;
  const numbers = [
    'baseDailyDemand',
    'trendPerDay',
    'weekdayFactor',
    'dailyDemand',
    'sigma',
    'leadTimeDays',
    'leadTimeDemand',
    'safetyStock',
    'reorderPoint',
    'daysOfCover',
    'stockoutRisk',
    'serviceLevelZ',
  ] as const;

  if (numbers.some((key) => !isFiniteNumber(candidate[key]))) return null;
  if (
    !candidate.confidenceBand ||
    !isFiniteNumber(candidate.confidenceBand.low) ||
    !isFiniteNumber(candidate.confidenceBand.high)
  ) {
    return null;
  }
  if (
    !candidate.inputs ||
    !isFiniteNumber(candidate.inputs.onHand) ||
    !isFiniteNumber(candidate.inputs.onOrder)
  ) {
    return null;
  }
  if (typeof candidate.sku !== 'string') return null;
  return candidate as Forecast;
}

function serialize(input: ForecastInput) {
  const history: Array<Partial<DemandPoint>> = (input.history ?? []).map((point) => ({
    sku: point.sku,
    date: point.date,
    unitsSold: point.unitsSold,
    promotionFlag: point.promotionFlag,
  }));
  return {
    sku: input.sku,
    avgDailySales7d: input.avgDailySales7d,
    avgDailySales30d: input.avgDailySales30d,
    onHand: input.onHand,
    onOrder: input.onOrder ?? 0,
    leadTimeDays: input.leadTimeDays,
    history,
    promotionLift: input.promotionLift,
    serviceLevelZ: input.serviceLevelZ,
    sigmaFloorPct: input.sigmaFloorPct,
    maxCoverDays: input.maxCoverDays,
    trendDamping: input.trendDamping,
  };
}

@Injectable()
export class ForecastSidecarService {
  private readonly logger = new Logger(ForecastSidecarService.name);

  async forecast(input: ForecastInput): Promise<ForecastResult> {
    const local = forecastDemand(input);
    const baseUrl = process.env.FORECAST_SIDECAR_URL?.trim();
    if (!baseUrl) return { source: 'typescript', forecast: local };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs());
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/forecast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serialize(input)),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`sidecar returned HTTP ${response.status}`);
      }
      const body = (await response.json()) as { forecast?: unknown };
      const remote = asForecast(body.forecast);
      if (!remote) throw new Error('sidecar returned an incomplete forecast');
      return {
        source: 'python',
        forecast: { ...remote, sku: remote.sku || input.sku },
      };
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.logger.warn(
        `forecast sidecar unavailable, using TypeScript fallback: ${reason}`,
      );
      return { source: 'typescript', forecast: local, fallbackReason: reason };
    } finally {
      clearTimeout(timer);
    }
  }
}
