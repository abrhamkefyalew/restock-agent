import { addressesSupplier, managerDigest } from './mail.template';
import { PurchaseOrder, Run } from './types';

function order(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    poId: 'PO-20261203-0002',
    sku: 'SKU-1011',
    skuName: 'Cooking Oil 5L',
    supplierId: 'SUP-02',
    supplierName: 'Rift Valley Foods',
    quantity: 60,
    unitCostEtb: 780,
    totalEtb: 46800,
    status: 'pending_approval',
    priority: 'high',
    expectedDelivery: '2026-12-08',
    ...overrides,
  } as PurchaseOrder;
}

const run = {
  runId: 'RUN-20261203-0001',
  skusScanned: 18,
  skusAtRisk: 6,
} as Run;

describe('addressesSupplier', () => {
  it('accepts copy that opens with the chosen supplier', () => {
    expect(
      addressesSupplier('Hello Merkato Dairy Supply,\n\nPlease supply...', 'Merkato Dairy Supply'),
    ).toBe(true);
  });

  it('rejects copy addressed to a different supplier', () => {
    expect(
      addressesSupplier('Hello Addis Beverage Partners,\n\nPlease supply...', 'Sheger Beverage Hub'),
    ).toBe(false);
  });

  it('ignores leading blank lines and matching is case-insensitive', () => {
    expect(
      addressesSupplier('\n\nhello rift valley foods,\n\nPlease supply...', 'Rift Valley Foods'),
    ).toBe(true);
  });
});

describe('managerDigest', () => {
  it('summarises the drafts and states that nothing was sent', () => {
    const digest = managerDigest(run, [order(), order({ poId: 'PO-20261203-0003' })]);

    expect(digest.subject).toBe('StockPilot: 2 drafts');
    expect(digest.body).toContain('18 SKUs');
    expect(digest.body).toContain('6 at risk');
    expect(digest.body).toContain('2 purchase order draft(s)');
    expect(digest.body).toContain('Nothing has been sent');
    expect(digest.body).toContain('PO-20261203-0002');
  });

  it('counts urgent lines in the subject', () => {
    const digest = managerDigest(run, [
      order({ priority: 'urgent' }),
      order({ poId: 'PO-20261203-0003', priority: 'urgent' }),
      order({ poId: 'PO-20261203-0004' }),
    ]);

    expect(digest.subject).toBe('StockPilot: 3 drafts, 2 urgent');
    expect(digest.body).toContain('[urgent]');
  });

  it('uses the singular form for one draft', () => {
    const digest = managerDigest(run, [order()]);
    expect(digest.subject).toBe('StockPilot: 1 draft');
  });
});
