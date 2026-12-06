import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { allocateBudget } from '../domain/budget.engine';
import { planSku, PlanSettings, SkuPlan } from '../domain/decision.engine';
import { expectedShortfall } from '../domain/forecast.engine';
import { priorityFor } from '../domain/guardrails';
import { addDays, dateOnly, newRunId } from '../domain/ids';
import {
  addressesSupplier,
  fallbackEmail,
  managerDigest,
} from '../domain/mail.template';
import {
  AgentDecision,
  BudgetAllocationLine,
  BudgetLineInput,
  DecisionPath,
  InventoryItemView,
  InventoryRow,
  PlanOption,
  Priority,
  PurchaseOrder,
  Run,
  RunResult,
  SourcingAllocation,
  SupplierQuote,
} from '../domain/types';
import { GeminiService, GeminiUnavailableError } from '../gemini/gemini.service';
import { InventoryRepository } from '../inventory/inventory.repository';
import { InventoryService } from '../inventory/inventory.service';
import { MailerService } from '../mailer/mailer.service';
import { ProcurementRepository } from '../procurement/procurement.repository';
import { PurchaseOrdersRepository } from '../purchase-orders/purchase-orders.repository';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service';
import { SettingsService } from '../settings/settings.service';
import { RunsRepository } from './runs.repository';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private activeRun: string | null = null;

  constructor(
    private readonly inventory: InventoryService,
    private readonly inventoryRepo: InventoryRepository,
    private readonly procurement: ProcurementRepository,
    private readonly gemini: GeminiService,
    private readonly runs: RunsRepository,
    private readonly orders: PurchaseOrdersRepository,
    private readonly orderService: PurchaseOrdersService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
    private readonly mailer: MailerService,
  ) {}

  /** True while a scan is in flight. The controller uses this for a 409. */
  get isRunning(): boolean {
    return this.activeRun !== null;
  }

  async listRuns(limit = 20): Promise<Run[]> {
    return this.runs.list(limit);
  }

  async getRun(runId: string): Promise<{ run: Run; purchaseOrders: PurchaseOrder[] }> {
    const [run, purchaseOrders] = await Promise.all([
      this.runs.find(runId),
      this.orders.byRun(runId),
    ]);
    return { run, purchaseOrders };
  }

  async run(
    trigger: 'manual' | 'cron',
    dryRun = false,
  ): Promise<RunResult> {
    if (this.activeRun) {
      throw new ConflictException(
        `a scan is already running (${this.activeRun}); wait for it to finish`,
      );
    }

    const startedAt = new Date();
    const runId = newRunId(startedAt);
    this.activeRun = runId;

    const run: Run = {
      runId,
      startedAt: startedAt.toISOString(),
      finishedAt: null,
      trigger,
      skusScanned: 0,
      skusAtRisk: 0,
      posDrafted: 0,
      model: 'pending',
      inputTokens: 0,
      outputTokens: 0,
      status: 'running',
      error: null,
    };

    let runRow: number | null = null;

    try {
      if (!dryRun) {
        runRow = await this.runs.start(run);
        await this.activity.log(
          trigger === 'cron' ? 'cron' : 'human',
          'run.started',
          'run',
          runId,
          'Restock scan started',
        );
      }

      const inventory = await this.inventory.list({ risk: 'all' });
      const atRisk = inventory.items
        .filter((item) => item.status !== 'healthy')
        .sort((a, b) => a.daysOfCover - b.daysOfCover);

      run.skusScanned = inventory.items.length;
      run.skusAtRisk = atRisk.length;

      if (atRisk.length === 0) {
        run.model = 'none';
        run.status = 'completed';
        run.finishedAt = new Date().toISOString();
        if (runRow && !dryRun) await this.runs.finish(runRow, run);
        return { run, drafts: [], skipped: [] };
      }

      const { decisions, model, usage, fallbackReason } =
        await this.decide(atRisk);

      run.model = model;
      run.inputTokens = usage.inputTokens;
      run.outputTokens = usage.outputTokens;
      run.error = fallbackReason
        ? `Gemini unavailable, deterministic fallback used: ${fallbackReason}`.slice(0, 900)
        : null;

      const skipped: Array<{ sku: string; reason: string }> = [];
      const guardrailNotes = new Map<string, string[]>();
      const seen = new Set<string>();
      const g = this.settings.guardrails;
      const planSettings: PlanSettings = {
        safetyStockDays: g.safetyStockDays,
        reviewWindowDays: g.reviewWindowDays,
        maxCoverDays: g.maxCoverDays,
        poCeilingEtb: g.poCeilingEtb,
        serviceLevelZ: 1.65,
        splitSavingThresholdPct: 4,
        maxSuppliersPerSku: 2,
      };

      // One read per tab for the whole run, not per SKU.
      const [allQuotes, allDemand, suppliers, budgets, openOrders] =
        await Promise.all([
          this.procurement.listQuotes(),
          this.procurement.listDemand(),
          this.inventoryRepo.listSuppliers(),
          this.procurement.listBudgets(),
          this.orders.list({ limit: 500 }),
        ]);

      // An open draft is one that a human has not resolved yet: waiting for
      // approval, or approved but not sent. A new scan must not draft the same
      // SKU again, because two pending orders for one SKU can both be approved
      // and the same stock would be bought twice. The draft is reported as
      // skipped instead, with the purchase order that already covers it.
      const openDraftBySku = new Map<string, PurchaseOrder>();
      for (const po of openOrders) {
        if (po.status !== 'pending_approval' && po.status !== 'approved') continue;
        const key = po.sku.toUpperCase();
        if (!openDraftBySku.has(key)) openDraftBySku.set(key, po);
      }

      const quotesBySku = new Map<string, SupplierQuote[]>();
      for (const quote of allQuotes) {
        const key = quote.sku.toUpperCase();
        const bucket = quotesBySku.get(key);
        if (bucket) bucket.push(quote);
        else quotesBySku.set(key, [quote]);
      }

      const historyBySku = new Map<string, typeof allDemand>();
      for (const point of allDemand) {
        const key = point.sku.toUpperCase();
        const bucket = historyBySku.get(key);
        if (bucket) bucket.push(point);
        else historyBySku.set(key, [point]);
      }

      const biasByCategory = new Map<string, Record<string, number>>();
      for (const category of new Set(atRisk.map((item) => item.category))) {
        biasByCategory.set(category, await this.procurement.costBiasFor(category));
      }

      const prepared: Array<{
        item: InventoryItemView;
        raw: InventoryRow;
        plan: SkuPlan;
        /** The model's quantity, priced through the same guardrails. */
        aiPlan: SkuPlan | null;
        decision: AgentDecision;
      }> = [];

      // One read of the inventory tab for the whole plan loop. Reading per SKU
      // would spend the Sheets read quota for no benefit.
      const rawRows = await this.inventory.rawAll();
      const rawBySku = new Map(
        rawRows.map((row) => [row.sku.toUpperCase(), row]),
      );

      for (const item of atRisk) {
        if (seen.has(item.sku)) continue;
        seen.add(item.sku);

        const existing = openDraftBySku.get(item.sku.toUpperCase());
        if (existing) {
          skipped.push({
            sku: item.sku,
            reason: `already covered by open draft ${existing.poId} (${existing.status.replace('_', ' ')})`,
          });
          continue;
        }

        const raw = rawBySku.get(item.sku.toUpperCase());
        if (!raw) {
          skipped.push({ sku: item.sku, reason: 'inventory row disappeared' });
          continue;
        }
        const plan = planSku({
          item: raw,
          quotes: quotesBySku.get(item.sku.toUpperCase()) ?? [],
          suppliers,
          history: historyBySku.get(item.sku.toUpperCase()) ?? [],
          memoryBias: biasByCategory.get(item.category) ?? {},
          settings: planSettings,
          now: startedAt,
          traceId: `${runId}:${item.sku}`,
        });

        if (plan.action !== 'order') {
          skipped.push({
            sku: item.sku,
            reason:
              plan.guardrailNotes.join('; ') ||
              (plan.action === 'none'
                ? 'no order required'
                : 'no eligible supplier quote passed the hard filters'),
          });
          continue;
        }

        // Second plan. The model's own quantity is priced through exactly the
        // same guardrails, supplier filters, pack rounding and ceiling as the
        // code plan, so the human is comparing two legal orders, not a legal
        // one against a raw number. The model's priority is kept because
        // urgency is judgement and carries no arithmetic risk.
        const decision =
          decisions.get(item.sku) ??
          this.deterministicDecision(item, startedAt);
        const proposedQty =
          Number.isFinite(decision.quantity) && decision.quantity > 0
            ? Math.ceil(decision.quantity)
            : null;

        let aiPlan: SkuPlan | null = null;
        if (proposedQty !== null) {
          if (proposedQty === plan.quantity) {
            aiPlan = plan;
          } else {
            const candidate = planSku({
              item: raw,
              quotes: quotesBySku.get(item.sku.toUpperCase()) ?? [],
              suppliers,
              history: historyBySku.get(item.sku.toUpperCase()) ?? [],
              memoryBias: biasByCategory.get(item.category) ?? {},
              settings: planSettings,
              now: startedAt,
              traceId: `${runId}:${item.sku}:ai`,
              quantityOverride: proposedQty,
            });
            if (candidate.action === 'order' && candidate.quantity > 0) {
              aiPlan = candidate;
            }
          }
        }

        prepared.push({ item, raw, plan, aiPlan, decision });
      }

      // Budget pressure is applied once per category, across the whole basket,
      // so a category can never be silently overspent.
      const budgetByCategory = new Map(budgets.map((budget) => [budget.category, budget]));
      const budgetLineBySku = new Map<string, BudgetAllocationLine>();
      const byCategory = new Map<string, typeof prepared>();
      for (const entry of prepared) {
        const bucket = byCategory.get(entry.plan.category);
        if (bucket) bucket.push(entry);
        else byCategory.set(entry.plan.category, [entry]);
      }

      for (const [category, entries] of byCategory) {
        const budget = budgetByCategory.get(category);
        if (!budget) continue;

        const lines: BudgetLineInput[] = entries.map(({ item, raw, plan }) => {
          const sigmaLead = plan.forecast.sigma * Math.sqrt(plan.forecast.leadTimeDays);
          const available = Math.max(0, raw.onHand) + Math.max(0, raw.onOrder ?? 0);
          const lostUnits = expectedShortfall(
            plan.forecast.leadTimeDemand,
            sigmaLead,
            available,
          );
          const marginPerUnit =
            raw.unitPriceEtb && raw.unitPriceEtb > raw.unitCostEtb
              ? raw.unitPriceEtb - raw.unitCostEtb
              : (plan.quantity > 0 ? plan.totalEtb / plan.quantity : raw.unitCostEtb) *
                ((raw.grossMarginPct ?? 35) / 100);

          return {
            sku: item.sku,
            category,
            unitCostEtb:
              plan.quantity > 0 ? round2(plan.totalEtb / plan.quantity) : raw.unitCostEtb,
            unitPriceEtb: raw.unitPriceEtb,
            requestedQty: plan.quantity,
            minSafeQty: Math.min(
              plan.quantity,
              Math.max(
                0,
                Math.ceil(
                  plan.forecast.leadTimeDemand - raw.onHand - (raw.onOrder ?? 0),
                ),
              ),
            ),
            marginAtRiskEtb: round2(lostUnits * marginPerUnit),
            critical: item.status === 'critical',
            tier:
              item.status === 'critical'
                ? 'critical'
                : raw.avgDailySales <= 0
                  ? 'slow'
                  : 'standard',
          };
        });

        const allocation = allocateBudget(lines, budget.budgetEtb);
        for (const line of allocation.lines) budgetLineBySku.set(line.sku, line);
      }

      const drafts: Array<Omit<PurchaseOrder, 'poId'>> = [];
      let savingsEtb = 0;
      let budgetUsedEtb = 0;

      for (const { item, plan, aiPlan, decision } of prepared) {
        const allocationLine = budgetLineBySku.get(item.sku) ?? null;
        if (
          allocationLine &&
          (allocationLine.status === 'deferred' || allocationLine.allocatedQty <= 0)
        ) {
          skipped.push({ sku: item.sku, reason: allocationLine.reason });
          continue;
        }

        let allocations = plan.allocations;
        if (allocationLine && allocationLine.status === 'reduced') {
          allocations = scaleAllocations(
            allocations,
            allocationLine.allocatedQty,
            quotesBySku.get(item.sku.toUpperCase()) ?? [],
          );
        }
        if (allocations.length === 0) {
          skipped.push({
            sku: item.sku,
            reason: 'the budget left no safe quantity for this line',
          });
          continue;
        }

        const priority = priorityFor(plan.forecast.daysOfCover, item.leadTimeDays);
        const trace = {
          ...plan.trace,
          allocations,
          budget: allocationLine,
        };
        const traceJson = JSON.stringify(trace).slice(0, 45_000);

        const aiAllocations = aiPlan
          ? aiPlan === plan
            ? allocations
            : aiPlan.allocations
          : [];
        // The model's plan gets its own trace, stored beside the code trace.
        // It is built from the same forecast and supplier candidates, so the
        // two traces can be read side by side without recomputing anything.
        const aiTraceJson = aiPlan
          ? aiTraceFrom(
              aiPlan,
              Number.isFinite(decision.quantity) && decision.quantity > 0
                ? Math.ceil(decision.quantity)
                : null,
              aiAllocations,
            )
          : '';
        const aiEmail =
          aiPlan && aiAllocations.length > 0
            ? emailFor(
                item,
                aiAllocations[0],
                decision,
                startedAt,
                aiAllocations.length === 1,
              )
            : null;

        for (const allocation of allocations) {
          const email = emailFor(
            item,
            allocation,
            decision,
            startedAt,
            allocations.length === 1,
          );
          const { expectedDelivery } = email;

          const rationaleParts = [
            plan.sourcing?.notes.join(' ') ?? '',
            `Forecast demand is ${plan.forecast.dailyDemand}/day with ${Math.round(
              plan.forecast.stockoutRisk * 100,
            )}% stockout risk over ${plan.forecast.leadTimeDays} days.`,
            allocation.isSplit
              ? `Split line: ${allocation.quantity} units from ${allocation.supplierName}, scored on landed cost, lead time, reliability and MOQ.`
              : `Selected ${allocation.supplierName} on landed cost, lead time, reliability and MOQ.`,
            plan.guardrailNotes.length
              ? `Guardrails: ${plan.guardrailNotes.join('; ')}.`
              : '',
            allocationLine
              ? `Category budget: ${allocationLine.status} at ${allocationLine.allocatedEtb} ETB.`
              : '',
          ].filter(Boolean);

          drafts.push({
            runId,
            sku: item.sku,
            skuName: item.name,
            supplierId: allocation.supplierId,
            supplierName: allocation.supplierName,
            quantity: allocation.quantity,
            unitCostEtb: allocation.landedCostEtb,
            totalEtb: allocation.lineTotalEtb,
            status: 'pending_approval',
            priority,
            rationale: rationaleParts.join(' '),
            createdAt: startedAt.toISOString(),
            approvedAt: null,
            sentAt: null,
            expectedDelivery,
            idempotencyKey: `${item.sku}:${runId}:${allocation.supplierId}`,
            emailSubject: email.subject,
            emailBody: email.body,
            approvedBy: null,
            calendarEventId: null,
            providerMessageId: null,
            decisionTrace: traceJson,
            aiDecisionTrace: aiTraceJson || undefined,
            // Both plans are written once and never rewritten. The rejected
            // option stays readable, so the audit trail shows what was not
            // chosen and how far apart the two plans were.
            planOptions: JSON.stringify(
              [
                optionFrom(
                  'code',
                  plan,
                  allocations,
                  priority,
                  item.onHand,
                  null,
                  email,
                  rationaleParts.join(' '),
                ),
                aiPlan && aiEmail
                  ? optionFrom(
                      'ai',
                      aiPlan,
                      aiAllocations,
                      decision.priority,
                      item.onHand,
                      Math.ceil(decision.quantity),
                      aiEmail,
                      decision.rationale,
                    )
                  : null,
              ].filter((option): option is PlanOption => option !== null),
            ).slice(0, 20_000),
            chosenPath: null,
            chosenBy: null,
            chosenAt: null,
          });

          budgetUsedEtb += allocation.lineTotalEtb;
        }

        if (plan.guardrailNotes.length) {
          guardrailNotes.set(item.sku, plan.guardrailNotes);
        }
        savingsEtb += plan.sourcing?.savingVsSingleEtb ?? 0;
      }

      let created: PurchaseOrder[] = [];
      if (!dryRun) {
        created = await this.orders.insertDrafts(drafts, startedAt);
        for (let i = 0; i < created.length; i += 1) {
          await this.orderService.logDraft(
            created[i],
            guardrailNotes.get(created[i].sku) ?? [],
          );
        }

        // Basket lines are an audit copy, not the source of truth. A missing
        // tab must not turn a successful run into a failure.
        try {
          await this.orders.insertItems(
            created.map((po) => ({
              itemId: `${po.poId}-1`,
              poId: po.poId,
              sku: po.sku,
              skuName: po.skuName,
              quantity: po.quantity,
              unitCostEtb: po.unitCostEtb,
              lineTotalEtb: po.totalEtb,
              rationale: po.rationale,
              riskIfDelayed: 'Stockout risk if this line arrives late.',
            })),
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.warn(`purchase order items not stored: ${message}`);
        }
      } else {
        created = drafts.map((draft, index) => ({
          ...draft,
          poId: `DRAFT-${String(index + 1).padStart(3, '0')}`,
        }));
      }

      run.posDrafted = created.length;
      run.skusFlagged = atRisk.length;
      run.savingsEtb = round2(savingsEtb);
      run.budgetUsedEtb = round2(budgetUsedEtb);
      run.durationMs = Date.now() - startedAt.getTime();
      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
      if (runRow && !dryRun) await this.runs.finish(runRow, run);

      if (!dryRun) {
        await this.activity.log(
          trigger === 'cron' ? 'cron' : 'human',
          'run.completed',
          'run',
          runId,
          `${run.skusScanned} SKUs scanned, ${run.skusAtRisk} at risk, ${run.posDrafted} drafts via ${run.model}${
            skipped.length > 0 ? `, ${skipped.length} SKU(s) skipped` : ''
          }; ${run.savingsEtb} ETB saved versus the single-supplier plan.`,
        );
        await this.sendManagerDigest(run, created);
      }

      return { run, drafts: created, skipped };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`run ${runId} failed: ${message}`);
      run.status = 'failed';
      run.error = message.slice(0, 900);
      run.finishedAt = new Date().toISOString();

      if (runRow && !dryRun) {
        try {
          await this.runs.finish(runRow, run);
        } catch {
          /* best effort */
        }
        await this.activity.log(trigger === 'cron' ? 'cron' : 'human', 'run.failed', 'run', runId, message);
      }
      throw error;
    } finally {
      this.activeRun = null;
    }
  }

  /**
   * One digest per scan to the store manager. It is deliberately best effort:
   * a mail outage must never fail a completed run or hide the drafts.
   */
  private async sendManagerDigest(run: Run, orders: PurchaseOrder[]): Promise<void> {
    if (orders.length === 0) return;
    const to = this.settings.managerEmail;
    if (!to) {
      this.logger.warn('manager digest skipped: set MANAGER_EMAIL or MAIL_TO_OVERRIDE');
      return;
    }
    try {
      const { subject, body } = managerDigest(run, orders);
      const result = await this.mailer.send({ to, subject, body });
      await this.activity.log(
        'agent',
        'digest.sent',
        'run',
        run.runId,
        `${orders.length} drafts summarised to ${result.deliveredTo} via ${result.provider}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`manager digest failed for ${run.runId}: ${message}`);
      await this.activity.log('agent', 'digest.failed', 'run', run.runId, message);
    }
  }

  /**
   * Fills the comparison options on drafts created before the feature existed.
   *
   * The order itself is the code plan, so nothing on it changes: the stored
   * quantity, supplier, cost and email become the code option exactly as they
   * are. Only the model's alternative is computed, and only the two options are
   * written. This lets an existing queue be compared without a new scan.
   */
  async rebuildOptions(
    poId?: string,
    force = false,
  ): Promise<{
    updated: string[];
    skipped: Array<{ poId: string; reason: string }>;
  }> {
    const skipped: Array<{ poId: string; reason: string }> = [];
    const candidates = poId
      ? [await this.orders.find(poId)]
      : await this.orders.list({ status: 'pending_approval', limit: 200 });

    const targets = candidates.filter((po) => {
      if (po.status !== 'pending_approval') {
        skipped.push({ poId: po.poId, reason: `status is ${po.status}` });
        return false;
      }
      return force || !po.planOptions;
    });
    if (targets.length === 0) return { updated: [], skipped };

    const startedAt = new Date();
    const g = this.settings.guardrails;
    const planSettings: PlanSettings = {
      safetyStockDays: g.safetyStockDays,
      reviewWindowDays: g.reviewWindowDays,
      maxCoverDays: g.maxCoverDays,
      poCeilingEtb: g.poCeilingEtb,
      serviceLevelZ: 1.65,
      splitSavingThresholdPct: 4,
      maxSuppliersPerSku: 2,
    };

    const [allQuotes, allDemand, suppliers, rawRows, view] = await Promise.all([
      this.procurement.listQuotes(),
      this.procurement.listDemand(),
      this.inventoryRepo.listSuppliers(),
      this.inventory.rawAll(),
      this.inventory.list({ risk: 'all' }),
    ]);

    const rawBySku = new Map(
      rawRows.map((row) => [row.sku.toUpperCase(), row]),
    );
    const viewBySku = new Map(
      view.items.map((item) => [item.sku.toUpperCase(), item]),
    );

    const items: InventoryItemView[] = [];
    for (const po of targets) {
      const item = viewBySku.get(po.sku.toUpperCase());
      if (item) items.push(item);
      else skipped.push({ poId: po.poId, reason: 'inventory row not found' });
    }
    if (items.length === 0) return { updated: [], skipped };

    const biasByCategory = new Map<string, Record<string, number>>();
    for (const category of new Set(items.map((item) => item.category))) {
      biasByCategory.set(category, await this.procurement.costBiasFor(category));
    }

    const { decisions } = await this.decide(items);
    const updated: string[] = [];

    for (const po of targets) {
      const item = viewBySku.get(po.sku.toUpperCase());
      const raw = rawBySku.get(po.sku.toUpperCase());
      if (!item || !raw) continue;

      const decision =
        decisions.get(po.sku.toUpperCase()) ??
        this.deterministicDecision(item, startedAt);

      const plan = planSku({
        item: raw,
        quotes: allQuotes.filter(
          (quote) => quote.sku.toUpperCase() === item.sku.toUpperCase(),
        ),
        suppliers,
        history: allDemand.filter(
          (point) => point.sku.toUpperCase() === item.sku.toUpperCase(),
        ),
        memoryBias: biasByCategory.get(item.category) ?? {},
        settings: planSettings,
        now: startedAt,
        traceId: `${po.runId}:${item.sku}`,
      });

      const codeOption: PlanOption = {
        path: 'code',
        quantity: po.quantity,
        priority: po.priority,
        supplierId: po.supplierId,
        supplierName: po.supplierName,
        unitCostEtb: po.unitCostEtb,
        totalEtb: po.totalEtb,
        daysOfCoverAfter:
          plan.forecast.dailyDemand > 0
            ? round2((item.onHand + po.quantity) / plan.forecast.dailyDemand)
            : 0,
        guardrailNotes: plan.guardrailNotes,
        rationale: po.rationale,
        proposedQuantity: null,
        clamped: false,
        traceId: `${po.runId}:${item.sku}`,
        emailSubject: po.emailSubject,
        emailBody: po.emailBody,
        expectedDelivery: po.expectedDelivery ?? '',
      };

      const proposedQty =
        Number.isFinite(decision.quantity) && decision.quantity > 0
          ? Math.ceil(decision.quantity)
          : null;

      let aiOption: PlanOption | null = null;
      let aiTrace: string | undefined;
      if (proposedQty !== null && proposedQty !== po.quantity) {
        const aiPlan = planSku({
          item: raw,
          quotes: allQuotes.filter(
            (quote) => quote.sku.toUpperCase() === item.sku.toUpperCase(),
          ),
          suppliers,
          history: allDemand.filter(
            (point) => point.sku.toUpperCase() === item.sku.toUpperCase(),
          ),
          memoryBias: biasByCategory.get(item.category) ?? {},
          settings: planSettings,
          now: startedAt,
          traceId: `${po.runId}:${item.sku}:ai`,
          quantityOverride: proposedQty,
        });
        if (aiPlan.action === 'order' && aiPlan.allocations.length > 0) {
          aiOption = optionFrom(
            'ai',
            aiPlan,
            aiPlan.allocations,
            decision.priority,
            item.onHand,
            proposedQty,
            emailFor(
              item,
              aiPlan.allocations[0],
              decision,
              startedAt,
              aiPlan.allocations.length === 1,
            ),
            decision.rationale,
          );
          aiTrace = aiTraceFrom(aiPlan, proposedQty, aiPlan.allocations);
        }
      }

      await this.orders.update(po.poId, {
        planOptions: JSON.stringify(
          [codeOption, aiOption].filter(
            (option): option is PlanOption => option !== null,
          ),
        ).slice(0, 20_000),
        // A choice is append-only. Rebuilding a comparison must not erase who
        // chose what, or the audit trail would lose a decision the customer
        // already made.
        aiDecisionTrace: aiTrace ?? '',
      });
      updated.push(po.poId);
    }

    return { updated, skipped };
  }

  /**
   * Asks the model to re-decide one draft after a human says its number does
   * not match the warehouse arithmetic.
   *
   * The first pass anchors on the baseline quantity, so this call carries the
   * lead-time arithmetic, the code plan built from it, stock on order, supplier
   * capacity, the spend ceiling and the category budget. The answer is priced
   * through the same `planSku` guardrails and appended as a third option.
   *
   * Nothing is overwritten: the code plan and the first AI plan stay in the
   * cell, so the revision is readable beside the two plans it came from. The
   * revision carries the model's own note instead of a second full trace,
   * because the forecast and candidates are identical to the first AI plan.
   */
  async rechallenge(poId: string): Promise<{
    po: PurchaseOrder;
    option: PlanOption;
    model: string;
  }> {
    const po = await this.orders.find(poId);
    if (po.status !== 'pending_approval') {
      throw new ConflictException(
        `the model can only be asked again before approval, this order is ${po.status}`,
      );
    }

    const options = parseStoredOptions(po.planOptions);
    const code = options.find((option) => option.path === 'code');
    const ai = options.find((option) => option.path === 'ai');
    if (!code || !ai) {
      throw new ConflictException(
        'this draft needs a code plan and an AI plan before the model can be asked again',
      );
    }
    if (options.some((option) => option.path === 'ai-retry')) {
      throw new ConflictException(
        'the model has already been asked again for this draft; choose one of the stored plans',
      );
    }

    const startedAt = new Date();
    const g = this.settings.guardrails;
    const planSettings: PlanSettings = {
      safetyStockDays: g.safetyStockDays,
      reviewWindowDays: g.reviewWindowDays,
      maxCoverDays: g.maxCoverDays,
      poCeilingEtb: g.poCeilingEtb,
      serviceLevelZ: 1.65,
      splitSavingThresholdPct: 4,
      maxSuppliersPerSku: 2,
    };

    const [rawRows, view, quotes, demand, suppliers, budgets] = await Promise.all([
      this.inventory.rawAll(),
      this.inventory.list({ risk: 'all' }),
      this.procurement.listQuotes(),
      this.procurement.listDemand(),
      this.inventoryRepo.listSuppliers(),
      this.procurement.listBudgets(),
    ]);

    const raw = rawRows.find(
      (row) => row.sku.toUpperCase() === po.sku.toUpperCase(),
    );
    const item = view.items.find(
      (entry) => entry.sku.toUpperCase() === po.sku.toUpperCase(),
    );
    if (!raw || !item) {
      throw new ConflictException(
        `inventory row for ${po.sku} is not readable right now`,
      );
    }

    const skuQuotes = quotes.filter(
      (quote) => quote.sku.toUpperCase() === po.sku.toUpperCase(),
    );
    const history = demand.filter(
      (point) => point.sku.toUpperCase() === po.sku.toUpperCase(),
    );
    const memoryBias = await this.procurement.costBiasFor(item.category);

    const basePlan = planSku({
      item: raw,
      quotes: skuQuotes,
      suppliers,
      history,
      memoryBias,
      settings: planSettings,
      now: startedAt,
      traceId: `${po.runId}:${po.sku}:rechallenge`,
    });

    const supplierNameById = new Map(
      suppliers.map((supplier) => [supplier.supplierId, supplier.name]),
    );
    const budget = budgets.find((entry) => entry.category === item.category);

    const challenge = await this.gemini.reconsider({
      item,
      forecast: {
        dailyDemand: basePlan.forecast.dailyDemand,
        leadTimeDemand: basePlan.forecast.leadTimeDemand,
        safetyStock: basePlan.forecast.safetyStock,
        reorderPoint: basePlan.forecast.reorderPoint,
        daysOfCover: basePlan.forecast.daysOfCover,
        stockoutRisk: basePlan.forecast.stockoutRisk,
      },
      onOrder: Math.max(0, raw.onOrder ?? 0),
      code: {
        quantity: code.quantity,
        totalEtb: code.totalEtb,
        supplierName: code.supplierName,
        guardrailNotes: code.guardrailNotes,
      },
      firstAsk: {
        quantity: ai.proposedQuantity,
        executable: ai.quantity,
        rationale: ai.rationale.slice(0, 600),
      },
      quotes: skuQuotes.slice(0, 6).map((quote) => ({
        supplierName:
          supplierNameById.get(quote.supplierId) ?? quote.supplierId,
        landedCostEtb:
          quote.landedCostEtb ??
          quote.unitCostEtb + (quote.freightPerUnitEtb ?? 0),
        leadTimeDays: quote.leadTimeDays,
        moq: quote.moq,
        packSize: quote.packSize,
        availableQty: quote.availableQty,
        reliabilityScore: quote.reliabilityScore,
      })),
      budget: budget
        ? {
            category: budget.category,
            budgetEtb: budget.budgetEtb,
            requestedEtb: code.totalEtb,
            status: code.totalEtb > budget.budgetEtb ? 'over' : 'inside',
          }
        : null,
      ceilingEtb: planSettings.poCeilingEtb,
      maxCoverDays: planSettings.maxCoverDays,
    });

    const proposedQty = Math.ceil(challenge.decision.quantity);
    const retryPlan = planSku({
      item: raw,
      quotes: skuQuotes,
      suppliers,
      history,
      memoryBias,
      settings: planSettings,
      now: startedAt,
      traceId: `${po.runId}:${po.sku}:retry`,
      quantityOverride: proposedQty,
    });

    if (retryPlan.action !== 'order' || retryPlan.allocations.length === 0) {
      throw new ConflictException(
        `the revised quantity did not produce a legal order: ${
          retryPlan.guardrailNotes.join('; ') || 'no eligible supplier quote'
        }`,
      );
    }

    const allocations = retryPlan.allocations;
    const email = emailFor(
      item,
      allocations[0],
      challenge.decision,
      startedAt,
      allocations.length === 1,
    );
    const option = optionFrom(
      'ai-retry',
      retryPlan,
      allocations,
      challenge.decision.priority,
      item.onHand,
      proposedQty,
      email,
      challenge.decision.rationale,
    );
    option.revision = {
      note: challenge.revisionNote.slice(0, 600),
      at: startedAt.toISOString(),
    };

    const planOptions = JSON.stringify([...options, option]);
    if (planOptions.length > 20_000) {
      throw new ConflictException(
        'the stored comparison is full; choose one of the two plans already on this draft',
      );
    }

    const updated = await this.orders.update(poId, { planOptions });
    await this.activity.log(
      'human',
      'po.rechallenged',
      'purchase_order',
      poId,
      `The model was asked again and ${
        proposedQty === ai.proposedQuantity
          ? `kept its ${proposedQty} unit ask`
          : `moved from ${
              ai.proposedQuantity === null ? 'no ask' : `${ai.proposedQuantity} units`
            } to ${proposedQty} units`
      }, executable as ${option.quantity} units for ${option.totalEtb} ETB.`,
    );

    return { po: updated, option, model: challenge.model };
  }

  private async decide(items: InventoryItemView[]): Promise<{
    decisions: Map<string, AgentDecision>;
    model: string;
    usage: { inputTokens: number; outputTokens: number };
    fallbackReason: string | null;
  }> {
    try {
      const result = await this.gemini.plan(items);
      const decisions = new Map(
        result.decisions.map((decision) => [
          decision.sku.toUpperCase(),
          decision,
        ]),
      );

      for (const item of items) {
        if (!decisions.has(item.sku.toUpperCase())) {
          decisions.set(
            item.sku.toUpperCase(),
            this.deterministicDecision(item, new Date()),
          );
        }
      }

      return {
        decisions,
        model: result.model,
        usage: result.usage,
        fallbackReason: null,
      };
    } catch (error) {
      const message =
        error instanceof GeminiUnavailableError
          ? error.message
          : error instanceof Error
            ? error.message
            : String(error);

      this.logger.warn(`Gemini failed, using deterministic plan: ${message}`);

      return {
        decisions: new Map(
          items.map((item) => [
            item.sku.toUpperCase(),
            this.deterministicDecision(item, new Date()),
          ]),
        ),
        model: 'deterministic-fallback',
        usage: { inputTokens: 0, outputTokens: 0 },
        fallbackReason: message,
      };
    }
  }

  private deterministicDecision(
    item: InventoryItemView,
    now: Date,
  ): AgentDecision {
    const quantity = Math.max(item.baselineQuantity, item.moq);
    const expectedDelivery = dateOnly(addDays(now, item.leadTimeDays));
    const copy = fallbackEmail(item, quantity, expectedDelivery);
    const cover = Number.isFinite(item.daysOfCover)
      ? `${item.daysOfCover} days`
      : 'no measurable demand';

    return {
      sku: item.sku,
      quantity,
      priority: priorityFor(item.daysOfCover, item.leadTimeDays),
      rationale: `${item.name} has ${cover} of cover against a ${item.leadTimeDays}-day lead time. Ordering ${quantity} restores the safety and review window.`,
      emailSubject: copy.subject,
      emailBody: copy.body,
    };
  }
}

/**
 * Builds the email for one allocation. The model copy is used only when it
 * names the supplier that was actually chosen and contains no digit; anything
 * else falls back to the deterministic template. Extracted so both plans are
 * described by the same rules.
 */
function emailFor(
  item: InventoryItemView,
  allocation: SourcingAllocation,
  decision: AgentDecision,
  startedAt: Date,
  allowModelCopy: boolean,
): { subject: string; body: string; expectedDelivery: string } {
  const expectedDelivery = dateOnly(
    addDays(startedAt, allocation.leadTimeDays),
  );
  const supplierItem: InventoryItemView = {
    ...item,
    supplierName: allocation.supplierName,
    unitCostEtb: allocation.landedCostEtb,
  };
  const template = fallbackEmail(
    supplierItem,
    allocation.quantity,
    expectedDelivery,
  );
  const modelBodyIsSafe =
    allowModelCopy &&
    !/\d/.test(decision.emailBody) &&
    addressesSupplier(decision.emailBody, allocation.supplierName);

  return {
    subject: /\d/.test(decision.emailSubject)
      ? template.subject
      : decision.emailSubject,
    body: modelBodyIsSafe
      ? `${decision.emailBody}\n\nOrder details: ${allocation.quantity} x ${item.name} (${item.sku}) from ${allocation.supplierName}. Unit landed cost ${allocation.landedCostEtb} ETB. Requested delivery: ${expectedDelivery}.`
      : template.body,
    expectedDelivery,
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Adds the model's asked quantity to its own trace. The engine records the
 * executable quantity after the supplier filters and clamps, so without this
 * step the AI trace would show the legal number and hide the gap between what
 * the model asked for and what it can actually order.
 */
function aiTraceFrom(
  plan: SkuPlan,
  proposedQuantity: number | null,
  allocations: SourcingAllocation[],
): string {
  const steps = [...plan.trace.steps];
  if (proposedQuantity !== null) {
    const step = {
      id: 'model-proposal',
      title: 'Model proposal',
      detail: `The model asked for ${proposedQuantity} units. Available supplier capacity and pack rounding produced an executable quantity of ${plan.quantity} units. The guardrail step below then keeps or trims that number.`,
      metrics: {
        proposedQuantity,
        executableQuantity: plan.quantity,
      },
    };
    const guardrailAt = steps.findIndex((entry) => entry.id === 'guardrails');
    steps.splice(guardrailAt === -1 ? steps.length : guardrailAt, 0, step);
  }
  return JSON.stringify({
    ...plan.trace,
    steps,
    allocations,
  }).slice(0, 45_000);
}

/**
 * Reads the stored plan options for a draft. A corrupt cell must not break the
 * comparison screen, so it reads as no plans rather than throwing.
 */
function parseStoredOptions(raw?: string): PlanOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PlanOption[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Flattens one already-guardrailed plan into the shape the comparison card
 * renders. Nothing here decides anything: it only reports what the engines
 * produced, so the two options are described in identical terms.
 */
function optionFrom(
  path: DecisionPath,
  plan: SkuPlan,
  allocations: SourcingAllocation[],
  priority: Priority,
  onHand: number,
  proposedQuantity: number | null,
  email: { subject: string; body: string; expectedDelivery: string },
  rationaleOverride?: string,
): PlanOption {
  const quantity = allocations.reduce((sum, a) => sum + a.quantity, 0);
  const totalEtb = round2(
    allocations.reduce((sum, a) => sum + a.lineTotalEtb, 0),
  );
  const first = allocations[0];
  const dailyDemand = plan.forecast.dailyDemand;

  return {
    path,
    quantity,
    priority,
    supplierId: first?.supplierId ?? '',
    supplierName: first?.supplierName ?? '',
    unitCostEtb: quantity > 0 ? round2(totalEtb / quantity) : 0,
    totalEtb,
    daysOfCoverAfter:
      dailyDemand > 0 ? round2((onHand + quantity) / dailyDemand) : 0,
    guardrailNotes: plan.guardrailNotes,
    rationale: rationaleOverride?.trim() || plan.sourcing?.notes.join(' ') || '',
    proposedQuantity,
    clamped: proposedQuantity !== null && proposedQuantity !== quantity,
    traceId: `${plan.sku}:${path}`,
    emailSubject: email.subject,
    emailBody: email.body,
    expectedDelivery: email.expectedDelivery,
  };
}

/**
 * Shrinks a sourcing plan to the quantity a category budget allows, keeping
 * whole packs and the supplier MOQ. It never scales a line above its original
 * quantity.
 */
function scaleAllocations(
  allocations: SourcingAllocation[],
  targetQty: number,
  quotes: SupplierQuote[],
): SourcingAllocation[] {
  const total = allocations.reduce((sum, line) => sum + line.quantity, 0);
  if (targetQty >= total) return allocations;

  const quoteById = new Map(quotes.map((quote) => [quote.quoteId, quote]));
  const out: SourcingAllocation[] = [];
  let remaining = Math.max(0, targetQty);

  for (const line of allocations) {
    if (remaining <= 0) break;
    const quote = quoteById.get(line.quoteId);
    const pack = quote && quote.packSize > 0 ? quote.packSize : 1;
    const moq = Math.max(0, quote?.moq ?? 0);
    let qty = Math.min(line.quantity, remaining);
    qty = Math.floor(qty / pack) * pack;

    if (qty < moq) {
      const affordableMoq = Math.floor(remaining / pack) * pack;
      qty = affordableMoq >= moq ? affordableMoq : 0;
    }
    if (qty <= 0) continue;

    out.push({
      ...line,
      quantity: qty,
      lineTotalEtb: round2(qty * line.landedCostEtb),
    });
    remaining -= qty;
  }

  return out;
}
