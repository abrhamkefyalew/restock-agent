import { DemandPoint, Forecast, ForecastRisk } from './types';

const DAY_MS = 86_400_000;

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const mean = (values: number[]): number =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;

export const stddev = (values: number[]): number => {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance =
    values.reduce((sum, v) => sum + (v - avg) * (v - avg), 0) /
    (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
};

/** Least-squares slope of y over x = 0..n-1. Units: y per step. */
export function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const xMean = (n - 1) / 2;
  const yMean = mean(values);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = i - xMean;
    numerator += dx * (values[i] - yMean);
    denominator += dx * dx;
  }
  return denominator === 0 ? 0 : numerator / denominator;
}

const dateKey = (date: string): string => date.slice(0, 10);

export function parseDate(date: string, fallback = new Date()): Date {
  const parsed = new Date(`${dateKey(date)}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * DAY_MS);

const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Groups demand history into one total per calendar day, ascending by date.
 * Duplicate rows for a day are summed rather than overwritten.
 */
export function dailyTotals(
  history: DemandPoint[],
): Array<{ date: string; units: number; promotion: boolean }> {
  const byDate = new Map<string, { units: number; promotion: boolean }>();
  for (const point of history) {
    if (!point || !point.sku) continue;
    const key = dateKey(point.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const current = byDate.get(key) ?? { units: 0, promotion: false };
    current.units += Number.isFinite(point.unitsSold) ? point.unitsSold : 0;
    current.promotion = current.promotion || Boolean(point.promotionFlag);
    byDate.set(key, current);
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({ date, units: value.units, promotion: value.promotion }));
}

/**
 * Weekday factors learned from up to eight weeks of history. Index 0 is
 * Sunday, matching Date.getUTCDay(). Factors are clamped so a single week
 * cannot dominate the forecast.
 */
export function weekdayFactors(history: DemandPoint[]): number[] {
  const daily = dailyTotals(history).slice(-56);
  if (daily.length < 7) return [1, 1, 1, 1, 1, 1, 1];

  const sums = [0, 0, 0, 0, 0, 0, 0];
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const day of daily) {
    const weekday = parseDate(day.date).getUTCDay();
    sums[weekday] += day.units;
    counts[weekday] += 1;
  }

  const overall = mean(daily.map((d) => d.units));
  if (overall <= 0) return [1, 1, 1, 1, 1, 1, 1];

  return sums.map((sum, index) => {
    if (counts[index] === 0) return 1;
    const factor = sum / counts[index] / overall;
    return clamp(factor, 0.5, 1.5);
  });
}

/** Standard normal CDF via the Abramowitz-Stegun erf approximation. */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t) *
      Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

export function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/**
 * Expected value of max(0, demand - available) for a normal demand
 * distribution. This is the expected lost units, which is what margin at risk
 * should be based on.
 */
export function expectedShortfall(
  meanDemand: number,
  sigmaDemand: number,
  available: number,
): number {
  if (sigmaDemand <= 0) return Math.max(0, meanDemand - available);
  const z = (available - meanDemand) / sigmaDemand;
  return (
    sigmaDemand * normalPdf(z) + (meanDemand - available) * (1 - normalCdf(z))
  );
}

export interface ForecastInput {
  sku: string;
  avgDailySales7d: number;
  avgDailySales30d?: number;
  onHand: number;
  onOrder?: number;
  leadTimeDays: number;
  history?: DemandPoint[];
  /** Extra demand multiplier for a promotion, e.g. 0.4 for +40%. */
  promotionLift?: number;
  now?: Date;
  serviceLevelZ?: number;
  sigmaFloorPct?: number;
  maxCoverDays?: number;
  /** Damping applied to the trend slope. 0.5 by default. */
  trendDamping?: number;
}

export function forecastDemand(input: ForecastInput): Forecast {
  const now = input.now ?? new Date();
  const leadTimeDays = Math.max(1, Math.round(input.leadTimeDays));
  const z = input.serviceLevelZ ?? 1.65;
  const sigmaFloorPct = input.sigmaFloorPct ?? 0.15;
  const maxCoverDays = input.maxCoverDays ?? 90;
  const damping = input.trendDamping ?? 0.5;
  const history = input.history ?? [];

  const avg7 = Math.max(0, input.avgDailySales7d);
  const avg30 = Math.max(0, input.avgDailySales30d ?? avg7);
  const blended = 0.6 * avg7 + 0.4 * avg30;
  const base = blended * (1 + Math.max(0, input.promotionLift ?? 0));

  const factors = weekdayFactors(history);
  const daily = dailyTotals(history).slice(-28);
  const slope = linearSlope(daily.map((d) => d.units));
  const dampedSlope = slope * damping;

  // Residuals remove the weekday pattern and the trend before measuring noise.
  const residuals = daily.map((point, index) => {
    const weekday = parseDate(point.date).getUTCDay();
    const fitted = base * factors[weekday] + dampedSlope * index;
    return point.units - fitted;
  });
  const residualSigma = stddev(residuals);
  const sigma = Math.max(residualSigma, base * sigmaFloorPct);

  const horizon: number[] = [];
  for (let h = 1; h <= leadTimeDays; h += 1) {
    const weekday = addDays(now, h).getUTCDay();
    const raw = base * factors[weekday] + dampedSlope * h;
    horizon.push(base > 0 ? clamp(raw, 0, base * 2) : 0);
  }

  const leadTimeDemand = horizon.reduce((sum, v) => sum + v, 0);
  const dailyDemand = leadTimeDemand / leadTimeDays;

  const sigmaLead = sigma * Math.sqrt(leadTimeDays);
  const safetyStock = z * sigmaLead;
  const reorderPoint = leadTimeDemand + safetyStock;

  const available = Math.max(0, input.onHand) + Math.max(0, input.onOrder ?? 0);
  const stockoutRisk =
    sigmaLead <= 0
      ? available < leadTimeDemand
        ? 1
        : 0
      : clamp(1 - normalCdf((available - leadTimeDemand) / sigmaLead), 0, 1);

  const rawCover = dailyDemand > 0 ? Math.max(0, input.onHand) / dailyDemand : Number.POSITIVE_INFINITY;
  const daysOfCover = Number.isFinite(rawCover)
    ? Math.min(rawCover, maxCoverDays)
    : maxCoverDays;
  const projectedStockout = Number.isFinite(rawCover)
    ? isoDate(addDays(now, rawCover))
    : null;

  return {
    sku: input.sku,
    baseDailyDemand: round2(base),
    trendPerDay: round2(dampedSlope),
    weekdayFactor: round2(factors[now.getUTCDay()]),
    dailyDemand: round2(dailyDemand),
    sigma: round2(sigma),
    leadTimeDays,
    leadTimeDemand: round2(leadTimeDemand),
    safetyStock: round2(safetyStock),
    reorderPoint: round2(reorderPoint),
    daysOfCover: round1(daysOfCover),
    projectedStockout,
    stockoutRisk: round2(stockoutRisk),
    serviceLevelZ: z,
    confidenceBand: {
      low: round2(Math.max(0, leadTimeDemand - 1.96 * sigmaLead)),
      high: round2(leadTimeDemand + 1.96 * sigmaLead),
    },
    inputs: {
      avgDailySales7d: avg7,
      avgDailySales30d: avg30,
      onHand: input.onHand,
      onOrder: input.onOrder ?? 0,
    },
  };
}

export function forecastRiskStatus(
  forecast: Forecast,
  safetyStockDays = 3,
): ForecastRisk {
  const cover = forecast.daysOfCover;
  if (forecast.stockoutRisk >= 0.5 || cover < forecast.leadTimeDays) {
    return 'critical';
  }
  if (
    forecast.stockoutRisk >= 0.2 ||
    cover < forecast.leadTimeDays + safetyStockDays
  ) {
    return 'at_risk';
  }
  return 'healthy';
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;
