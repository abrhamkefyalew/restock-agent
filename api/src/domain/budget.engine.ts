import {
  BudgetAllocation,
  BudgetAllocationLine,
  BudgetLineInput,
} from './types';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface BudgetOptions {
  /**
   * A hard cap by default. When false, an over-budget critical basket is
   * returned with requiresOverride = true instead of being silently cut.
   */
  hardCap?: boolean;
}

type Tier = 'critical' | 'standard' | 'slow';

const tierOf = (line: BudgetLineInput): Tier =>
  line.tier ?? (line.critical ? 'critical' : 'standard');

const tierRank: Record<Tier, number> = { critical: 0, standard: 1, slow: 2 };

/**
 * Ranks lines by the gross margin they protect per ETB spent, then fills the
 * category budget from the top. Critical lines keep full cover; lower-ranked
 * lines fall back to their minimum safe quantity before being deferred.
 */
export function allocateBudget(
  lines: BudgetLineInput[],
  budgetEtb: number,
  options: BudgetOptions = {},
): BudgetAllocation {
  const budget = Math.max(0, budgetEtb);
  const hardCap = options.hardCap ?? true;
  const category = lines[0]?.category ?? 'uncategorised';

  const prepared = lines.map((line, index) => {
    const unitCost = Math.max(0, line.unitCostEtb);
    const requestedQty = Math.max(0, Math.ceil(line.requestedQty));
    const minSafeQty = Math.max(0, Math.min(Math.ceil(line.minSafeQty), requestedQty));
    return {
      line,
      index,
      unitCost,
      requestedQty,
      minSafeQty,
      requestedEtb: round2(requestedQty * unitCost),
      minSafeEtb: round2(minSafeQty * unitCost),
      tier: tierOf(line),
      protectionPerEtb:
        requestedQty > 0 && unitCost > 0
          ? line.marginAtRiskEtb / (requestedQty * unitCost)
          : 0,
    };
  });

  const requestedEtb = round2(
    prepared.reduce((sum, p) => sum + p.requestedEtb, 0),
  );
  const criticalSpend = round2(
    prepared
      .filter((p) => p.tier === 'critical')
      .reduce((sum, p) => sum + p.requestedEtb, 0),
  );

  const allocations = new Map<number, BudgetAllocationLine>();
  const notes: string[] = [];

  const needsPressure = requestedEtb > budget;
  const criticalOverBudget = criticalSpend > budget && needsPressure;

  if (!needsPressure) {
    for (const p of prepared) {
      allocations.set(p.index, {
        sku: p.line.sku,
        category: p.line.category,
        requestedQty: p.requestedQty,
        allocatedQty: p.requestedQty,
        requestedEtb: p.requestedEtb,
        allocatedEtb: p.requestedEtb,
        status: 'full',
        reason: 'inside the category budget',
        priority: 0,
      });
    }
    return finish(category, budget, requestedEtb, allocations, notes);
  }

  let available = budget;

  // 1. Critical lines keep full cover.
  for (const p of prepared.filter((x) => x.tier === 'critical')) {
    allocations.set(p.index, {
      sku: p.line.sku,
      category: p.line.category,
      requestedQty: p.requestedQty,
      allocatedQty: p.requestedQty,
      requestedEtb: p.requestedEtb,
      allocatedEtb: p.requestedEtb,
      status: 'full',
      reason: 'critical line protected at full cover',
      priority: 0,
    });
    available -= p.requestedEtb;
  }

  if (criticalOverBudget) {
    notes.push(
      `critical lines alone need ${criticalSpend} ETB, which exceeds the ${budget} ETB budget; a written override is required`,
    );
  }

  // 2. Remaining lines ranked: standard before slow, then margin protected per
  //    ETB of spend, highest first.
  const ranked = prepared
    .filter((p) => p.tier !== 'critical')
    .sort((a, b) => {
      if (tierRank[a.tier] !== tierRank[b.tier]) {
        return tierRank[a.tier] - tierRank[b.tier];
      }
      if (b.protectionPerEtb !== a.protectionPerEtb) {
        return b.protectionPerEtb - a.protectionPerEtb;
      }
      return a.index - b.index;
    });

  let priority = 1;
  for (const p of ranked) {
    if (available >= p.requestedEtb) {
      allocations.set(p.index, {
        sku: p.line.sku,
        category: p.line.category,
        requestedQty: p.requestedQty,
        allocatedQty: p.requestedQty,
        requestedEtb: p.requestedEtb,
        allocatedEtb: p.requestedEtb,
        status: 'full',
        reason: `funded at rank ${priority} by margin protected per ETB`,
        priority,
      });
      available = round2(available - p.requestedEtb);
    } else if (p.minSafeEtb > 0 && available >= p.minSafeEtb) {
      allocations.set(p.index, {
        sku: p.line.sku,
        category: p.line.category,
        requestedQty: p.requestedQty,
        allocatedQty: p.minSafeQty,
        requestedEtb: p.requestedEtb,
        allocatedEtb: p.minSafeEtb,
        status: 'reduced',
        reason: `reduced to the safe-stock floor of ${p.minSafeQty} units to stay inside the budget`,
        priority,
      });
      available = round2(available - p.minSafeEtb);
    } else {
      allocations.set(p.index, {
        sku: p.line.sku,
        category: p.line.category,
        requestedQty: p.requestedQty,
        allocatedQty: 0,
        requestedEtb: p.requestedEtb,
        allocatedEtb: 0,
        status: 'deferred',
        reason:
          p.tier === 'slow'
            ? 'slow mover deferred first under budget pressure; consider delisting'
            : 'no budget remains after higher-ranked lines',
        priority,
      });
    }
    priority += 1;
  }

  // Keep output in the caller's order.
  const ordered = new Map<number, BudgetAllocationLine>();
  for (const p of prepared) {
    const line = allocations.get(p.index);
    if (line) ordered.set(p.index, line);
  }

  const result = finish(category, budget, requestedEtb, ordered, notes);
  if (result.allocatedEtb > budget && hardCap) {
    result.withinBudget = false;
    result.requiresOverride = true;
    result.notes.push(
      'the protected plan exceeds the budget; it cannot be approved without an override reason',
    );
  }
  return result;
}

function finish(
  category: string,
  budgetEtb: number,
  requestedEtb: number,
  allocations: Map<number, BudgetAllocationLine>,
  notes: string[],
): BudgetAllocation {
  const lines = [...allocations.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, line]) => line);
  const allocatedEtb = round2(
    lines.reduce((sum, line) => sum + line.allocatedEtb, 0),
  );
  const remainingEtb = round2(budgetEtb - allocatedEtb);
  const utilisationPct =
    budgetEtb > 0 ? Math.round((allocatedEtb / budgetEtb) * 1000) / 10 : 0;
  const withinBudget = allocatedEtb <= budgetEtb + 0.01;

  if (lines.some((l) => l.status === 'deferred')) {
    notes.push('one or more lines were deferred to protect the budget');
  }
  if (lines.some((l) => l.status === 'reduced')) {
    notes.push('one or more lines were reduced to the safe-stock floor');
  }

  return {
    category,
    budgetEtb: round2(budgetEtb),
    requestedEtb,
    allocatedEtb,
    remainingEtb,
    utilisationPct,
    withinBudget,
    requiresOverride: !withinBudget,
    lines,
    notes,
  };
}

export function budgetUtilisation(committedEtb: number, budgetEtb: number): number {
  if (budgetEtb <= 0) return committedEtb > 0 ? 100 : 0;
  return Math.round((committedEtb / budgetEtb) * 1000) / 10;
}
