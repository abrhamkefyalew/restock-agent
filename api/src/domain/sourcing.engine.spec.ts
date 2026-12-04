import { SupplierQuote, SupplierRow } from './types';
import {
  landedUnitCost,
  paymentTermsAdjustment,
  scoreCandidates,
  sourceSuppliers,
} from './sourcing.engine';

const TODAY = new Date('2026-12-03T00:00:00Z');

const suppliers: SupplierRow[] = [
  {
    supplierId: 'SUP-01',
    name: 'Alpha',
    category: 'Pantry',
    contactEmail: 'a@example.com',
    leadTimeDays: 5,
    moq: 10,
    paymentTerms: 'Net 30',
    rating: 4.5,
    active: true,
  },
  {
    supplierId: 'SUP-02',
    name: 'Beta',
    category: 'Pantry',
    contactEmail: 'b@example.com',
    leadTimeDays: 5,
    moq: 10,
    paymentTerms: 'Net 30',
    rating: 4.5,
    active: true,
  },
  {
    supplierId: 'SUP-03',
    name: 'Gamma',
    category: 'Pantry',
    contactEmail: 'c@example.com',
    leadTimeDays: 6,
    moq: 10,
    paymentTerms: 'Net 60',
    rating: 4.5,
    active: true,
  },
];

const quote = (overrides: Partial<SupplierQuote>): SupplierQuote => ({
  quoteId: 'Q-1',
  supplierId: 'SUP-01',
  sku: 'SKU-1',
  unitCostEtb: 100,
  freightPerUnitEtb: 10,
  leadTimeDays: 5,
  moq: 10,
  packSize: 10,
  availableQty: 1000,
  reliabilityScore: 0.95,
  validUntil: '2027-01-01',
  ...overrides,
});

const base = {
  sku: 'SKU-1',
  requiredQty: 100,
  daysUntilStockout: 10,
  today: TODAY,
  suppliers,
};

describe('paymentTermsAdjustment', () => {
  it('treats Net 30 as neutral', () => {
    expect(paymentTermsAdjustment('Net 30')).toBe(0);
  });

  it('penalises longer terms and discounts prepayment', () => {
    expect(paymentTermsAdjustment('Net 60')).toBeCloseTo(0.01, 6);
    expect(paymentTermsAdjustment('prepaid')).toBeCloseTo(-0.005, 6);
  });
});

describe('landedUnitCost', () => {
  it('adds freight and the payment-terms adjustment', () => {
    expect(landedUnitCost(quote({}), suppliers[0])).toBe(110);
  });

  it('returns null when freight is missing', () => {
    expect(landedUnitCost(quote({ freightPerUnitEtb: null }), suppliers[0])).toBeNull();
  });
});

describe('scoreCandidates', () => {
  it('excludes an expired quote with a reason', () => {
    const result = scoreCandidates({
      ...base,
      quotes: [quote({ validUntil: '2026-12-01' })],
    });
    expect(result[0].eligible).toBe(false);
    expect(result[0].exclusionReason).toContain('expired');
  });

  it('excludes a quote with no freight cost', () => {
    const result = scoreCandidates({
      ...base,
      quotes: [quote({ freightPerUnitEtb: null })],
    });
    expect(result[0].eligible).toBe(false);
    expect(result[0].exclusionReason).toContain('freight');
  });

  it('excludes a lead time that misses the stockout window', () => {
    const result = scoreCandidates({
      ...base,
      daysUntilStockout: 3,
      quotes: [quote({ leadTimeDays: 6 })],
    });
    expect(result[0].eligible).toBe(false);
    expect(result[0].exclusionReason).toContain('stockout window');
  });

  it('excludes an inactive supplier', () => {
    const result = scoreCandidates({
      ...base,
      suppliers: [{ ...suppliers[0], active: false }],
      quotes: [quote({})],
    });
    expect(result[0].eligible).toBe(false);
    expect(result[0].exclusionReason).toContain('inactive');
  });

  it('scores the cheaper landed cost lower', () => {
    const result = scoreCandidates({
      ...base,
      quotes: [
        quote({ quoteId: 'Q-A', supplierId: 'SUP-01' }),
        quote({ quoteId: 'Q-B', supplierId: 'SUP-02', unitCostEtb: 90, freightPerUnitEtb: 12 }),
      ],
    });
    const a = result.find((c) => c.supplierId === 'SUP-01')!;
    const b = result.find((c) => c.supplierId === 'SUP-02')!;
    expect(b.landedCostEtb).toBe(102);
    expect(b.score).toBeLessThan(a.score);
  });

  it('applies a bounded learning bias', () => {
    const quotes = [
      quote({ quoteId: 'Q-A', supplierId: 'SUP-01' }),
      quote({ quoteId: 'Q-B', supplierId: 'SUP-02', unitCostEtb: 90, freightPerUnitEtb: 12 }),
    ];
    const without = scoreCandidates({ ...base, quotes });
    const biased = scoreCandidates({
      ...base,
      quotes,
      config: { memoryBias: { 'SUP-02': 0.1 } },
    });
    const a = biased.find((c) => c.supplierId === 'SUP-01')!;
    const b = biased.find((c) => c.supplierId === 'SUP-02')!;
    expect(b.score).toBeGreaterThan(without.find((c) => c.supplierId === 'SUP-02')!.score);
    expect(a.score).toBeLessThan(b.score);
    expect(b.reasons.join(' ')).toContain('learning adjustment');
  });
});

describe('sourceSuppliers', () => {
  it('selects the best single supplier', () => {
    const result = sourceSuppliers({
      ...base,
      quotes: [
        quote({ quoteId: 'Q-A', supplierId: 'SUP-01' }),
        quote({ quoteId: 'Q-B', supplierId: 'SUP-02', unitCostEtb: 90, freightPerUnitEtb: 12 }),
      ],
    });
    expect(result.split).toBe(false);
    expect(result.allocations).toHaveLength(1);
    expect(result.allocations[0].supplierId).toBe('SUP-02');
    expect(result.totalLandedCostEtb).toBe(10200);
  });

  it('rounds a quantity up to a whole pack and respects MOQ', () => {
    const result = sourceSuppliers({
      ...base,
      requiredQty: 15,
      quotes: [quote({})],
    });
    expect(result.allocations[0].quantity).toBe(20);
    expect(result.allocations[0].quantity % 10).toBe(0);
  });

  it('splits when a single supplier cannot cover the requirement', () => {
    const result = sourceSuppliers({
      ...base,
      requiredQty: 150,
      quotes: [
        quote({ quoteId: 'Q-A', supplierId: 'SUP-01', availableQty: 100 }),
        quote({ quoteId: 'Q-B', supplierId: 'SUP-02', unitCostEtb: 90, freightPerUnitEtb: 12, availableQty: 100 }),
      ],
    });
    expect(result.split).toBe(true);
    expect(result.allocations).toHaveLength(2);
    expect(result.allocations.reduce((s, a) => s + a.quantity, 0)).toBe(150);
    expect(result.notes.join(' ')).toContain('split');
  });

  it('keeps one supplier when the split saving is below the threshold', () => {
    const result = sourceSuppliers({
      ...base,
      requiredQty: 100,
      quotes: [
        quote({ quoteId: 'Q-A', supplierId: 'SUP-01', unitCostEtb: 100, freightPerUnitEtb: 10, availableQty: 1000 }),
        quote({ quoteId: 'Q-B', supplierId: 'SUP-02', unitCostEtb: 90, freightPerUnitEtb: 12, availableQty: 50 }),
      ],
    });
    expect(result.split).toBe(false);
    expect(result.allocations).toHaveLength(1);
    expect(result.allocations[0].supplierId).toBe('SUP-01');
  });

  it('returns no allocation when every quote fails a hard filter', () => {
    const result = sourceSuppliers({
      ...base,
      quotes: [quote({ validUntil: '2026-01-01' })],
    });
    expect(result.allocations).toEqual([]);
    expect(result.notes.join(' ')).toContain('no eligible supplier');
  });
});
