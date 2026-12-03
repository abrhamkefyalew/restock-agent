import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { CalendarService } from '../calendar/calendar.service';
import { ActivityService } from '../activity/activity.service';
import { PurchaseOrder, PurchaseOrderStatus } from '../domain/types';
import { InventoryRepository } from '../inventory/inventory.repository';
import { MailerService } from '../mailer/mailer.service';
import { PurchaseOrdersRepository } from './purchase-orders.repository';

@Injectable()
export class PurchaseOrdersService {
  private readonly logger = new Logger(PurchaseOrdersService.name);

  constructor(
    private readonly repo: PurchaseOrdersRepository,
    private readonly inventory: InventoryRepository,
    private readonly mailer: MailerService,
    private readonly calendar: CalendarService,
    private readonly activity: ActivityService,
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
