import {
  SourcingAllocation,
  SourcingResult,
  SupplierCandidate,
  SupplierQuote,
  SupplierRow,
} from './types';
import { parseDate } from './forecast.engine';

export interface SourcingWeights {
  cost: number;
  leadTime: number;
  reliability: number;
  moq: number;
}

export interface SourcingConfig {
  weights?: Partial<SourcingWeights>;
  /** Extra days of slack allowed past the projected stockout date. */
  deadlineBufferDays?: number;
  /** Minimum saving, as a percentage of line value, before a split is used. */
  splitSavingThresholdPct?: number;
  maxSuppliersPerSku?: number;
  /** supplierId -> score adjustment. Positive makes a supplier less attractive. */
  memoryBias?: Record<string, number>;
}

export interface SourcingInput {
  sku: string;
  requiredQty: number;
  /** Days of cover remaining. Infinity means no measurable demand. */
  daysUntilStockout: number;
  today?: Date;
  quotes: SupplierQuote[];
  suppliers: SupplierRow[];
  config?: SourcingConfig;
}

export const DEFAULT_WEIGHTS: SourcingWeights = {
  cost: 0.45,
  leadTime: 0.25,
  reliability: 0.2,
  moq: 0.1,
};

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * A longer payment term ties up less cash, so a Net 60 quote gets a small
 * landed-cost penalty versus Net 30. Prepaid gets a small discount.
 */
export function paymentTermsAdjustment(terms: string): number {
  const match = /net\s*(\d+)/i.exec(terms ?? '');
  if (match) {
    const days = Number(match[1]);
    if (!Number.isFinite(days)) return 0;
    return Math.min(0.02, Math.max(0, (days - 30) / 3000));
  }
  const normalised = (terms ?? '').toLowerCase();
  if (normalised.includes('prepaid') || normalised.includes('pre-pay')) return -0.005;
  return 0;
}

export function landedUnitCost(
  quote: SupplierQuote,
  supplier?: SupplierRow,
): number | null {
  if (quote.freightPerUnitEtb === null || quote.freightPerUnitEtb === undefined) {
    return null;
  }
  const base = Math.max(0, quote.unitCostEtb);
  const adjusted = base * (1 + paymentTermsAdjustment(supplier?.paymentTerms ?? ''));
  return round2(adjusted + Math.max(0, quote.freightPerUnitEtb));
}

const normaliser = (values: number[]): ((v: number) => number) => {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return () => 0;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (max === min) return () => 0;
  return (v: number) => (Number.isFinite(v) ? (v - min) / (max - min) : 0);
};

const ceilToMultiple = (value: number, multiple: number): number =>
  multiple > 0 ? Math.ceil(value / multiple) * multiple : Math.ceil(value);
const floorToMultiple = (value: number, multiple: number): number =>
  multiple > 0 ? Math.floor(value / multiple) * multiple : Math.floor(value);

function reliabilityOf(quote: SupplierQuote, supplier?: SupplierRow): number {
  if (Number.isFinite(quote.reliabilityScore)) {
    return Math.min(1, Math.max(0, quote.reliabilityScore));
  }
  if (supplier && Number.isFinite(supplier.onTimeRate)) {
    return Math.min(1, Math.max(0, supplier.onTimeRate as number));
  }
  if (supplier && Number.isFinite(supplier.rating)) {
    return Math.min(1, Math.max(0, supplier.rating / 5));
  }
  return 0.5;
}

/** Builds scored candidates, applying every hard filter before scoring. */
export function scoreCandidates(input: SourcingInput): SupplierCandidate[] {
  const today = input.today ?? new Date();
  const todayStart = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const config = input.config ?? {};
  const buffer = config.deadlineBufferDays ?? 2;
  const weights = { ...DEFAULT_WEIGHTS, ...(config.weights ?? {}) };
  const supplierMap = new Map(input.suppliers.map((s) => [s.supplierId, s]));
  const sku = input.sku.toLowerCase();

  const raw = input.quotes
    .filter((quote) => quote.sku.toLowerCase() === sku)
    .map((quote) => {
      const supplier = supplierMap.get(quote.supplierId);
      const reasons: string[] = [];
      let exclusionReason: string | null = null;

      const landed = landedUnitCost(quote, supplier);
      const reliability = reliabilityOf(quote, supplier);
      const validUntil = /^\d{4}-\d{2}-\d{2}$/.test(quote.validUntil)
        ? parseDate(quote.validUntil)
        : null;

      if (landed === null) {
        exclusionReason = 'freight per unit is missing, so landed cost is unknown';
      } else if (!validUntil) {
        exclusionReason = 'quote has no valid_until date and cannot be trusted';
      } else if (validUntil.getTime() < todayStart.getTime()) {
        exclusionReason = `quote expired on ${quote.validUntil}`;
      } else if (supplier && supplier.active === false) {
        exclusionReason = 'supplier is marked inactive';
      } else if (quote.availableQty <= 0) {
        exclusionReason = 'supplier has no available capacity';
      } else if (quote.leadTimeDays > input.daysUntilStockout + buffer) {
        exclusionReason = `lead time of ${quote.leadTimeDays} days misses the stockout window`;
      } else if (quote.moq > quote.availableQty) {
        exclusionReason = `MOQ of ${quote.moq} exceeds available capacity of ${quote.availableQty}`;
      }

      if (landed !== null) {
        reasons.push(`landed cost ${landed} ETB per unit`);
      }
      reasons.push(`lead time ${quote.leadTimeDays} days`);
      reasons.push(`reliability ${Math.round(reliability * 100)}%`);
      reasons.push(`MOQ ${quote.moq}, pack ${quote.packSize}`);

      return {
        quote,
        supplierId: quote.supplierId,
        supplierName: supplier?.name ?? quote.supplierId,
        landedCostEtb: landed ?? 0,
        leadTimeDays: quote.leadTimeDays,
        reliability,
        moqPenalty: 0,
        score: 0,
        eligible: exclusionReason === null,
        exclusionReason,
        capacityInsufficient: quote.availableQty < input.requiredQty,
        reasons,
      } satisfies SupplierCandidate;
    });

  const eligible = raw.filter((c) => c.eligible);
  const costNorm = normaliser(
    eligible.map((c) => c.landedCostEtb * (1 + (config.memoryBias?.[c.supplierId] ?? 0))),
  );
  const leadNorm = normaliser(eligible.map((c) => c.leadTimeDays));
  const moqNorm = normaliser(eligible.map((c) => c.quote.moq));
  const bias = config.memoryBias ?? {};

  return raw.map((candidate) => {
    if (!candidate.eligible) return { ...candidate, score: Number.POSITIVE_INFINITY };

    // A learning bias is a bounded percentage applied to landed cost. A 10%
    // price objection makes a supplier measurably less attractive without
    // overriding the hard filters.
    const adjustment = bias[candidate.supplierId] ?? 0;
    const effectiveCost = candidate.landedCostEtb * (1 + adjustment);
    const moqPenalty = moqNorm(candidate.quote.moq);
    const score = round4(
      Math.max(
        0,
        weights.cost * costNorm(effectiveCost) +
          weights.leadTime * leadNorm(candidate.leadTimeDays) +
          weights.reliability * (1 - candidate.reliability) +
          weights.moq * moqPenalty,
      ),
    );

    const reasons = [...candidate.reasons];
    if (candidate.capacityInsufficient) {
      reasons.push(
        `capacity ${candidate.quote.availableQty} is below the ${input.requiredQty} required, so a split may be needed`,
      );
    }
    if (adjustment) {
      reasons.push(
        `learning adjustment ${round4(adjustment * 100)}% on landed cost`,
      );
    }

    return { ...candidate, moqPenalty: round4(moqPenalty), score, reasons };
  });
}

function allocateFromQuote(
  quote: SupplierQuote,
  needed: number,
): number | null {
  if (needed <= 0) return null;
  const pack = quote.packSize > 0 ? quote.packSize : 1;
  const capacity = Math.floor(quote.availableQty);
  if (capacity <= 0) return null;

  // Cover the need in whole packs. If this supplier cannot cover the need on
  // its own, take everything it can supply instead.
  let qty =
    needed <= capacity
      ? ceilToMultiple(needed, pack)
      : floorToMultiple(capacity, pack);
  if (qty < quote.moq) {
    if (capacity >= quote.moq) {
      qty = ceilToMultiple(quote.moq, pack);
    } else {
      return null;
    }
  }
  if (qty > capacity) qty = floorToMultiple(capacity, pack);
  return qty > 0 ? qty : null;
}

export function sourceSuppliers(input: SourcingInput): SourcingResult {
  const config = input.config ?? {};
  const threshold = config.splitSavingThresholdPct ?? 4;
  const maxSuppliers = Math.max(1, config.maxSuppliersPerSku ?? 2);
  const notes: string[] = [];
  const candidates = scoreCandidates(input);
  const eligible = candidates
    .filter((c) => c.eligible)
    .sort((a, b) => a.score - b.score);

  const requiredQty = Math.max(0, Math.ceil(input.requiredQty));

  if (requiredQty === 0) {
    return {
      sku: input.sku,
      requiredQty: 0,
      candidates,
      allocations: [],
      split: false,
      totalLandedCostEtb: 0,
      singleSupplierCostEtb: 0,
      savingVsSingleEtb: 0,
      savingPct: 0,
      notes: ['no quantity required'],
    };
  }

  if (eligible.length === 0) {
    return {
      sku: input.sku,
      requiredQty,
      candidates,
      allocations: [],
      split: false,
      totalLandedCostEtb: 0,
      singleSupplierCostEtb: null,
      savingVsSingleEtb: 0,
      savingPct: 0,
      notes: ['no eligible supplier quote passed the hard filters'],
    };
  }

  const bestSingle = eligible.find(
    (c) => c.quote.availableQty >= requiredQty,
  );
  const singleQty = bestSingle
    ? allocateFromQuote(bestSingle.quote, requiredQty) ?? requiredQty
    : null;
  const singleCost =
    bestSingle && singleQty !== null
      ? round2(singleQty * bestSingle.landedCostEtb)
      : null;

  // Greedy cover across at most `maxSuppliers` candidates, each line meeting
  // MOQ and pack size.
  const splitAllocations: SourcingAllocation[] = [];
  let remaining = requiredQty;
  for (const candidate of eligible) {
    if (splitAllocations.length >= maxSuppliers || remaining <= 0) break;
    const qty = allocateFromQuote(candidate.quote, remaining);
    if (!qty) continue;
    splitAllocations.push({
      supplierId: candidate.supplierId,
      supplierName: candidate.supplierName,
      quoteId: candidate.quote.quoteId,
      quantity: qty,
      landedCostEtb: candidate.landedCostEtb,
      lineTotalEtb: round2(qty * candidate.landedCostEtb),
      score: candidate.score,
      leadTimeDays: candidate.leadTimeDays,
      isSplit: false,
    });
    remaining -= qty;
  }

  const splitCost = round2(
    splitAllocations.reduce((sum, a) => sum + a.lineTotalEtb, 0),
  );
  const splitCovers = remaining <= 0 && splitAllocations.length > 0;
  const splitSaving = singleCost !== null ? singleCost - splitCost : 0;
  const splitSavingPct = singleCost && singleCost > 0 ? (splitSaving / singleCost) * 100 : 0;

  let allocations: SourcingAllocation[];
  let split = false;

  if (
    splitCovers &&
    splitAllocations.length > 1 &&
    (singleCost === null || splitSavingPct >= threshold)
  ) {
    allocations = splitAllocations;
    split = true;
    if (singleCost !== null) {
      notes.push(
        `split across ${splitAllocations.length} suppliers saves ${round2(splitSaving)} ETB (${round2(splitSavingPct)}%)`,
      );
    } else {
      notes.push(
        `single supplier cannot cover ${requiredQty} units, so the line is split across ${splitAllocations.length} suppliers`,
      );
    }
  } else if (bestSingle) {
    allocations = [
      {
        supplierId: bestSingle.supplierId,
        supplierName: bestSingle.supplierName,
        quoteId: bestSingle.quote.quoteId,
        quantity: singleQty ?? requiredQty,
        landedCostEtb: bestSingle.landedCostEtb,
        lineTotalEtb:
          singleCost ?? round2((singleQty ?? requiredQty) * bestSingle.landedCostEtb),
        score: bestSingle.score,
        leadTimeDays: bestSingle.leadTimeDays,
        isSplit: false,
      },
    ];
    if (splitAllocations.length > 1 && splitCovers) {
      notes.push(
        `kept one supplier because the split saving of ${round2(splitSavingPct)}% is below the ${threshold}% threshold`,
      );
    }
  } else if (splitAllocations.length > 0) {
    allocations = splitAllocations;
    split = splitAllocations.length > 1;
    notes.push(
      `capacity shortfall: ${splitAllocations.reduce((s, a) => s + a.quantity, 0)} of ${requiredQty} units can be sourced now`,
    );
  } else {
    allocations = [];
    notes.push('no supplier can meet the requirement');
  }

  const total = round2(allocations.reduce((sum, a) => sum + a.lineTotalEtb, 0));
  const savingVsSingle = singleCost !== null ? round2(singleCost - total) : 0;

  return {
    sku: input.sku,
    requiredQty,
    candidates,
    allocations: allocations.map((a) => ({ ...a, isSplit: split })),
    split,
    totalLandedCostEtb: total,
    singleSupplierCostEtb: singleCost,
    savingVsSingleEtb: savingVsSingle,
    savingPct: singleCost && singleCost > 0 ? round2((savingVsSingle / singleCost) * 100) : 0,
    notes,
  };
}
