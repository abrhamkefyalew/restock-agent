import {
  Budget,
  DemandPoint,
  InventoryRow,
  PurchaseOrder,
  Run,
  SupplierScorecard,
} from './types';
import { dailyTotals, forecastDemand, parseDate } from './forecast.engine';

export interface CategorySpend {
  category: string;
  spendEtb: number;
}

export interface CategoryBudgetView {
  category: string;
  budgetEtb: number;
  committedEtb: number;
  pendingEtb: number;
  utilisationPct: number;
  status: 'ok' | 'alert' | 'over';
}

export interface AnalyticsSummary {
  spendEtb: number;
  savingsEtb: number;
  forecastAccuracyPct: number;
  forecastAccuracySamples: number;
  pendingApprovals: number;
  posSent: number;
  posConfirmed: number;
  posShortFilled: number;
  posDelivered: number;
  posFailed: number;
  bySupplier: SupplierScorecard[];
  byCategory: CategorySpend[];
  budgets: CategoryBudgetView[];
  runs: {
    total: number;
    completed: number;
    failed: number;
    fallbackRuns: number;
  };
}

export interface AnalyticsInput {
  purchaseOrders: PurchaseOrder[];
  budgets?: Budget[];
  runs?: Run[];
  inventory?: InventoryRow[];
  history?: DemandPoint[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * Rolling backtest of the forecast the planner actually uses. For every SKU
 * with enough history, the last seven days are held out, the forecast is built
 * from the days before that, and the predicted daily demand is compared with
 * what was really sold. Accuracy is 100 minus the mean absolute percentage
 * error. It measures the method, not a stored prediction, and the sample count
 * is returned so a thin history cannot look like a strong score.
 */
export function forecastAccuracy(
  history: DemandPoint[],
  holdoutDays = 7,
): { accuracyPct: number; samples: number } {
  const bySku = new Map<string, DemandPoint[]>();
  for (const point of history) {
    if (!point || !point.sku) continue;
    const key = point.sku.toUpperCase();
    const bucket = bySku.get(key);
    if (bucket) bucket.push(point);
    else bySku.set(key, [point]);
  }

  const errors: number[] = [];
  for (const [sku, points] of bySku) {
    const daily = dailyTotals(points);
    if (daily.length < holdoutDays + 14) continue;

    const train = daily.slice(0, -holdoutDays);
    const test = daily.slice(-holdoutDays);
    const avg7 = mean(train.slice(-7).map((day) => day.units));
    const avg30 = mean(train.slice(-30).map((day) => day.units));
    if (avg7 <= 0 && avg30 <= 0) continue;

    const lastTrainDate = train[train.length - 1].date;
    const trained = points.filter((point) => point.date <= lastTrainDate);
    const forecast = forecastDemand({
      sku,
      avgDailySales7d: avg7,
      avgDailySales30d: avg30,
      onHand: 0,
      leadTimeDays: holdoutDays,
      history: trained,
      now: parseDate(lastTrainDate),
    });

    const actual = mean(test.map((day) => day.units));
    if (actual <= 0) continue;
    errors.push(Math.min(1, Math.abs(actual - forecast.dailyDemand) / actual));
  }

  if (errors.length === 0) return { accuracyPct: 0, samples: 0 };
  const mape = mean(errors);
  return {
    accuracyPct: Math.round(Math.max(0, 1 - mape) * 1000) / 10,
    samples: errors.length,
  };
}

const COMMITTED: PurchaseOrder['status'][] = [
  'sent',
  'confirmed',
  'partially_confirmed',
  'delivered',
];

/**
 * Drafts and approved-but-unsent lines are not committed yet, but they have
 * already been allocated against a category budget. Tracking them separately
 * keeps a manager from approving a basket that silently breaches the cap.
 */
const PENDING: PurchaseOrder['status'][] = ['pending_approval', 'approved'];

/** Only orders that actually reached a supplier have a delivery outcome. */
const DISPATCHED: PurchaseOrder['status'][] = [
  'sent',
  'confirmed',
  'partially_confirmed',
  'delivered',
  'failed',
];

/**
 * Produces the analytics page from the same rows the rest of the app uses, so
 * the dashboard is never a second source of truth.
 */
export function buildAnalytics(input: AnalyticsInput): AnalyticsSummary {
  const orders = input.purchaseOrders ?? [];
  const runs = input.runs ?? [];
  const budgets = input.budgets ?? [];
  const categoryOf = new Map(
    (input.inventory ?? []).map((item) => [item.sku.toLowerCase(), item.category]),
  );

  const committed = orders.filter((po) => COMMITTED.includes(po.status));
  const spendEtb = round2(committed.reduce((sum, po) => sum + po.totalEtb, 0));

  const byCategoryMap = new Map<string, number>();
  for (const po of committed) {
    const category = categoryOf.get(po.sku.toLowerCase()) ?? 'Uncategorised';
    byCategoryMap.set(category, (byCategoryMap.get(category) ?? 0) + po.totalEtb);
  }
  const pendingByCategory = new Map<string, number>();
  for (const po of orders.filter((order) => PENDING.includes(order.status))) {
    const category = categoryOf.get(po.sku.toLowerCase()) ?? 'Uncategorised';
    pendingByCategory.set(
      category,
      (pendingByCategory.get(category) ?? 0) + po.totalEtb,
    );
  }
  const byCategory = [...byCategoryMap.entries()]
    .map(([category, spend]) => ({ category, spendEtb: round2(spend) }))
    .sort((a, b) => b.spendEtb - a.spendEtb);

  const supplierMap = new Map<string, SupplierScorecard>();
  const orderedUnits = new Map<string, number>();
  const confirmedUnits = new Map<string, number>();
  for (const po of orders.filter((order) => DISPATCHED.includes(order.status))) {
    const scorecard =
      supplierMap.get(po.supplierId) ??
      {
        supplierId: po.supplierId,
        supplierName: po.supplierName,
        orders: 0,
        onTimeDeliveries: 0,
        shortFills: 0,
        onTimeRate: 0,
        fillRate: 1,
        spendEtb: 0,
      };
    scorecard.orders += 1;
    if (po.status === 'delivered') scorecard.onTimeDeliveries += 1;
    if (po.status === 'partially_confirmed') scorecard.shortFills += 1;
    if (COMMITTED.includes(po.status)) scorecard.spendEtb += po.totalEtb;
    if (po.confirmedQty !== null && po.confirmedQty !== undefined) {
      orderedUnits.set(
        po.supplierId,
        (orderedUnits.get(po.supplierId) ?? 0) + po.quantity,
      );
      confirmedUnits.set(
        po.supplierId,
        (confirmedUnits.get(po.supplierId) ?? 0) + po.confirmedQty,
      );
    }
    supplierMap.set(po.supplierId, scorecard);
  }

  const bySupplier = [...supplierMap.values()]
    .map((s) => {
      const closed = Math.max(1, s.onTimeDeliveries + s.shortFills);
      const ordered = orderedUnits.get(s.supplierId) ?? 0;
      const confirmed = confirmedUnits.get(s.supplierId) ?? 0;
      return {
        ...s,
        spendEtb: round2(s.spendEtb),
        onTimeRate: Math.round((s.onTimeDeliveries / closed) * 1000) / 10,
        fillRate:
          ordered > 0
            ? Math.round((confirmed / ordered) * 1000) / 10
            : 100,
      };
    })
    .sort((a, b) => b.spendEtb - a.spendEtb);

  const budgetViews: CategoryBudgetView[] = budgets.map((budget) => {
    const committedEtb = round2(byCategoryMap.get(budget.category) ?? 0);
    const pendingEtb = round2(pendingByCategory.get(budget.category) ?? 0);
    const utilisationPct =
      budget.budgetEtb > 0
        ? Math.round(((committedEtb + pendingEtb) / budget.budgetEtb) * 1000) / 10
        : 0;
    const status: CategoryBudgetView['status'] =
      utilisationPct > 100
        ? 'over'
        : utilisationPct >= (budget.alertThresholdPct || 80)
          ? 'alert'
          : 'ok';
    return {
      category: budget.category,
      budgetEtb: budget.budgetEtb,
      committedEtb,
      pendingEtb,
      utilisationPct,
      status,
    };
  });

  const accuracy = forecastAccuracy(input.history ?? []);

  return {
    spendEtb,
    savingsEtb: round2(
      runs.reduce((sum, run) => sum + (run.savingsEtb ?? 0), 0),
    ),
    forecastAccuracyPct: accuracy.accuracyPct,
    forecastAccuracySamples: accuracy.samples,
    pendingApprovals: orders.filter((po) => po.status === 'pending_approval').length,
    // "Sent" means the email reached the supplier, whatever the supplier has
    // answered since. A short fill is still a dispatched order.
    posSent: orders.filter((po) =>
      ['sent', 'confirmed', 'partially_confirmed', 'delivered'].includes(po.status),
    ).length,
    posConfirmed: orders.filter((po) => po.status === 'confirmed').length,
    posShortFilled: orders.filter((po) => po.status === 'partially_confirmed').length,
    posDelivered: orders.filter((po) => po.status === 'delivered').length,
    posFailed: orders.filter((po) => po.status === 'failed').length,
    bySupplier,
    byCategory,
    budgets: budgetViews,
    runs: {
      total: runs.length,
      completed: runs.filter((r) => r.status === 'completed').length,
      failed: runs.filter((r) => r.status === 'failed').length,
      fallbackRuns: runs.filter((r) => r.model === 'deterministic-fallback').length,
    },
  };
}
