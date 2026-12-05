import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { RunsRepository } from '../agent/runs.repository';
import { buildAnalytics } from '../domain/analytics';
import { planSku } from '../domain/decision.engine';
import { allocateBudget } from '../domain/budget.engine';
import { classifyRejection, canTransition, evaluateConfirmation, verifyWebhook } from '../domain/webhook';
import { simulateScenario } from '../domain/scenario';
import {
  BudgetLineInput,
  DecisionTrace,
  DemandPoint,
  PurchaseOrder,
  SupplierQuote,
} from '../domain/types';
import { InventoryRepository } from '../inventory/inventory.repository';
import { InventoryService } from '../inventory/inventory.service';
import { PurchaseOrdersRepository } from '../purchase-orders/purchase-orders.repository';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { SettingsService } from '../settings/settings.service';
import { ProcurementRepository } from './procurement.repository';

export interface SimulateInput {
  demandMultiplier?: number;
  leadTimeDelayDays?: number;
  delayedSupplierId?: string;
  budgetEtb?: number;
  category?: string;
}

export interface SupplierConfirmationInput {
  poId: string;
  supplierId: string;
  confirmedQty: number;
  expectedDelivery?: string;
  shortfallReason?: string;
}

@Injectable()
export class ProcurementService {
  constructor(
    private readonly repo: ProcurementRepository,
    private readonly inventory: InventoryService,
    private readonly inventoryRepo: InventoryRepository,
    private readonly orders: PurchaseOrdersRepository,
    private readonly approvals: PurchaseOrdersService,
    private readonly runs: RunsRepository,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
  ) {}

  private planSettings() {
    const g = this.settings.guardrails;
    return {
      safetyStockDays: g.safetyStockDays,
      reviewWindowDays: g.reviewWindowDays,
      maxCoverDays: g.maxCoverDays,
      poCeilingEtb: g.poCeilingEtb,
      serviceLevelZ: 1.65,
      splitSavingThresholdPct: 4,
      maxSuppliersPerSku: 2,
    };
  }

  /** Scored supplier candidates plus the full deterministic plan for one SKU. */
  async candidates(sku: string) {
    const item = await this.inventory.rawBySku(sku);
    const [quotes, suppliers, history] = await Promise.all([
      this.repo.listQuotes(item.sku),
      this.inventoryRepo.listSuppliers(),
      this.repo.listDemand(item.sku),
    ]);
    const memoryBias = await this.repo.costBiasFor(item.category);

    return planSku({
      item,
      quotes,
      suppliers,
      history,
      memoryBias,
      settings: this.planSettings(),
      traceId: `trace-${item.sku}-${Date.now()}`,
    });
  }

  async simulate(input: SimulateInput) {
    const [items, history, budgets] = await Promise.all([
      this.inventory.rawAll(),
      this.repo.listDemand(),
      this.repo.listBudgets(),
    ]);

    const historyBySku: Record<string, DemandPoint[]> = {};
    for (const point of history) {
      (historyBySku[point.sku] ??= []).push(point);
    }

    const budgetEtb =
      input.budgetEtb ??
      (input.category
        ? budgets.find((b) => b.category === input.category)?.budgetEtb
        : budgets.reduce((sum, b) => sum + b.budgetEtb, 0)) ??
      undefined;

    return simulateScenario({
      items: items.map((item) => ({
        sku: item.sku,
        name: item.name,
        category: item.category,
        supplierId: item.supplierId,
        onHand: item.onHand,
        onOrder: item.onOrder,
        avgDailySales7d: item.avgDailySales,
        avgDailySales30d: item.avgDailySales30d,
        leadTimeDays: item.leadTimeDays,
        unitCostEtb: item.unitCostEtb,
        unitPriceEtb: item.unitPriceEtb,
        packSize: item.packSize,
        moq: item.moq,
      })),
      demandMultiplier: input.demandMultiplier,
      leadTimeDelayDays: input.leadTimeDelayDays,
      delayedSupplierIds: input.delayedSupplierId
        ? [input.delayedSupplierId]
        : [],
      budgetEtb,
      historyBySku,
    });
  }

  async analytics() {
    const [orders, runs, budgets, inventory, history] = await Promise.all([
      this.orders.list({ limit: 5000 }),
      this.runs.list(500),
      this.repo.listBudgets(),
      this.inventory.rawAll(),
      this.repo.listDemand(),
    ]);
    return buildAnalytics({
      purchaseOrders: orders,
      runs,
      budgets,
      inventory,
      history,
    });
  }

  /**
   * Critical lines the hard filters could not source before the projected
   * stockout. They are escalated instead of being silently dropped: the plan
   * names the fastest quote and how many days late it would arrive, so a
   * manager can expedite, accept a short stockout, or change the quote.
   */
  async exceptions() {
    const [rows, quotes, suppliers, history] = await Promise.all([
      this.inventory.rawAll(),
      this.repo.listQuotes(),
      this.inventoryRepo.listSuppliers(),
      this.repo.listDemand(),
    ]);

    const quotesBySku = new Map<string, SupplierQuote[]>();
    for (const quote of quotes) {
      const key = quote.sku.toUpperCase();
      const bucket = quotesBySku.get(key);
      if (bucket) bucket.push(quote);
      else quotesBySku.set(key, [quote]);
    }
    const historyBySku = new Map<string, DemandPoint[]>();
    for (const point of history) {
      const key = point.sku.toUpperCase();
      const bucket = historyBySku.get(key);
      if (bucket) bucket.push(point);
      else historyBySku.set(key, [point]);
    }

    const biasByCategory = new Map<string, Record<string, number>>();
    for (const category of new Set(rows.map((row) => row.category))) {
      biasByCategory.set(category, await this.repo.costBiasFor(category));
    }

    const now = new Date();
    const out: Array<{
      sku: string;
      name: string;
      category: string;
      risk: string;
      daysOfCover: number;
      projectedStockout: string | null;
      reason: string;
      fastestSupplierId: string | null;
      fastestSupplierName: string | null;
      fastestLeadTimeDays: number | null;
      daysLate: number | null;
    }> = [];

    for (const row of rows) {
      const plan = planSku({
        item: row,
        quotes: quotesBySku.get(row.sku.toUpperCase()) ?? [],
        suppliers,
        history: historyBySku.get(row.sku.toUpperCase()) ?? [],
        memoryBias: biasByCategory.get(row.category) ?? {},
        settings: this.planSettings(),
        now,
        traceId: `exception-${row.sku}-${now.getTime()}`,
      });

      if (plan.action !== 'blocked' || plan.risk === 'healthy') continue;

      const candidates = plan.sourcing?.candidates ?? [];
      const fastest = candidates.reduce<typeof candidates[number] | null>(
        (best, candidate) =>
          best === null || candidate.leadTimeDays < best.leadTimeDays
            ? candidate
            : best,
        null,
      );
      const daysLate =
        fastest === null
          ? null
          : Math.round((fastest.leadTimeDays - plan.forecast.daysOfCover) * 10) / 10;
      const reason =
        plan.guardrailNotes.join('; ') ||
        (fastest
          ? `fastest quote arrives in ${fastest.leadTimeDays} days against ${plan.forecast.daysOfCover} days of cover`
          : plan.sourcing?.notes.join('; ') || 'no eligible quote passed the hard filters');

      out.push({
        sku: row.sku,
        name: row.name,
        category: row.category,
        risk: plan.risk,
        daysOfCover: plan.forecast.daysOfCover,
        projectedStockout: plan.forecast.projectedStockout,
        reason,
        fastestSupplierId: fastest?.supplierId ?? null,
        fastestSupplierName: fastest?.supplierName ?? null,
        fastestLeadTimeDays: fastest?.leadTimeDays ?? null,
        daysLate,
      });
    }

    return out.sort((a, b) => {
      if (a.risk !== b.risk) return a.risk === 'critical' ? -1 : 1;
      return a.daysOfCover - b.daysOfCover;
    });
  }

  async trace(poId: string) {
    const po = await this.orders.find(poId);
    const aiTrace = parseTrace(po.aiDecisionTrace);
    if (po.decisionTrace) {
      try {
        return {
          poId,
          trace: JSON.parse(po.decisionTrace),
          aiTrace,
          rebuilt: false,
        };
      } catch {
        /* fall through and rebuild */
      }
    }
    const plan = await this.candidates(po.sku);
    return { poId, trace: plan.trace, aiTrace, rebuilt: true };
  }

  listBudgets(period?: string) {
    return this.repo.listBudgets(period);
  }

  listMemory() {
    return this.repo.listMemory();
  }

  async resetMemory() {
    const cleared = await this.repo.clearMemory();
    return { cleared };
  }

  /**
   * Budget check across a set of proposed lines. The agent calls this before
   * drafting so a category can never be silently overspent.
   */
  async budgetCheck(lines: BudgetLineInput[], category: string) {
    const budgets = await this.repo.listBudgets();
    const budget = budgets.find((b) => b.category === category);
    const allocation = allocateBudget(lines, budget?.budgetEtb ?? 0);
    return { budget: budget ?? null, allocation };
  }

  async confirmSupplier(
    input: SupplierConfirmationInput,
    rawBody: string,
    signature: string | undefined,
    timestamp: string | undefined,
  ) {
    const secret = process.env.SUPPLIER_WEBHOOK_SECRET ?? '';
    const verified = verifyWebhook({
      secret,
      timestamp: timestamp ?? '',
      rawBody,
      signature: signature ?? '',
    });
    if (!verified.ok) {
      throw new UnauthorizedException(verified.reason);
    }

    const { po } = await this.orders.findWithRow(input.poId);
    if (po.supplierId !== input.supplierId) {
      throw new BadRequestException(
        `supplier ${input.supplierId} does not match the purchase order`,
      );
    }

    const outcome = evaluateConfirmation({
      poId: po.poId,
      supplierId: po.supplierId,
      orderedQty: po.quantity,
      confirmedQty: input.confirmedQty,
      expectedDelivery: input.expectedDelivery,
      shortfallReason: input.shortfallReason,
    });

    // A duplicate callback is a no-op, not an error.
    if (po.status === outcome.targetStatus) {
      return { po, outcome, duplicate: true };
    }
    if (po.status === 'confirmed' || po.status === 'delivered') {
      return { po, outcome, duplicate: true };
    }

    if (!canTransition(po.status, outcome.targetStatus)) {
      throw new ConflictException(
        `cannot move a purchase order from ${po.status} to ${outcome.targetStatus}`,
      );
    }

    const updated = await this.orders.update(po.poId, {
      status: outcome.targetStatus,
      confirmedQty: input.confirmedQty,
    });

    await this.activity.log(
      'agent',
      `po.${outcome.targetStatus}`,
      'purchase_order',
      po.poId,
      `${outcome.note}. Reason: ${classifyRejection(
        input.shortfallReason ?? '',
      )}.`,
    );

    return { po: updated, outcome, duplicate: false };
  }

  /** Groups pending orders by supplier so a basket can be approved together. */
  async supplierBaskets(): Promise<
    Array<{ supplierId: string; supplierName: string; orders: PurchaseOrder[]; totalEtb: number }>
  > {
    const pending = await this.orders.list({
      status: 'pending_approval',
      limit: 5000,
    });
    const groups = new Map<string, PurchaseOrder[]>();
    for (const po of pending) {
      const bucket = groups.get(po.supplierId);
      if (bucket) bucket.push(po);
      else groups.set(po.supplierId, [po]);
    }
    return [...groups.entries()]
      .map(([supplierId, orders]) => ({
        supplierId,
        supplierName: orders[0]?.supplierName ?? supplierId,
        orders,
        totalEtb:
          Math.round(orders.reduce((sum, po) => sum + po.totalEtb, 0) * 100) / 100,
      }))
      .sort((a, b) => b.totalEtb - a.totalEtb);
  }

  /**
   * Approves every pending order for one supplier. Each approval goes through
   * the same idempotent path as a single click, so a partial failure never
   * sends a duplicate email and is reported line by line.
   */
  async approveBasket(supplierId: string, note?: string) {
    const pending = await this.orders.list({
      status: 'pending_approval',
      limit: 5000,
    });
    const basket = pending.filter((po) => po.supplierId === supplierId);
    if (basket.length === 0) {
      throw new NotFoundException(
        `no pending purchase orders for supplier ${supplierId}`,
      );
    }

    const approved: PurchaseOrder[] = [];
    const failed: Array<{ poId: string; reason: string }> = [];
    for (const po of basket) {
      try {
        approved.push(await this.approvals.approve(po.poId, note));
      } catch (error) {
        failed.push({
          poId: po.poId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      supplierId,
      approved: approved.length,
      failed,
      orders: approved,
    };
  }
}

/** Reads a stored trace without letting one bad cell break the page. */
function parseTrace(raw?: string): DecisionTrace | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DecisionTrace;
  } catch {
    return null;
  }
}
