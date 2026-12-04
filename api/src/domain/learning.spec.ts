import {
  applyLearning,
  isAdjustmentActive,
  toCostBiasMap,
} from './learning';

const NOW = new Date('2026-12-03T10:00:00Z');
const recent = '2026-12-02T10:00:00Z';

describe('applyLearning', () => {
  it('does nothing after a single rejection', () => {
    const result = applyLearning(
      [
        {
          reason: 'too expensive',
          supplierId: 'SUP-02',
          productCategory: 'Pantry',
          at: recent,
        },
      ],
      { now: NOW },
    );
    expect(result).toEqual([]);
  });

  it('applies a bounded cost penalty after two price rejections', () => {
    const result = applyLearning(
      [
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: recent },
        { reason: 'cheaper elsewhere', supplierId: 'SUP-02', productCategory: 'Pantry', at: recent },
      ],
      { now: NOW },
    );
    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe('cost_penalty');
    expect(result[0].adjustment).toBe(0.1);
    expect(result[0].sampleCount).toBe(2);
  });

  it('never exceeds the maximum adjustment', () => {
    const events = Array.from({ length: 5 }, () => ({
      reason: 'too expensive',
      supplierId: 'SUP-02',
      productCategory: 'Pantry',
      at: recent,
    }));
    const result = applyLearning(events, { now: NOW });
    expect(result[0].adjustment).toBeLessThanOrEqual(0.1);
  });

  it('ignores events outside the decay window', () => {
    const old = '2026-10-01T10:00:00Z';
    const result = applyLearning(
      [
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: old },
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: old },
      ],
      { now: NOW },
    );
    expect(result).toEqual([]);
  });

  it('keeps different scopes separate', () => {
    const result = applyLearning(
      [
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: recent },
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Home care', at: recent },
      ],
      { now: NOW },
    );
    expect(result).toEqual([]);
  });

  it('classifies a lead-time objection as a lead-time penalty', () => {
    const result = applyLearning(
      [
        { reason: 'delivery was late', supplierId: 'SUP-01', productCategory: 'Pantry', at: recent },
        { reason: 'too slow', supplierId: 'SUP-01', productCategory: 'Pantry', at: recent },
      ],
      { now: NOW },
    );
    expect(result[0].kind).toBe('lead_time_penalty');
  });
});

describe('toCostBiasMap', () => {
  it('collapses cost penalties and caps the total per supplier', () => {
    const adjustments = applyLearning(
      [
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: recent },
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Pantry', at: recent },
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Home care', at: recent },
        { reason: 'too expensive', supplierId: 'SUP-02', productCategory: 'Home care', at: recent },
      ],
      { now: NOW },
    );
    const map = toCostBiasMap(adjustments);
    expect(map['SUP-02']).toBe(0.1);
  });

  it('does not turn non-cost adjustments into a cost bias', () => {
    const adjustments = applyLearning(
      [
        { reason: 'delivery was late', supplierId: 'SUP-01', productCategory: 'Pantry', at: recent },
        { reason: 'too slow', supplierId: 'SUP-01', productCategory: 'Pantry', at: recent },
      ],
      { now: NOW },
    );
    expect(toCostBiasMap(adjustments)).toEqual({});
  });
});

describe('isAdjustmentActive', () => {
  it('respects the expiry date', () => {
    const adjustment = {
      scope: 'Pantry',
      supplierId: 'SUP-02',
      kind: 'cost_penalty' as const,
      adjustment: 0.1,
      sampleCount: 2,
      reason: 'price' as const,
      expiresAt: '2026-12-31T00:00:00.000Z',
      note: 'test',
    };
    expect(isAdjustmentActive(adjustment, NOW)).toBe(true);
    expect(isAdjustmentActive(adjustment, new Date('2027-01-01T00:00:00Z'))).toBe(false);
  });
});
