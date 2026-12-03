import { DemandPoint, Forecast } from './types';
import {
  expectedShortfall,
  forecastDemand,
  ForecastInput,
} from './forecast.engine';

export interface ScenarioSkuInput {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  onHand: number;
  onOrder?: number;
  avgDailySales7d: number;
  avgDailySales30d?: number;
  leadTimeDays: number;
  unitCostEtb: number;
  unitPriceEtb?: number;
  packSize?: number;
  moq?: number;
}

export interface ScenarioInput {
  items: ScenarioSkuInput[];
  /** 1.4 means a 40% demand spike. */
  demandMultiplier?: number;
  /** Extra days added to the lead time of delayed suppliers. */
  leadTimeDelayDays?: number;
  delayedSupplierIds?: string[];
  /** Fallback gross margin per unit, as a fraction of unit cost. */
  defaultMarginPct?: number;
  budgetEtb?: number;
  now?: Date;
  historyBySku?: Record<string, DemandPoint[]>;
}

export interface ScenarioSnapshot {
  dailyDemand: number;
  leadTimeDays: number;
  leadTimeDemand: number;
  daysOfCover: number;
  stockoutRisk: number;
  expectedLostUnits: number;
  marginAtRiskEtb: number;
}

export interface ScenarioLine {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  baseline: ScenarioSnapshot;
  scenario: ScenarioSnapshot;
  recommendedQty: number;
  recommendedSpendEtb: number;
  marginAtRiskAfterEtb: number;
  marginProtectedEtb: number;
}

export interface ScenarioResult {
  demandMultiplier: number;
  leadTimeDelayDays: number;
  totals: {
    baselineMarginAtRiskEtb: number;
    scenarioMarginAtRiskEtb: number;
    recommendedSpendEtb: number;
    marginProtectedEtb: number;
    budgetEtb: number | null;
    withinBudget: boolean;
  };
  lines: ScenarioLine[];
  notes: string[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const ceilToMultiple = (value: number, multiple: number): number =>
  multiple > 0 ? Math.ceil(value / multiple) * multiple : Math.ceil(value);

function marginPerUnit(item: ScenarioSkuInput, fallbackPct: number): number {
  if (
    Number.isFinite(item.unitPriceEtb) &&
    (item.unitPriceEtb as number) > item.unitCostEtb
  ) {
    return (item.unitPriceEtb as number) - item.unitCostEtb;
  }
  return item.unitCostEtb * fallbackPct;
}

function snapshotOf(
  forecast: Forecast,
  item: ScenarioSkuInput,
  fallbackMarginPct: number,
): ScenarioSnapshot {
  const margin = marginPerUnit(item, fallbackMarginPct);
  const sigmaLead = forecast.sigma * Math.sqrt(forecast.leadTimeDays);
  const available =
    Math.max(0, item.onHand) + Math.max(0, item.onOrder ?? 0);
  const lost = expectedShortfall(
    forecast.leadTimeDemand,
    sigmaLead,
    available,
  );
  return {
    dailyDemand: forecast.dailyDemand,
    leadTimeDays: forecast.leadTimeDays,
    leadTimeDemand: forecast.leadTimeDemand,
    daysOfCover: forecast.daysOfCover,
    stockoutRisk: forecast.stockoutRisk,
    expectedLostUnits: round2(lost),
    marginAtRiskEtb: round2(lost * margin),
  };
}

/**
 * Read-only what-if. It runs the same forecast engine with changed inputs and
 * reports the margin at risk before and after the recommended order. It never
 * writes and never sends.
 */
export function simulateScenario(input: ScenarioInput): ScenarioResult {
  const now = input.now ?? new Date();
  const multiplier = Math.max(0, input.demandMultiplier ?? 1);
  const delay = Math.max(0, input.leadTimeDelayDays ?? 0);
  const delayed = new Set(input.delayedSupplierIds ?? []);
  const fallbackMarginPct = input.defaultMarginPct ?? 0.35;

  const lines: ScenarioLine[] = [];
  const notes: string[] = [];

  for (const item of input.items) {
    const history = input.historyBySku?.[item.sku] ?? [];
    const baseInput: ForecastInput = {
      sku: item.sku,
      avgDailySales7d: item.avgDailySales7d,
      avgDailySales30d: item.avgDailySales30d,
      onHand: item.onHand,
      onOrder: item.onOrder ?? 0,
      leadTimeDays: item.leadTimeDays,
      history,
      now,
    };
    const baselineForecast = forecastDemand(baseInput);

    const scenarioLead = delayed.has(item.supplierId)
      ? item.leadTimeDays + delay
      : item.leadTimeDays;
    const scenarioForecast = forecastDemand({
      ...baseInput,
      avgDailySales7d: item.avgDailySales7d * multiplier,
      avgDailySales30d: (item.avgDailySales30d ?? item.avgDailySales7d) * multiplier,
      leadTimeDays: scenarioLead,
    });

    const baseline = snapshotOf(baselineForecast, item, fallbackMarginPct);
    const scenario = snapshotOf(scenarioForecast, item, fallbackMarginPct);

    const need = Math.max(
      0,
      scenarioForecast.reorderPoint -
        item.onHand -
        (item.onOrder ?? 0),
    );
    const pack = item.packSize && item.packSize > 0 ? item.packSize : 1;
    const moq = Math.max(0, item.moq ?? 0);
    let recommendedQty = need > 0 ? ceilToMultiple(Math.ceil(need), pack) : 0;
    if (recommendedQty > 0 && recommendedQty < moq) {
      recommendedQty = ceilToMultiple(moq, pack);
    }

    const spend = round2(recommendedQty * item.unitCostEtb);
    const sigmaLead = scenarioForecast.sigma * Math.sqrt(scenarioForecast.leadTimeDays);
    const availableAfter =
      Math.max(0, item.onHand) +
      Math.max(0, item.onOrder ?? 0) +
      recommendedQty;
    const lostAfter = expectedShortfall(
      scenarioForecast.leadTimeDemand,
      sigmaLead,
      availableAfter,
    );
    const margin = marginPerUnit(item, fallbackMarginPct);
    const marginAfter = round2(lostAfter * margin);

    lines.push({
      sku: item.sku,
      name: item.name,
      category: item.category,
      supplierId: item.supplierId,
      baseline,
      scenario,
      recommendedQty,
      recommendedSpendEtb: spend,
      marginAtRiskAfterEtb: marginAfter,
      marginProtectedEtb: round2(scenario.marginAtRiskEtb - marginAfter),
    });
  }

  const totals = {
    baselineMarginAtRiskEtb: round2(
      lines.reduce((sum, l) => sum + l.baseline.marginAtRiskEtb, 0),
    ),
    scenarioMarginAtRiskEtb: round2(
      lines.reduce((sum, l) => sum + l.scenario.marginAtRiskEtb, 0),
    ),
    recommendedSpendEtb: round2(
      lines.reduce((sum, l) => sum + l.recommendedSpendEtb, 0),
    ),
    marginProtectedEtb: round2(
      lines.reduce((sum, l) => sum + l.marginProtectedEtb, 0),
    ),
    budgetEtb: input.budgetEtb ?? null,
    withinBudget:
      input.budgetEtb === undefined ||
      lines.reduce((sum, l) => sum + l.recommendedSpendEtb, 0) <= input.budgetEtb,
  };

  if (multiplier !== 1) {
    notes.push(`Demand multiplied by ${multiplier.toFixed(2)}.`);
  }
  if (delay > 0 && delayed.size > 0) {
    notes.push(`Lead time increased by ${delay} days for ${delayed.size} supplier(s).`);
  }
  if (!totals.withinBudget) {
    notes.push(
      `The recommended plan is ${round2(
        totals.recommendedSpendEtb - (input.budgetEtb ?? 0),
      )} ETB over the stated budget cap.`,
    );
  }

  return {
    demandMultiplier: multiplier,
    leadTimeDelayDays: delay,
    totals,
    lines: lines.sort(
      (a, b) => b.scenario.marginAtRiskEtb - a.scenario.marginAtRiskEtb,
    ),
    notes,
  };
}
