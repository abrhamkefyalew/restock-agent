import { planSku, PlanSettings } from './decision.engine';
import { InventoryRow, SupplierQuote, SupplierRow } from './types';

const settings: PlanSettings = {
  safetyStockDays: 3,
  reviewWindowDays: 14,
  maxCoverDays: 90,
  poCeilingEtb: 50_000,
  serviceLevelZ: 1.65,
  splitSavingThresholdPct: 4,
  maxSuppliersPerSku: 2,
};

const item = (overrides: Partial<InventoryRow> = {}): InventoryRow => ({
  sku: 'SKU-1',
  name: 'Cooking Oil 5L',
  category: 'Pantry',
  supplierId: 'SUP-01',
  onHand: 120,
  avgDailySales: 20,
  leadTimeDays: 7,
  packSize: 6,
  moq: 24,
  unitCostEtb: 100,
  reorderPoint: 200,
  status: 'active',
  avgDailySales30d: 18,
  unitPriceEtb: 150,
  onOrder: 0,
  ...overrides,
});

const quote = (overrides: Partial<SupplierQuote> = {}): SupplierQuote => ({
  quoteId: 'Q-1',
  supplierId: 'SUP-01',
  sku: 'SKU-1',
  unitCostEtb: 100,
  freightPerUnitEtb: 5,
  leadTimeDays: 7,
  moq: 24,
  packSize: 6,
  availableQty: 1000,
  reliabilityScore: 0.93,
  validUntil: '2027-03-31',
  ...overrides,
});

const supplier = (overrides: Partial<SupplierRow> = {}): SupplierRow => ({
  supplierId: 'SUP-01',
  name: 'Biftu Trading',
  category: 'Pantry',
  contactEmail: 'biftu.orders@example.com',
  leadTimeDays: 7,
  moq: 24,
  paymentTerms: 'Net 30',
  rating: 4.6,
  onTimeRate: 0.93,
  active: true,
  ...overrides,
});

const NOW = new Date('2026-12-03T10:00:00Z');

describe('planSku', () => {
  it('orders the shortfall and builds a trace ending at the approval gate', () => {
    const plan = planSku({
      item: item(),
      quotes: [quote()],
      suppliers: [supplier()],
      settings,
      now: NOW,
    });

    expect(plan.action).toBe('order');
    expect(plan.quantity).toBeGreaterThan(0);
    expect(plan.totalEtb).toBeGreaterThan(0);
    expect(plan.trace.steps.map((s) => s.id)).toContain('forecast');
    expect(plan.trace.steps.map((s) => s.id)).toContain('sourcing');
    expect(plan.trace.steps.map((s) => s.id)).toContain('guardrails');
    expect(plan.trace.steps.at(-1)?.id).toBe('approval');
  });

  it('does nothing when stock is already healthy', () => {
    const plan = planSku({
      item: item({ onHand: 10_000 }),
      quotes: [quote()],
      suppliers: [supplier()],
      settings,
      now: NOW,
    });
    expect(plan.action).toBe('none');
    expect(plan.quantity).toBe(0);
  });

  it('blocks rather than silently ordering from an invalid quote', () => {
    const plan = planSku({
      item: item(),
      quotes: [quote({ freightPerUnitEtb: null })],
      suppliers: [supplier()],
      settings,
      now: NOW,
    });
    expect(plan.action).toBe('blocked');
    expect(plan.trace.steps.map((s) => s.id)).toContain('sourcing');
  });

  it('records the learning bias in the trace', () => {
    const plan = planSku({
      item: item(),
      quotes: [quote(), quote({ quoteId: 'Q-2', supplierId: 'SUP-02', unitCostEtb: 104 })],
      suppliers: [supplier(), supplier({ supplierId: 'SUP-02', name: 'Abay Wholesale' })],
      memoryBias: { 'SUP-01': 0.1 },
      settings,
      now: NOW,
    });
    expect(plan.memoryApplied).toBe(true);
    expect(plan.trace.memory.applied).toBe(true);
  });

  it('clamps an over-large quantity override to the cover cap', () => {
    const plan = planSku({
      item: item(),
      quotes: [quote({ availableQty: 10_000 })],
      suppliers: [supplier()],
      settings,
      now: NOW,
      quantityOverride: 100_000,
    });

    // 90 cover days x 20 units/day - 120 on hand = 1,680 units is the ceiling.
    expect(plan.action).toBe('order');
    expect(plan.quantity).toBeGreaterThan(0);
    expect(plan.quantity).toBeLessThanOrEqual(1_680);
    expect(plan.guardrailNotes.join(' ')).toMatch(/capped at 90 days of cover/i);
  });

  it('raises an under-sized quantity override to the supplier MOQ', () => {
    const plan = planSku({
      item: item(),
      quotes: [quote()],
      suppliers: [supplier()],
      settings,
      now: NOW,
      quantityOverride: 1,
    });

    expect(plan.action).toBe('order');
    expect(plan.quantity).toBeGreaterThanOrEqual(24);
  });

  it('produces the same plan whether or not an override matches the computed quantity', () => {
    const base = planSku({
      item: item(),
      quotes: [quote()],
      suppliers: [supplier()],
      settings,
      now: NOW,
    });
    const same = planSku({
      item: item(),
      quotes: [quote()],
      suppliers: [supplier()],
      settings,
      now: NOW,
      quantityOverride: base.quantity,
    });

    expect(same.quantity).toBe(base.quantity);
    expect(same.totalEtb).toBe(base.totalEtb);
  });
});
