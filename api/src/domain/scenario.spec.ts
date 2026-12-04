import { simulateScenario } from './scenario';

const item = {
  sku: 'SKU-1',
  name: 'Cooking Oil 5L',
  category: 'Pantry',
  supplierId: 'SUP-01',
  onHand: 40,
  onOrder: 0,
  avgDailySales7d: 20,
  avgDailySales30d: 18,
  leadTimeDays: 7,
  unitCostEtb: 100,
  unitPriceEtb: 150,
  packSize: 6,
  moq: 24,
};

describe('simulateScenario', () => {
  it('raises margin at risk when demand spikes', () => {
    const baseline = simulateScenario({ items: [item] });
    const stressed = simulateScenario({
      items: [item],
      demandMultiplier: 1.5,
    });
    expect(stressed.totals.scenarioMarginAtRiskEtb).toBeGreaterThan(
      baseline.totals.scenarioMarginAtRiskEtb,
    );
    expect(stressed.totals.recommendedSpendEtb).toBeGreaterThan(0);
  });

  it('recommends a larger order when a supplier is delayed', () => {
    const baseline = simulateScenario({ items: [item] });
    const delayed = simulateScenario({
      items: [item],
      leadTimeDelayDays: 5,
      delayedSupplierIds: ['SUP-01'],
    });
    expect(delayed.lines[0].recommendedQty).toBeGreaterThan(
      baseline.lines[0].recommendedQty,
    );
    expect(delayed.notes.join(' ')).toContain('Lead time increased');
  });

  it('orders in whole packs and respects the MOQ', () => {
    const result = simulateScenario({ items: [item] });
    const qty = result.lines[0].recommendedQty;
    expect(qty % 6).toBe(0);
    expect(qty).toBeGreaterThanOrEqual(24);
  });

  it('flags a plan that exceeds the budget cap', () => {
    const result = simulateScenario({ items: [item], budgetEtb: 100 });
    expect(result.totals.withinBudget).toBe(false);
    expect(result.notes.join(' ')).toContain('over the stated budget cap');
  });

  it('never writes or sends: a pure estimate can be called twice with the same result', () => {
    const now = new Date('2026-12-03T10:00:00Z');
    const a = simulateScenario({ items: [item], now });
    const b = simulateScenario({ items: [item], now });
    expect(a).toEqual(b);
  });
});
