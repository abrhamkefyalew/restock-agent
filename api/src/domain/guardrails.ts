/**
 * Guardrails run *after* the model answers, and they are the reason the model
 * cannot do damage: whatever quantity it proposes is clamped into a safe band.
 * Every adjustment is reported so the UI can show why the number changed.
 */

export interface GuardrailInput {
  proposedQuantity: number;
  avgDailySales: number;
  leadTimeDays: number;
  packSize: number;
  moq: number;
  unitCostEtb: number;
  onHand: number;
  maxCoverDays: number;
  safetyStockDays: number;
  poCeilingEtb: number;
}

export interface GuardrailResult {
  quantity: number;
  totalEtb: number;
  daysOfCoverAfter: number;
  adjusted: boolean;
  blocked: boolean;
  notes: string[];
}

const ceilToMultiple = (value: number, multiple: number): number =>
  multiple > 0 ? Math.ceil(value / multiple) * multiple : Math.ceil(value);

const floorToMultiple = (value: number, multiple: number): number =>
  multiple > 0 ? Math.floor(value / multiple) * multiple : Math.floor(value);

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function applyGuardrails(input: GuardrailInput): GuardrailResult {
  const notes: string[] = [];
  let adjusted = false;

  const packSize = input.packSize > 0 ? input.packSize : 1;
  const moq = Math.max(0, input.moq);
  const unitCost = Math.max(input.unitCostEtb, 0.01);

  // 1. Never negative, never fractional.
  let qty = Math.max(0, Math.ceil(input.proposedQuantity));
  if (qty !== input.proposedQuantity) adjusted = true;

  // 2. Respect the supplier minimum order quantity.
  if (qty < moq) {
    notes.push(`raised to supplier MOQ of ${moq}`);
    qty = moq;
    adjusted = true;
  }

  // 3. Order in whole packs, otherwise the supplier ships a broken case.
  const packed = ceilToMultiple(qty, packSize);
  if (packed !== qty) {
    notes.push(`rounded up to a multiple of ${packSize}`);
    qty = packed;
    adjusted = true;
  }

  // 4. Cap over-ordering. Above the ceiling is dead stock, not safety stock.
  if (input.avgDailySales > 0 && Number.isFinite(input.maxCoverDays)) {
    const maxQtyByCover = Math.floor(
      input.maxCoverDays * input.avgDailySales - input.onHand,
    );

    if (maxQtyByCover <= 0) {
      notes.push(
        `no order: stock already covers ${input.maxCoverDays} days or more`,
      );
      return finish(0, input, notes, true, true);
    }

    if (qty > maxQtyByCover) {
      const capped = Math.max(moq, floorToMultiple(maxQtyByCover, packSize));
      if (capped < qty) {
        notes.push(`capped at ${input.maxCoverDays} days of cover`);
        qty = capped;
        adjusted = true;
      }
    }
  }

  // 5. Spend ceiling per purchase order.
  if (input.poCeilingEtb > 0 && qty * unitCost > input.poCeilingEtb) {
    const affordable = floorToMultiple(
      Math.floor(input.poCeilingEtb / unitCost),
      packSize,
    );

    if (affordable < moq) {
      notes.push(
        `blocked: the MOQ of ${moq} costs ${round2(moq * unitCost)} ETB, over the ${input.poCeilingEtb} ETB ceiling`,
      );
      return finish(0, input, notes, true, true);
    }

    notes.push(`reduced to stay under the ${input.poCeilingEtb} ETB ceiling`);
    qty = affordable;
    adjusted = true;
  }

  return finish(qty, input, notes, adjusted, false);
}

function finish(
  qty: number,
  input: GuardrailInput,
  notes: string[],
  adjusted: boolean,
  blocked: boolean,
): GuardrailResult {
  const totalEtb = round2(qty * Math.max(input.unitCostEtb, 0));
  const daysOfCoverAfter =
    input.avgDailySales > 0
      ? Math.round(((input.onHand + qty) / input.avgDailySales) * 10) / 10
      : Number.POSITIVE_INFINITY;

  return {
    quantity: qty,
    totalEtb,
    daysOfCoverAfter,
    adjusted,
    blocked,
    notes,
  };
}

/** Maps a numeric risk position onto the three priority levels the UI shows. */
export function priorityFor(
  daysOfCover: number,
  leadTimeDays: number,
): 'urgent' | 'high' | 'normal' {
  if (daysOfCover < leadTimeDays * 0.5) return 'urgent';
  if (daysOfCover < leadTimeDays) return 'high';
  return 'normal';
}
