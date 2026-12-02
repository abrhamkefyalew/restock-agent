import { applyGuardrails, priorityFor } from './guardrails';

const base = {
  proposedQuantity: 552,
  avgDailySales: 28,
  leadTimeDays: 7,
  packSize: 6,
  moq: 24,
  unitCostEtb: 620,
  onHand: 120,
  maxCoverDays: 90,
  safetyStockDays: 3,
  poCeilingEtb: 50_000,
};

describe('applyGuardrails', () => {
  it('raises a quantity below the supplier MOQ', () => {
    const r = applyGuardrails({ ...base, proposedQuantity: 10 });
    expect(r.quantity).toBeGreaterThanOrEqual(base.moq);
    expect(r.notes.join(' ')).toContain('MOQ');
  });

  it('rounds up to a whole pack', () => {
    const r = applyGuardrails({ ...base, proposedQuantity: 25 });
    expect(r.quantity % base.packSize).toBe(0);
  });

  it('caps at the maximum days of cover', () => {
    // 90 * 28 - 120 = 2400 is the absolute maximum
    const r = applyGuardrails({ ...base, proposedQuantity: 10_000 });
    expect(r.quantity).toBeLessThanOrEqual(2400);
    expect(r.notes.join(' ')).toContain('capped');
  });

  it('reduces the order to stay under the spend ceiling', () => {
    const r = applyGuardrails({ ...base, poCeilingEtb: 50_000 });
    expect(r.totalEtb).toBeLessThanOrEqual(50_000);
    expect(r.quantity % base.packSize).toBe(0);
    expect(r.notes.join(' ')).toContain('ceiling');
  });

  it('blocks when even the MOQ breaks the ceiling', () => {
    const r = applyGuardrails({ ...base, poCeilingEtb: 5_000 });
    expect(r.blocked).toBe(true);
    expect(r.quantity).toBe(0);
  });

  it('reports the resulting cover', () => {
    const r = applyGuardrails({ ...base, poCeilingEtb: 0, proposedQuantity: 168 });
    expect(r.daysOfCoverAfter).toBe(10.3);
  });

  it('never returns a negative or fractional quantity', () => {
    const r = applyGuardrails({ ...base, proposedQuantity: -5 });
    expect(r.quantity).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(r.quantity)).toBe(true);
  });
});

describe('priorityFor', () => {
  it('is urgent below half the lead time', () => {
    expect(priorityFor(3, 7)).toBe('urgent');
  });

  it('is high below the lead time', () => {
    expect(priorityFor(6, 7)).toBe('high');
  });

  it('is normal above the lead time', () => {
    expect(priorityFor(9, 7)).toBe('normal');
  });
});
