import { InventoryRow, RiskAssessment, RiskStatus } from './types';

const DAY_MS = 86_400_000;

export const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * days_of_cover = on_hand / avg_daily_sales_7d
 * Infinite when there is no measurable demand, which is correct: it never runs out.
 */
export function daysOfCover(onHand: number, avgDailySales: number): number {
  if (!Number.isFinite(avgDailySales) || avgDailySales <= 0) return Number.POSITIVE_INFINITY;
  if (onHand <= 0) return 0;
  return round1(onHand / avgDailySales);
}

export function classify(
  cover: number,
  leadTimeDays: number,
  safetyStockDays: number,
): RiskStatus {
  if (cover < leadTimeDays) return 'critical';
  if (cover < leadTimeDays + safetyStockDays) return 'at_risk';
  return 'healthy';
}

export interface AssessOptions {
  safetyStockDays: number;
  /** Days of cover to aim for when suggesting a quantity. */
  reviewWindowDays?: number;
  now?: Date;
}

/**
 * Deterministic pre-filter. This decides *whether* a SKU needs attention;
 * the model only decides *how much* and *why*.
 */
export function assessRisk(item: InventoryRow, opts: AssessOptions): RiskAssessment {
  const now = opts.now ?? new Date();
  const reviewWindowDays = opts.reviewWindowDays ?? 14;

  const cover = daysOfCover(item.onHand, item.avgDailySales);
  const status = classify(cover, item.leadTimeDays, opts.safetyStockDays);

  const projectedStockout = Number.isFinite(cover)
    ? new Date(now.getTime() + cover * DAY_MS).toISOString().slice(0, 10)
    : null;

  const targetCoverDays = item.leadTimeDays + opts.safetyStockDays + reviewWindowDays;
  const rawNeed = targetCoverDays * item.avgDailySales - item.onHand;
  const baselineQuantity = Math.max(0, Math.ceil(rawNeed));

  return {
    sku: item.sku,
    name: item.name,
    category: item.category,
    supplierId: item.supplierId,
    onHand: item.onHand,
    onOrder: Math.max(0, item.onOrder ?? 0),
    avgDailySales: item.avgDailySales,
    leadTimeDays: item.leadTimeDays,
    daysOfCover: cover,
    reorderPoint: item.reorderPoint,
    packSize: item.packSize,
    moq: item.moq,
    unitCostEtb: item.unitCostEtb,
    status,
    projectedStockout,
    baselineQuantity,
  };
}

export function assessAll(items: InventoryRow[], opts: AssessOptions): RiskAssessment[] {
  return items.map((item) => assessRisk(item, opts));
}

export function atRiskOnly(items: InventoryRow[], opts: AssessOptions): RiskAssessment[] {
  return assessAll(items, opts)
    .filter((a) => a.status !== 'healthy')
    .sort((a, b) => a.daysOfCover - b.daysOfCover);
}
