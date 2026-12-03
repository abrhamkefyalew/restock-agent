import { Injectable } from '@nestjs/common';
import { bool, num, optNum, str } from '../domain/parse';
import { InventoryRow, SupplierRow } from '../domain/types';
import { SheetsService } from '../sheets/sheets.service';
import { toObjects } from '../sheets/table';

export const TAB = {
  inventory: 'inventory',
  suppliers: 'suppliers',
  supplierQuotes: 'supplier_quotes',
  budgets: 'budgets',
  demandHistory: 'demand_history',
  purchaseOrders: 'purchase_orders',
  purchaseOrderItems: 'purchase_order_items',
  activityLog: 'activity_log',
  runs: 'runs',
  agentMemory: 'agent_memory',
} as const;

@Injectable()
export class InventoryRepository {
  constructor(private readonly sheets: SheetsService) {}

  async listInventory(): Promise<InventoryRow[]> {
    const table = await this.sheets.readTable(TAB.inventory);
    return toObjects(table)
      .filter((row) => str(row.sku) !== '')
      // An archived product is a soft delete: the row stays for history and the
      // audit trail, but the scan must not draft orders for it.
      .filter((row) => str(row.status).toLowerCase() !== 'archived')
      .map((row) => ({
        sku: str(row.sku),
        name: str(row.name),
        category: str(row.category),
        supplierId: str(row.supplier_id),
        onHand: num(row.on_hand),
        avgDailySales: num(row.avg_daily_sales_7d),
        leadTimeDays: num(row.lead_time_days),
        packSize: num(row.pack_size) || 1,
        moq: num(row.moq),
        unitCostEtb: num(row.unit_cost_etb),
        reorderPoint: num(row.reorder_point),
        status: str(row.status) || 'active',
        avgDailySales30d: optNum(row.avg_daily_sales_30d),
        unitPriceEtb: optNum(row.unit_price_etb),
        grossMarginPct: optNum(row.gross_margin_pct),
        safetyStock: optNum(row.safety_stock),
        onOrder: optNum(row.on_order),
      }));
  }

  async listSuppliers(): Promise<SupplierRow[]> {
    const table = await this.sheets.readTable(TAB.suppliers);
    return toObjects(table)
      .filter((row) => str(row.supplier_id) !== '')
      .map((row) => ({
        supplierId: str(row.supplier_id),
        name: str(row.name),
        category: str(row.category),
        contactEmail: str(row.contact_email),
        leadTimeDays: num(row.lead_time_days),
        moq: num(row.moq),
        paymentTerms: str(row.payment_terms),
        rating: num(row.rating),
        onTimeRate: optNum(row.on_time_rate),
        fillRate: optNum(row.fill_rate),
        qualityScore: optNum(row.quality_score),
        active:
          row.active === undefined || str(row.active) === ''
            ? true
            : bool(row.active),
      }));
  }

  async supplierMap(): Promise<Map<string, SupplierRow>> {
    const suppliers = await this.listSuppliers();
    return new Map(suppliers.map((s) => [s.supplierId, s]));
  }
}
