import { BudgetLineInput } from './types';
import { allocateBudget, budgetUtilisation } from './budget.engine';

const line = (overrides: Partial<BudgetLineInput>): BudgetLineInput => ({
  sku: 'SKU-1',
  category: 'Pantry',
  unitCostEtb: 40,
  requestedQty: 10,
  minSafeQty: 4,
  marginAtRiskEtb: 400,
  critical: false,
  ...overrides,
});

describe('allocateBudget', () => {
  it('leaves everything at full cover when the plan fits', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, marginAtRiskEtb: 500 }),
        line({ sku: 'B', marginAtRiskEtb: 400 }),
      ],
      1000,
    );
    expect(result.withinBudget).toBe(true);
    expect(result.lines.every((l) => l.status === 'full')).toBe(true);
    expect(result.utilisationPct).toBe(80);
  });

  it('protects critical lines and defers low-priority lines', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, marginAtRiskEtb: 500 }),
        line({ sku: 'B', marginAtRiskEtb: 400 }),
        line({ sku: 'C', marginAtRiskEtb: 100 }),
      ],
      800,
    );
    const bySku = Object.fromEntries(result.lines.map((l) => [l.sku, l]));
    expect(bySku.A.status).toBe('full');
    expect(bySku.B.status).toBe('full');
    expect(bySku.C.status).toBe('deferred');
    expect(result.allocatedEtb).toBeLessThanOrEqual(800);
    expect(result.withinBudget).toBe(true);
  });

  it('reduces a line to the safe-stock floor before deferring it', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, marginAtRiskEtb: 500 }),
        line({ sku: 'B', marginAtRiskEtb: 400 }),
        line({ sku: 'C', marginAtRiskEtb: 100, minSafeQty: 2 }),
      ],
      900,
    );
    const c = result.lines.find((l) => l.sku === 'C')!;
    expect(c.status).toBe('reduced');
    expect(c.allocatedQty).toBe(2);
    expect(c.allocatedEtb).toBe(80);
  });

  it('ranks non-critical lines by margin protected per ETB', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, marginAtRiskEtb: 500 }),
        line({ sku: 'B', marginAtRiskEtb: 100, minSafeQty: 2 }),
        line({ sku: 'C', marginAtRiskEtb: 400 }),
      ],
      900,
    );
    const bySku = Object.fromEntries(result.lines.map((l) => [l.sku, l]));
    expect(bySku.C.status).toBe('full');
    expect(bySku.B.status).toBe('reduced');
  });

  it('requires an override when the critical basket alone exceeds the budget', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, requestedQty: 20, marginAtRiskEtb: 900 }),
        line({ sku: 'B', marginAtRiskEtb: 400 }),
      ],
      500,
    );
    const a = result.lines.find((l) => l.sku === 'A')!;
    expect(a.status).toBe('full');
    expect(result.withinBudget).toBe(false);
    expect(result.requiresOverride).toBe(true);
    expect(result.notes.join(' ')).toContain('override');
  });

  it('defers slow movers first', () => {
    const result = allocateBudget(
      [
        line({ sku: 'A', critical: true, marginAtRiskEtb: 500 }),
        line({ sku: 'B', marginAtRiskEtb: 400 }),
        line({ sku: 'C', tier: 'slow', marginAtRiskEtb: 1000 }),
      ],
      800,
    );
    const c = result.lines.find((l) => l.sku === 'C')!;
    expect(c.status).toBe('deferred');
    expect(c.reason).toContain('slow mover');
  });
});

describe('budgetUtilisation', () => {
  it('reports a percentage of the budget', () => {
    expect(budgetUtilisation(93_000, 100_000)).toBe(93);
  });

  it('handles a zero budget without dividing by zero', () => {
    expect(budgetUtilisation(0, 0)).toBe(0);
    expect(budgetUtilisation(10, 0)).toBe(100);
  });
});
