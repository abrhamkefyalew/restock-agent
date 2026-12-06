import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CalendarService } from '../calendar/calendar.service';
import { ActivityService } from '../activity/activity.service';
import { PurchaseOrder, PurchaseOrderStatus, DecisionPath, PlanOption } from '../domain/types';
import { num, str } from '../domain/parse';
import { InventoryRepository, TAB } from '../inventory/inventory.repository';
import { MailerService } from '../mailer/mailer.service';
import { SheetsService } from '../sheets/sheets.service';
import { toObjects } from '../sheets/table';
import { PurchaseOrdersRepository } from './purchase-orders.repository';

/** Category budget position after a plan is applied. */
export interface BudgetCheck {
  category: string;
  budgetEtb: number | null;
  spentEtb: number;
  overByEtb: number;
  withinBudget: boolean;
}

@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(
    private readonly repo: PurchaseOrdersRepository,
    private readonly inventory: InventoryRepository,
    private readonly mailer: MailerService,
    private readonly calendar: CalendarService,
    private readonly activity: ActivityService,
    private readonly sheets: SheetsService,
  ) {}

  list(options: { status?: PurchaseOrderStatus; limit?: number }) {
    return this.repo.list(options);
  }

  get(poId: string) {
    return this.repo.find(poId);
  }

  byRun(runId: string) {
    return this.repo.byRun(runId);
  }

  /**
   * Applies one of the two stored plans to the draft.
   *
   * Append-only by design: the chosen option is copied onto the order, the
   * rejected option stays inside plan_options, and an activity row records who
   * chose what and when. Re-choosing is allowed until approval and appends a
   * new row rather than erasing the previous choice.
   */
  async choose(
    poId: string,
    path: DecisionPath,
    actor?: string,
  ): Promise<{ po: PurchaseOrder; budget: BudgetCheck }> {
    const { po } = await this.repo.findWithRow(poId);

    if (po.status !== 'pending_approval') {
      throw new ConflictException(
        `a plan can only be chosen before approval, this order is ${po.status}`,
      );
    }

    const options = parsePlanOptions(po.planOptions);
    const option = options.find((candidate) => candidate.path === path);
    if (!option) {
      throw new ConflictException(
        path === 'code'
          ? 'this order has no stored code plan'
          : path === 'ai'
            ? 'the model did not propose a different plan for this order'
            : 'the model has not been asked again for this order',
      );
    }

    const updated = await this.repo.update(poId, {
      quantity: option.quantity,
      priority: option.priority,
      supplierId: option.supplierId,
      supplierName: option.supplierName,
      unitCostEtb: option.unitCostEtb,
      totalEtb: option.totalEtb,
      rationale: option.rationale,
      expectedDelivery: option.expectedDelivery,
      emailSubject: option.emailSubject,
      emailBody: option.emailBody,
      chosenPath: option.path,
      chosenBy: actor?.trim() || 'human',
      chosenAt: new Date().toISOString(),
    });

    // A bigger plan spends more of a shared category budget, so the position is
    // recomputed after the choice rather than trusted from draft time.
    const budget = await this.budgetCheck(updated);
    if (!budget.withinBudget) {
      await this.activity.log(
        'human',
        'po.budget_over',
        'purchase_order',
        poId,
        `${budget.category} is over budget by ${budget.overByEtb} ETB after choosing the ${option.path} plan (${budget.spentEtb} spent of ${budget.budgetEtb}).`,
      );
    }

    await this.activity.log(
      'human',
      'po.path_chosen',
      'purchase_order',
      poId,
      `${option.path} plan chosen by ${actor?.trim() || 'human'}: ${option.quantity} units, ${option.totalEtb} ETB, ${option.supplierName}`,
    );

    return { po: updated, budget };
  }

  /**
   * Compares the category spend for the run against the category budget.
   *
   * The agent already allocates within budget at draft time, so this only moves
   * when a human picks the larger AI plan. It is a warning, not a block: the
   * person who chose the plan is allowed to accept the overspend, and the
   * activity log records it.
   */
  private async budgetCheck(po: PurchaseOrder): Promise<BudgetCheck> {
    const [orders, rows, budgetTable] = await Promise.all([
      this.repo.byRun(po.runId),
      this.inventory.listInventory(),
      this.sheets.readTable(TAB.budgets),
    ]);

    const categoryBySku = new Map(
      rows.map((row) => [row.sku.toUpperCase(), row.category]),
    );
    const category = categoryBySku.get(po.sku.toUpperCase()) ?? 'Uncategorised';

    const budgets = toObjects(budgetTable)
      .filter((row) => str(row.category) !== '')
      .map((row) => ({
        category: str(row.category),
        budgetEtb: num(row.budget_etb),
      }));
    const budget = budgets.find(
      (entry) => entry.category.toLowerCase() === category.toLowerCase(),
    );

    const spentEtb = orders
      .filter(
        (order) =>
          order.status !== 'rejected' &&
          order.status !== 'failed' &&
          categoryBySku.get(order.sku.toUpperCase()) === category,
      )
      .reduce((sum, order) => sum + order.totalEtb, 0);

    if (!budget) {
      return {
        category,
        budgetEtb: null,
        spentEtb,
        overByEtb: 0,
        withinBudget: true,
      };
    }

    const overByEtb = Math.max(0, Math.round((spentEtb - budget.budgetEtb) * 100) / 100);
    return {
      category,
      budgetEtb: budget.budgetEtb,
      spentEtb,
      overByEtb,
      withinBudget: overByEtb === 0,
    };
  }

  async emailPreview(poId: string) {
    const po = await this.repo.find(poId);
    const suppliers = await this.inventory.supplierMap();
    const supplier = suppliers.get(po.supplierId);
    const override = process.env.MAIL_TO_OVERRIDE?.trim() || null;
    const intended = supplier?.contactEmail ?? '(supplier email missing)';

    return {
      poId: po.poId,
      subject: po.emailSubject,
      body: po.emailBody,
      intendedTo: intended,
      deliveredTo: override ?? intended,
      redirected: Boolean(override && override !== intended),
    };
  }

  async approve(poId: string, note?: string): Promise<PurchaseOrder> {
    const { po } = await this.repo.findWithRow(poId);

    // Approving is idempotent: a second click must not send a second email.
    if (po.status === 'sent' || po.status === 'delivered') return po;
    if (po.status === 'rejected') {
      throw new ConflictException('this purchase order was rejected');
    }

    // A draft that carries both plans must have an explicit choice first, so
    // the audit trail never shows an order approved on an unchosen plan.
    if (po.planOptions && !po.chosenPath) {
      throw new ConflictException(
        'choose the code plan or the AI plan before approving this order',
      );
    }

    const suppliers = await this.inventory.supplierMap();
    const supplier = suppliers.get(po.supplierId);
    if (!supplier?.contactEmail) {
      throw new ConflictException(
        `supplier ${po.supplierId} has no contact email in the suppliers tab`,
      );
    }

    const approvedAt = new Date().toISOString();
    await this.repo.update(poId, { status: 'approved', approvedAt });
    await this.activity.log(
      'human',
      'po.approved',
      'purchase_order',
      poId,
      note?.trim() ? `Approved with note: ${note.trim()}` : 'Approved for dispatch',
    );

    let deliveredTo = supplier.contactEmail;
    let providerMessageId: string | null = null;
    try {
      const result = await this.mailer.send({
        to: supplier.contactEmail,
        subject: po.emailSubject,
        body: po.emailBody,
      });
      deliveredTo = result.deliveredTo;
      providerMessageId = result.id || null;

      await this.activity.log(
        'agent',
        'email.sent',
        'purchase_order',
        poId,
        `Supplier email sent to ${deliveredTo} via ${result.provider} (${result.id})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`email failed for ${poId}: ${message}`);
      await this.repo.update(poId, { status: 'failed' });
      await this.activity.log(
        'agent',
        'email.failed',
        'purchase_order',
        poId,
        `Supplier email failed: ${message}`,
      );
      throw new BadGatewayException(`supplier email failed: ${message}`);
    }

    const sentAt = new Date().toISOString();
    const expectedDelivery =
      po.expectedDelivery && /^\d{4}-\d{2}-\d{2}$/.test(po.expectedDelivery)
        ? po.expectedDelivery
        : new Date(Date.now() + supplier.leadTimeDays * 86_400_000)
            .toISOString()
            .slice(0, 10);

    const updated = await this.repo.update(poId, {
      status: 'sent',
      sentAt,
      expectedDelivery,
      providerMessageId,
    });

    // The calendar reminder is useful but secondary. A calendar outage must not
    // make the user think the supplier email was not sent.
    try {
      const event = await this.calendar.bookDelivery({
        poId,
        skuName: po.skuName,
        quantity: po.quantity,
        supplierName: po.supplierName,
        expectedDelivery,
      });
      await this.repo.update(poId, { calendarEventId: event.eventId });
      updated.calendarEventId = event.eventId;
      await this.activity.log(
        'agent',
        'calendar.booked',
        'purchase_order',
        poId,
        `Delivery follow-up booked for ${expectedDelivery} (event ${event.eventId})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`calendar booking failed for ${poId}: ${message}`);
      await this.activity.log(
        'agent',
        'calendar.failed',
        'purchase_order',
        poId,
        `Calendar booking failed after email was sent: ${message}`,
      );
    }

    return updated;
  }

  async reject(poId: string, reason: string): Promise<PurchaseOrder> {
    const { po } = await this.repo.findWithRow(poId);

    if (po.status === 'sent' || po.status === 'delivered') {
      throw new ConflictException('a sent purchase order cannot be rejected');
    }
    if (po.status === 'rejected') return po;

    const updated = await this.repo.update(poId, { status: 'rejected' });
    await this.activity.log(
      'human',
      'po.rejected',
      'purchase_order',
      poId,
      reason.trim(),
    );
    return updated;
  }

  /** Injected into the agent when a draft is created. */
  async logDraft(po: PurchaseOrder, guardrailNotes: string[]): Promise<void> {
    await this.activity.log(
      'agent',
      'po.drafted',
      'purchase_order',
      po.poId,
      [
        `Drafted ${po.quantity} x ${po.skuName} from ${po.supplierName}.`,
        guardrailNotes.length ? `Guardrails: ${guardrailNotes.join('; ')}.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
  }
}

/**
 * Reads the stored plan options. A draft from before the comparison feature
 * has no column, and a corrupt value must not break the order screen, so both
 * cases return an empty list and the UI falls back to a single plan.
 */
function parsePlanOptions(raw?: string): PlanOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PlanOption[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
