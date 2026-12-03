import { Budget, InventoryRow, PurchaseOrder } from './types';
import { buildAnalytics } from './analytics';

const inventory: InventoryRow[] = [
  {
    sku: 'SKU-1010',
    name: 'Soft Drink 2L',
    category: 'Beverage',
    supplierId: 'SUP-09',
    onHand: 60,
    avgDailySales: 45,
    leadTimeDays: 3,
    packSize: 6,
    moq: 48,
    unitCostEtb: 98,
    reorderPoint: 166,
    status: 'active',
  },
  {
    sku: 'SKU-1003',
    name: 'Wheat Flour 5kg',
    category: 'Pantry',
    supplierId: 'SUP-08',
    onHand: 210,
    avgDailySales: 34,
    leadTimeDays: 10,
    packSize: 6,
    moq: 24,
    unitCostEtb: 410,
    reorderPoint: 442,
    status: 'active',
  },
];

const budgets: Budget[] = [
  {
    category: 'Beverage',
    period: '2026-12',
    budgetEtb: 45000,
    alertThresholdPct: 80,
    owner: 'Category manager',
  },
  {
    category: 'Pantry',
    period: '2026-12',
    budgetEtb: 100000,
    alertThresholdPct: 80,
    owner: 'Category manager',
  },
];

const po = (overrides: Partial<PurchaseOrder>): PurchaseOrder => ({
  poId: 'PO-1',
  runId: 'RUN-1',
  sku: 'SKU-1010',
  skuName: 'Soft Drink 2L',
  supplierId: 'SUP-09',
  supplierName: 'Sheger Beverage Hub',
  quantity: 48,
  unitCostEtb: 98,
  totalEtb: 4704,
  status: 'pending_approval',
  priority: 'urgent',
  rationale: '',
  createdAt: '2026-12-03T10:00:00.000Z',
  approvedAt: null,
  sentAt: null,
  expectedDelivery: null,
  idempotencyKey: 'SKU-1010:RUN-1:SUP-09',
  emailSubject: '',
  emailBody: '',
  ...overrides,
});

describe('buildAnalytics', () => {
  it('separates committed spend from pending drafts in budget utilisation', () => {
    const summary = buildAnalytics({
      purchaseOrders: [
        po({ poId: 'PO-1', status: 'sent' }),
        po({ poId: 'PO-2', status: 'pending_approval', totalEtb: 30000 }),
      ],
      budgets,
      inventory,
    });

    expect(summary.spendEtb).toBe(4704);
    expect(summary.pendingApprovals).toBe(1);
    const beverage = summary.budgets.find((b) => b.category === 'Beverage');
    expect(beverage).toMatchObject({
      committedEtb: 4704,
      pendingEtb: 30000,
      utilisationPct: 77.1,
      status: 'ok',
    });
  });

  it('lets pending drafts push a category over the alert threshold', () => {
    const summary = buildAnalytics({
      purchaseOrders: [
        po({ poId: 'PO-1', status: 'sent', totalEtb: 20000 }),
        po({ poId: 'PO-2', status: 'pending_approval', totalEtb: 20000 }),
      ],
      budgets,
      inventory,
    });

    const beverage = summary.budgets.find((b) => b.category === 'Beverage');
    expect(beverage?.committedEtb).toBe(20000);
    expect(beverage?.pendingEtb).toBe(20000);
    expect(beverage?.utilisationPct).toBe(88.9);
    expect(beverage?.status).toBe('alert');
  });

  it('uses the supplier confirmed quantity for fill rate', () => {
    const summary = buildAnalytics({
      purchaseOrders: [
        po({
          status: 'partially_confirmed',
          confirmedQty: 40,
          calendarEventId: 'event-1',
          providerMessageId: 'mail-1',
        }),
      ],
      budgets,
      inventory,
    });

    expect(summary.posSent).toBe(1);
    expect(summary.posShortFilled).toBe(1);
    expect(summary.bySupplier).toHaveLength(1);
    expect(summary.bySupplier[0]).toMatchObject({
      supplierId: 'SUP-09',
      orders: 1,
      shortFills: 1,
      fillRate: 83.3,
      spendEtb: 4704,
    });
  });

  it('keeps drafts out of the dispatched scorecard and sent count', () => {
    const summary = buildAnalytics({
      purchaseOrders: [po({ status: 'pending_approval' })],
      budgets,
      inventory,
    });

    expect(summary.posSent).toBe(0);
    expect(summary.pendingApprovals).toBe(1);
    expect(summary.bySupplier).toHaveLength(0);
  });

  it('reports a forecast accuracy backtest and its sample count', () => {
    const history = Array.from({ length: 21 }, (_, index) => ({
      sku: 'SKU-1010',
      date: new Date(Date.UTC(2026, 10, 1 + index)).toISOString().slice(0, 10),
      unitsSold: 20 + (index % 3),
      promotionFlag: false,
    }));

    const summary = buildAnalytics({
      purchaseOrders: [],
      budgets,
      inventory,
      history,
    });

    expect(summary.forecastAccuracySamples).toBe(1);
    expect(summary.forecastAccuracyPct).toBeGreaterThan(0);
    expect(summary.forecastAccuracyPct).toBeLessThanOrEqual(100);
  });

  it('returns an empty accuracy sample when there is no history', () => {
    const summary = buildAnalytics({
      purchaseOrders: [],
      budgets,
      inventory,
    });

    expect(summary.forecastAccuracySamples).toBe(0);
    expect(summary.forecastAccuracyPct).toBe(0);
  });
});
