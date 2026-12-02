import { InventoryRow } from './types';
import { assessRisk, atRiskOnly, classify, daysOfCover } from './risk.engine';

const base: InventoryRow = {
  sku: 'SKU-1001',
  name: 'Cooking Oil 5L',
  category: 'Pantry',
  supplierId: 'SUP-01',
  onHand: 120,
  avgDailySales: 28,
  leadTimeDays: 7,
  packSize: 6,
  moq: 24,
  unitCostEtb: 620,
  reorderPoint: 280,
  status: 'active',
};

const opts = { safetyStockDays: 3, reviewWindowDays: 14 };

describe('daysOfCover', () => {
  it('divides stock by average daily sales', () => {
    expect(daysOfCover(120, 28)).toBe(4.3);
  });

  it('returns 0 when there is no stock', () => {
    expect(daysOfCover(0, 28)).toBe(0);
  });

  it('returns Infinity when there is no demand', () => {
    expect(daysOfCover(500, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('classify', () => {
  it('is critical below the lead time', () => {
    expect(classify(6.9, 7, 3)).toBe('critical');
  });

  it('is at risk inside lead time plus safety stock', () => {
    expect(classify(7, 7, 3)).toBe('at_risk');
    expect(classify(9.9, 7, 3)).toBe('at_risk');
  });

  it('is healthy at or beyond lead time plus safety stock', () => {
    expect(classify(10, 7, 3)).toBe('healthy');
  });
});

describe('assessRisk', () => {
  it('flags a SKU that cannot survive its lead time', () => {
    const result = assessRisk(base, opts);
    expect(result.status).toBe('critical');
    expect(result.daysOfCover).toBe(4.3);
  });

  it('computes a baseline quantity covering lead time, safety and review window', () => {
    // (7 + 3 + 14) * 28 - 120 = 552
    expect(assessRisk(base, opts).baselineQuantity).toBe(552);
  });

  it('projects a stockout date from the cover', () => {
    const now = new Date('2026-12-02T00:00:00Z');
    const result = assessRisk(base, { ...opts, now });
    expect(result.projectedStockout).toBe('2026-12-06');
  });

  it('leaves a well stocked SKU healthy with no baseline order', () => {
    const result = assessRisk(
      { ...base, onHand: 1200, avgDailySales: 20 },
      opts,
    );
    expect(result.status).toBe('healthy');
    expect(result.baselineQuantity).toBe(0);
  });
});

describe('atRiskOnly', () => {
  it('keeps only non healthy SKUs, most urgent first', () => {
    const items: InventoryRow[] = [
      { ...base, sku: 'A', onHand: 1000, avgDailySales: 20 },
      { ...base, sku: 'B', onHand: 200, avgDailySales: 28 },
      { ...base, sku: 'C', onHand: 60, avgDailySales: 28 },
    ];
    const result = atRiskOnly(items, opts);
    expect(result.map((r) => r.sku)).toEqual(['C', 'B']);
  });
});
