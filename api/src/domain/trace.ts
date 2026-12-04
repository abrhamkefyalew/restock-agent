import {
  BudgetAllocationLine,
  DecisionTrace,
  Forecast,
  SourcingAllocation,
  SupplierCandidate,
  TraceStep,
} from './types';

export interface TraceInput {
  traceId: string;
  sku: string;
  createdAt?: string;
  forecast?: Forecast | null;
  candidates?: SupplierCandidate[];
  allocations?: SourcingAllocation[];
  guardrails?: {
    quantity: number;
    totalEtb: number;
    blocked: boolean;
    notes: string[];
  } | null;
  budget?: BudgetAllocationLine | null;
  memory?: { applied: boolean; detail: string | null };
}

/**
 * Builds the audit trail a manager can challenge. Every step is derived from
 * the same numbers the plan used, so the trace cannot drift from the decision.
 */
export function buildDecisionTrace(input: TraceInput): DecisionTrace {
  const candidates = input.candidates ?? [];
  const allocations = input.allocations ?? [];
  const steps: TraceStep[] = [];

  if (input.forecast) {
    const f = input.forecast;
    steps.push({
      id: 'forecast',
      title: 'Demand forecast and stockout risk',
      detail: `Forecast demand is ${f.dailyDemand} units/day, or ${f.leadTimeDemand} over the ${f.leadTimeDays}-day lead time. Safety stock of ${f.safetyStock} gives a reorder point of ${f.reorderPoint}. Stockout risk over the lead time is ${Math.round(
        f.stockoutRisk * 100,
      )}%.`,
      metrics: {
        baseDailyDemand: f.baseDailyDemand,
        trendPerDay: f.trendPerDay,
        sigma: f.sigma,
        leadTimeDemand: f.leadTimeDemand,
        safetyStock: f.safetyStock,
        reorderPoint: f.reorderPoint,
        daysOfCover: Number.isFinite(f.daysOfCover) ? f.daysOfCover : null,
        stockoutRiskPct: Math.round(f.stockoutRisk * 1000) / 10,
      },
    });
  }

  if (candidates.length) {
    const eligible = candidates.filter((c) => c.eligible);
    const excluded = candidates.filter((c) => !c.eligible);
    steps.push({
      id: 'sourcing',
      title: 'Supplier candidates and hard filters',
      detail: `${eligible.length} quote(s) passed the hard filters and ${excluded.length} were excluded. Scoring weights landed cost, lead time, reliability and MOQ; lower is better.`,
      metrics: {
        eligible: eligible.length,
        excluded: excluded.length,
        excludedReasons: excluded
          .map((c) => `${c.supplierName}: ${c.exclusionReason}`)
          .join(' | ') || null,
      },
    });
  }

  if (allocations.length) {
    steps.push({
      id: 'selection',
      title: allocations.length > 1 ? 'Bounded split across suppliers' : 'Supplier selection',
      detail: allocations
        .map(
          (a) =>
            `${a.supplierName}: ${a.quantity} units at ${a.landedCostEtb} ETB landed, ${a.lineTotalEtb} ETB total, score ${a.score}`,
        )
        .join('; '),
      metrics: {
        suppliers: allocations.map((a) => a.supplierName).join(', '),
        quantity: allocations.reduce((sum, a) => sum + a.quantity, 0),
        totalEtb: allocations.reduce((sum, a) => sum + a.lineTotalEtb, 0),
      },
    });
  }

  if (input.guardrails) {
    const g = input.guardrails;
    steps.push({
      id: 'guardrails',
      title: 'Guardrails applied in fixed order',
      detail: g.blocked
        ? `Blocked: ${g.notes.join('; ') || 'a guardrail rejected the line'}`
        : g.notes.length
          ? `Quantity adjusted to ${g.quantity} (${g.totalEtb} ETB): ${g.notes.join('; ')}`
          : `No adjustment needed: ${g.quantity} units for ${g.totalEtb} ETB.`,
      metrics: {
        quantity: g.quantity,
        totalEtb: g.totalEtb,
        blocked: String(g.blocked),
        notes: g.notes.join('; ') || null,
      },
    });
  }

  if (input.budget) {
    const b = input.budget;
    steps.push({
      id: 'budget',
      title: 'Category budget',
      detail: `Line requested ${b.requestedEtb} ETB and was allocated ${b.allocatedEtb} ETB (${b.status}). ${b.reason}`,
      metrics: {
        category: b.category,
        requestedEtb: b.requestedEtb,
        allocatedEtb: b.allocatedEtb,
        status: b.status,
      },
    });
  }

  if (input.memory) {
    steps.push({
      id: 'memory',
      title: 'Learning loop',
      detail: input.memory.applied
        ? `Applied: ${input.memory.detail}`
        : 'No active learning adjustment for this supplier and category.',
      metrics: { applied: String(input.memory.applied) },
    });
  }

  steps.push({
    id: 'approval',
    title: 'Human approval gate',
    detail:
      'No supplier email or calendar event exists until a manager approves this draft. The approval action is idempotent and audited.',
  });

  return {
    traceId: input.traceId,
    sku: input.sku,
    createdAt: input.createdAt ?? new Date().toISOString(),
    forecast: input.forecast ?? null,
    candidates,
    allocations,
    guardrails: input.guardrails ?? null,
    budget: input.budget ?? null,
    memory: input.memory ?? { applied: false, detail: null },
    steps,
  };
}

export function summariseTrace(trace: DecisionTrace): string {
  return trace.steps.map((s) => `${s.title}: ${s.detail}`).join(' ');
}
