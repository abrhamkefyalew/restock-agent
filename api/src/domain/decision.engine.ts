import {
  BudgetAllocationLine,
  DecisionTrace,
  DemandPoint,
  Forecast,
  ForecastRisk,
  InventoryRow,
  SourcingAllocation,
  SourcingResult,
  SupplierQuote,
  SupplierRow,
} from './types';
import {
  forecastDemand,
  forecastRiskStatus,
} from './forecast.engine';
import { applyGuardrails } from './guardrails';
import { sourceSuppliers } from './sourcing.engine';
import { buildDecisionTrace } from './trace';

export interface PlanSettings {
  safetyStockDays: number;
  reviewWindowDays: number;
  maxCoverDays: number;
  poCeilingEtb: number;
  serviceLevelZ?: number;
  splitSavingThresholdPct?: number;
  maxSuppliersPerSku?: number;
}

export interface SkuPlanInput {
  item: InventoryRow;
  quotes: SupplierQuote[];
  suppliers: SupplierRow[];
  history?: DemandPoint[];
  memoryBias?: Record<string, number>;
  settings: PlanSettings;
  now?: Date;
  traceId?: string;
  budgetLine?: BudgetAllocationLine | null;
  /**
   * Replaces the computed target quantity before sourcing runs.
   *
   * Used to price the model's proposal through exactly the same guardrails as
   * the code plan. The AI option can therefore never skip the MOQ, the pack
   * size, the cover cap or the purchase order ceiling.
   */
  quantityOverride?: number;
}

export interface SkuPlan {
  sku: string;
  name: string;
  category: string;
  forecast: Forecast;
  risk: ForecastRisk;
  action: 'order' | 'none' | 'blocked';
  sourcing: SourcingResult | null;
  allocations: SourcingAllocation[];
  quantity: number;
  totalEtb: number;
  guardrailNotes: string[];
  memoryApplied: boolean;
  trace: DecisionTrace;
}

/**
 * The deterministic decision for one SKU: forecast -> risk -> source -> guardrail
 * -> trace. It does not write and does not call the model.
 */
export function planSku(input: SkuPlanInput): SkuPlan {
  const now = input.now ?? new Date();
  const { item, settings } = input;

  const forecast = forecastDemand({
    sku: item.sku,
    avgDailySales7d: item.avgDailySales,
    avgDailySales30d: item.avgDailySales30d,
    onHand: item.onHand,
    onOrder: item.onOrder ?? 0,
    leadTimeDays: item.leadTimeDays,
    history: input.history ?? [],
    now,
    serviceLevelZ: settings.serviceLevelZ,
    maxCoverDays: settings.maxCoverDays,
  });
  const risk = forecastRiskStatus(forecast, settings.safetyStockDays);
  const traceId = input.traceId ?? `trace-${item.sku}-${now.getTime()}`;

  if (risk === 'healthy') {
    return {
      sku: item.sku,
      name: item.name,
      category: item.category,
      forecast,
      risk,
      action: 'none',
      sourcing: null,
      allocations: [],
      quantity: 0,
      totalEtb: 0,
      guardrailNotes: [],
      memoryApplied: false,
      trace: buildDecisionTrace({
        traceId,
        sku: item.sku,
        createdAt: now.toISOString(),
        forecast,
        memory: { applied: false, detail: null },
      }),
    };
  }

  const computedQty = Math.max(
    0,
    Math.ceil(
      forecast.reorderPoint - item.onHand - (item.onOrder ?? 0),
    ),
  );

  // A quantity override comes from the model. It is only ever used as the
  // input to sourcing, so the guardrails below still decide what is legal.
  const overrideQty =
    Number.isFinite(input.quantityOverride) && (input.quantityOverride ?? 0) > 0
      ? Math.ceil(input.quantityOverride as number)
      : null;
  const requiredQty = overrideQty ?? computedQty;

  if (requiredQty <= 0) {
    return {
      sku: item.sku,
      name: item.name,
      category: item.category,
      forecast,
      risk,
      action: 'none',
      sourcing: null,
      allocations: [],
      quantity: 0,
      totalEtb: 0,
      guardrailNotes: ['reorder point is already covered'],
      memoryApplied: false,
      trace: buildDecisionTrace({
        traceId,
        sku: item.sku,
        createdAt: now.toISOString(),
        forecast,
        memory: { applied: false, detail: null },
      }),
    };
  }

  const sourcing = sourceSuppliers({
    sku: item.sku,
    requiredQty,
    daysUntilStockout: forecast.daysOfCover,
    today: now,
    quotes: input.quotes,
    suppliers: input.suppliers,
    config: {
      splitSavingThresholdPct: settings.splitSavingThresholdPct,
      maxSuppliersPerSku: settings.maxSuppliersPerSku,
      memoryBias: input.memoryBias,
    },
  });

  const adjusted: SourcingAllocation[] = [];
  const notes: string[] = [];
  let totalEtb = 0;

  for (let index = 0; index < sourcing.allocations.length; index += 1) {
    const allocation = sourcing.allocations[index];
    const quote = input.quotes.find((q) => q.quoteId === allocation.quoteId);
    if (!quote) continue;

    const guard = applyGuardrails({
      proposedQuantity: allocation.quantity,
      avgDailySales: forecast.dailyDemand,
      leadTimeDays: quote.leadTimeDays,
      packSize: quote.packSize,
      moq: quote.moq,
      unitCostEtb: allocation.landedCostEtb,
      // Only the first line sees the existing stock; later lines only add to it.
      onHand: index === 0 ? item.onHand : 0,
      maxCoverDays: settings.maxCoverDays,
      safetyStockDays: settings.safetyStockDays,
      poCeilingEtb: settings.poCeilingEtb,
    });

    notes.push(
      ...guard.notes.map(
        (note) => `${allocation.supplierName}${index ? ' (split)' : ''}: ${note}`,
      ),
    );

    if (guard.blocked || guard.quantity <= 0) continue;

    adjusted.push({
      ...allocation,
      quantity: guard.quantity,
      lineTotalEtb: guard.totalEtb,
      isSplit: sourcing.split,
    });
    totalEtb += guard.totalEtb;
  }

  const quantity = adjusted.reduce((sum, a) => sum + a.quantity, 0);
  const memoryApplied = sourcing.candidates.some(
    (c) => (input.memoryBias?.[c.supplierId] ?? 0) > 0,
  );

  const trace = buildDecisionTrace({
    traceId,
    sku: item.sku,
    createdAt: now.toISOString(),
    forecast,
    candidates: sourcing.candidates,
    allocations: adjusted.length ? adjusted : sourcing.allocations,
    guardrails: {
      quantity,
      totalEtb: Math.round(totalEtb * 100) / 100,
      blocked: adjusted.length === 0,
      notes,
    },
    budget: input.budgetLine ?? null,
    memory: memoryApplied
      ? {
          applied: true,
          detail: `a bounded price objection from earlier rejections adjusted the supplier score`,
        }
      : { applied: false, detail: null },
  });

  return {
    sku: item.sku,
    name: item.name,
    category: item.category,
    forecast,
    risk,
    action: adjusted.length === 0 ? 'blocked' : 'order',
    sourcing,
    allocations: adjusted,
    quantity,
    totalEtb: Math.round(totalEtb * 100) / 100,
    guardrailNotes: notes,
    memoryApplied,
    trace,
  };
}
