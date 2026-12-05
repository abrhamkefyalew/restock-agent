import { Injectable, NotFoundException } from '@nestjs/common';
import { dateOnly, newPoId } from '../domain/ids';
import { num, str } from '../domain/parse';
import {
  DecisionPath,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderStatus,
} from '../domain/types';
import { TAB } from '../inventory/inventory.repository';
import { SheetsService } from '../sheets/sheets.service';
import { toObjects, toValues } from '../sheets/table';

export interface PurchaseOrderWithRow {
  po: PurchaseOrder;
  rowNumber: number;
}

@Injectable()
export class PurchaseOrdersRepository {
  constructor(private readonly sheets: SheetsService) {}

  private async readAll(): Promise<PurchaseOrder[]> {
    const table = await this.sheets.readTable(TAB.purchaseOrders);
    return toObjects(table)
      .filter((row) => str(row.po_id) !== '')
      .map(mapRow);
  }

  async list(options: {
    status?: PurchaseOrderStatus;
    limit?: number;
  } = {}): Promise<PurchaseOrder[]> {
    const all = await this.readAll();
    let items = all;
    if (options.status) items = items.filter((po) => po.status === options.status);

    return items
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, options.limit ?? 50);
  }

  async byRun(runId: string): Promise<PurchaseOrder[]> {
    const all = await this.readAll();
    return all
      .filter((po) => po.runId === runId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async find(poId: string): Promise<PurchaseOrder> {
    const { po } = await this.findWithRow(poId);
    return po;
  }

  async findWithRow(poId: string): Promise<PurchaseOrderWithRow> {
    const table = await this.sheets.readTable(TAB.purchaseOrders);
    const objects = toObjects(table);
    const index = objects.findIndex(
      (row) => str(row.po_id).toLowerCase() === poId.toLowerCase(),
    );
    if (index === -1) throw new NotFoundException(`unknown purchase order: ${poId}`);

    return {
      po: mapRow(objects[index]),
      rowNumber: table.rows[index].rowNumber,
    };
  }

  async countForDay(dayPrefix: string): Promise<number> {
    const all = await this.readAll();
    return all.filter((po) => po.poId.startsWith(dayPrefix)).length;
  }

  async insertDrafts(
    drafts: Array<Omit<PurchaseOrder, 'poId'>>,
    now = new Date(),
  ): Promise<PurchaseOrder[]> {
    if (drafts.length === 0) return [];

    const table = await this.sheets.readTable(TAB.purchaseOrders);
    const dayPrefix = `PO-${dateOnly(now).replace(/-/g, '')}`;
    const existing = table.rows.filter((row) => {
      const id = str(row.values[table.header.indexOf('po_id')] ?? '');
      return id.startsWith(dayPrefix);
    }).length;

    const created: PurchaseOrder[] = drafts.map((draft, index) => ({
      ...draft,
      poId: newPoId(existing + index + 1, now),
    }));

    const rows = created.map((po) => toValues(table.header, poToRow(po)));
    await this.sheets.appendRows(TAB.purchaseOrders, rows);

    return created;
  }

  /** Purchases lines for a supplier basket. */
  async insertItems(items: PurchaseOrderItem[]): Promise<void> {
    if (items.length === 0) return;
    const table = await this.sheets.readTable(TAB.purchaseOrderItems);
    const rows = items.map((item) => toValues(table.header, itemToRow(item)));
    await this.sheets.appendRows(TAB.purchaseOrderItems, rows);
  }

  async itemsByPo(poId: string): Promise<PurchaseOrderItem[]> {
    const table = await this.sheets.readTable(TAB.purchaseOrderItems);
    return toObjects(table)
      .filter(
        (row) => str(row.po_id).toLowerCase() === poId.toLowerCase(),
      )
      .map(mapItem);
  }

  async update(
    poId: string,
    patch: Partial<PurchaseOrder>,
  ): Promise<PurchaseOrder> {
    const table = await this.sheets.readTable(TAB.purchaseOrders);
    const objects = toObjects(table);
    const index = objects.findIndex(
      (row) => str(row.po_id).toLowerCase() === poId.toLowerCase(),
    );
    if (index === -1) throw new NotFoundException(`unknown purchase order: ${poId}`);

    const current = mapRow(objects[index]);
    const updated: PurchaseOrder = { ...current, ...patch };
    const rowNumber = table.rows[index].rowNumber;

    await this.sheets.updateRow(
      TAB.purchaseOrders,
      rowNumber,
      toValues(table.header, poToRow(updated)),
    );

    return updated;
  }
}

function mapRow(row: Record<string, string>): PurchaseOrder {
  return {
    poId: str(row.po_id),
    runId: str(row.run_id),
    sku: str(row.sku),
    skuName: str(row.sku_name),
    supplierId: str(row.supplier_id),
    supplierName: str(row.supplier_name),
    quantity: num(row.quantity),
    unitCostEtb: num(row.unit_cost_etb),
    totalEtb: num(row.total_etb),
    status: str(row.status) as PurchaseOrderStatus,
    priority: str(row.priority) as PurchaseOrder['priority'],
    rationale: str(row.rationale),
    createdAt: str(row.created_at),
    approvedAt: str(row.approved_at) || null,
    sentAt: str(row.sent_at) || null,
    expectedDelivery: str(row.expected_delivery) || null,
    idempotencyKey: str(row.idempotency_key),
    emailSubject: str(row.email_subject),
    emailBody: str(row.email_body),
    approvedBy: str(row.approved_by) || null,
    calendarEventId: str(row.calendar_event_id) || null,
    providerMessageId: str(row.provider_message_id) || null,
    confirmedQty: str(row.confirmed_qty) === '' ? null : num(row.confirmed_qty),
    decisionTrace: str(row.decision_trace) || undefined,
    aiDecisionTrace: str(row.ai_decision_trace) || undefined,
    planOptions: str(row.plan_options) || undefined,
    chosenPath: (str(row.chosen_path) as DecisionPath) || null,
    chosenBy: str(row.chosen_by) || null,
    chosenAt: str(row.chosen_at) || null,
  };
}

function poToRow(po: PurchaseOrder): Record<string, string> {
  return {
    po_id: po.poId,
    run_id: po.runId,
    sku: po.sku,
    sku_name: po.skuName,
    supplier_id: po.supplierId,
    supplier_name: po.supplierName,
    quantity: String(po.quantity),
    unit_cost_etb: String(po.unitCostEtb),
    total_etb: String(po.totalEtb),
    status: po.status,
    priority: po.priority,
    rationale: po.rationale,
    created_at: po.createdAt,
    approved_at: po.approvedAt ?? '',
    sent_at: po.sentAt ?? '',
    expected_delivery: po.expectedDelivery ?? '',
    idempotency_key: po.idempotencyKey,
    email_subject: po.emailSubject,
    email_body: po.emailBody,
    approved_by: po.approvedBy ?? '',
    calendar_event_id: po.calendarEventId ?? '',
    provider_message_id: po.providerMessageId ?? '',
    confirmed_qty: po.confirmedQty === null || po.confirmedQty === undefined ? '' : String(po.confirmedQty),
    decision_trace: po.decisionTrace ?? '',
    ai_decision_trace: po.aiDecisionTrace ?? '',
    plan_options: po.planOptions ?? '',
    chosen_path: po.chosenPath ?? '',
    chosen_by: po.chosenBy ?? '',
    chosen_at: po.chosenAt ?? '',
  };
}

function mapItem(row: Record<string, string>): PurchaseOrderItem {
  return {
    itemId: str(row.item_id),
    poId: str(row.po_id),
    sku: str(row.sku),
    skuName: str(row.sku_name),
    quantity: num(row.qty),
    unitCostEtb: num(row.unit_cost_etb),
    lineTotalEtb: num(row.line_total_etb),
    rationale: str(row.rationale),
    riskIfDelayed: str(row.risk_if_delayed),
  };
}

function itemToRow(item: PurchaseOrderItem): Record<string, string> {
  return {
    item_id: item.itemId,
    po_id: item.poId,
    sku: item.sku,
    sku_name: item.skuName,
    qty: String(item.quantity),
    unit_cost_etb: String(item.unitCostEtb),
    line_total_etb: String(item.lineTotalEtb),
    rationale: item.rationale,
    risk_if_delayed: item.riskIfDelayed,
  };
}

export { mapRow as mapPurchaseOrderRow };
