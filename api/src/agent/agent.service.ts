import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { applyGuardrails, priorityFor } from '../domain/guardrails';
import { addDays, dateOnly, newRunId } from '../domain/ids';
import { fallbackEmail } from '../domain/mail.template';
import {
  AgentDecision,
  InventoryItemView,
  PurchaseOrder,
  Run,
  RunResult,
} from '../domain/types';
import { GeminiService, GeminiUnavailableError } from '../gemini/gemini.service';
import { InventoryService } from '../inventory/inventory.service';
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
    private readonly gemini: GeminiService,
    private readonly runs: RunsRepository,
    private readonly orders: PurchaseOrdersRepository,
    private readonly orderService: PurchaseOrdersService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityService,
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

      const drafts: Array<Omit<PurchaseOrder, 'poId'>> = [];
      const skipped: Array<{ sku: string; reason: string }> = [];
      const guardrailNotes = new Map<string, string[]>();
      const seen = new Set<string>();
      const g = this.settings.guardrails;

      for (const item of atRisk) {
        if (seen.has(item.sku)) continue;
        seen.add(item.sku);

        const decision = decisions.get(item.sku) ?? this.deterministicDecision(item, startedAt);
        const guard = applyGuardrails({
          proposedQuantity: decision.quantity,
          avgDailySales: item.avgDailySales,
          leadTimeDays: item.leadTimeDays,
          packSize: item.packSize,
          moq: item.moq,
          unitCostEtb: item.unitCostEtb,
          onHand: item.onHand,
          maxCoverDays: g.maxCoverDays,
          safetyStockDays: g.safetyStockDays,
          poCeilingEtb: g.poCeilingEtb,
        });

        if (guard.blocked || guard.quantity <= 0) {
          skipped.push({
            sku: item.sku,
            reason: guard.notes.join('; ') || 'guardrails reduced the order to zero',
          });
          continue;
        }

        if (guard.notes.length) {
          guardrailNotes.set(item.sku, guard.notes);
        }

        const expectedDelivery = dateOnly(
          addDays(startedAt, item.leadTimeDays),
        );

        const template = fallbackEmail(item, guard.quantity, expectedDelivery);
        const modelBodyIsSafe = !/\d/.test(decision.emailBody);
        const emailBody = modelBodyIsSafe
          ? `${decision.emailBody}\n\nOrder details: ${guard.quantity} x ${item.name} (${item.sku}). Requested delivery: ${expectedDelivery}.`
          : template.body;
        const emailSubject = /\d/.test(decision.emailSubject)
          ? template.subject
          : decision.emailSubject;

        drafts.push({
          runId,
          sku: item.sku,
          skuName: item.name,
          supplierId: item.supplierId,
          supplierName: item.supplierName,
          quantity: guard.quantity,
          unitCostEtb: item.unitCostEtb,
          totalEtb: guard.totalEtb,
          status: 'pending_approval',
          priority: decision.priority,
          rationale: guard.notes.length
            ? `${decision.rationale} Final order quantity ${guard.quantity} after guardrail: ${guard.notes.join('; ')}.`
            : decision.rationale,
          createdAt: startedAt.toISOString(),
          approvedAt: null,
          sentAt: null,
          expectedDelivery,
          idempotencyKey: `${item.sku}:${runId}`,
          emailSubject,
          emailBody,
        });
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
      } else {
        created = drafts.map((draft, index) => ({
          ...draft,
          poId: `DRAFT-${String(index + 1).padStart(3, '0')}`,
        }));
      }

      run.posDrafted = created.length;
      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
      if (runRow && !dryRun) await this.runs.finish(runRow, run);

      if (!dryRun) {
        await this.activity.log(
          trigger === 'cron' ? 'cron' : 'human',
          'run.completed',
          'run',
          runId,
          `${run.skusScanned} SKUs scanned, ${run.skusAtRisk} at risk, ${run.posDrafted} drafts via ${run.model}`,
        );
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
