import { Injectable } from '@nestjs/common';
import { bool, num, optNum, str } from '../domain/parse';
import { Budget, DemandPoint, SupplierQuote } from '../domain/types';
import { TAB } from '../inventory/inventory.repository';
import { SheetsService } from '../sheets/sheets.service';
import { toObjects } from '../sheets/table';

export interface AgentMemoryRow {
  memoryId: string;
  scope: string;
  key: string;
  value: number;
  confidence: number;
  source: string;
  updatedAt: string;
}

@Injectable()
export class ProcurementRepository {
  constructor(private readonly sheets: SheetsService) {}

  async listQuotes(sku?: string): Promise<SupplierQuote[]> {
    const table = await this.sheets.readTable(TAB.supplierQuotes);
    const wanted = sku?.trim().toLowerCase();
    return toObjects(table)
      .filter((row) => str(row.quote_id) !== '')
      .filter((row) => !wanted || str(row.sku).toLowerCase() === wanted)
      .map((row) => ({
        quoteId: str(row.quote_id),
        supplierId: str(row.supplier_id),
        sku: str(row.sku),
        unitCostEtb: num(row.unit_cost_etb),
        freightPerUnitEtb: optNum(row.freight_per_unit_etb) ?? null,
        landedCostEtb: optNum(row.landed_cost_etb),
        leadTimeDays: num(row.lead_time_days),
        moq: num(row.moq),
        packSize: num(row.pack_size) || 1,
        availableQty: num(row.available_qty),
        reliabilityScore: num(row.reliability_score),
        validUntil: str(row.valid_until),
      }));
  }

  async listBudgets(period?: string): Promise<Budget[]> {
    const table = await this.sheets.readTable(TAB.budgets);
    return toObjects(table)
      .filter((row) => str(row.category) !== '')
      .filter((row) => !period || str(row.period) === period)
      .map((row) => ({
        category: str(row.category),
        period: str(row.period),
        budgetEtb: num(row.budget_etb),
        alertThresholdPct: num(row.alert_threshold_pct),
        owner: str(row.owner),
      }));
  }

  async listDemand(sku?: string): Promise<DemandPoint[]> {
    const table = await this.sheets.readTable(TAB.demandHistory);
    const wanted = sku?.trim().toLowerCase();
    return toObjects(table)
      .filter((row) => str(row.sku) !== '')
      .filter((row) => !wanted || str(row.sku).toLowerCase() === wanted)
      .map((row) => ({
        sku: str(row.sku),
        date: str(row.date),
        unitsSold: num(row.units_sold),
        promotionFlag: bool(row.promotion_flag),
      }));
  }

  async listMemory(): Promise<AgentMemoryRow[]> {
    const table = await this.sheets.readTable(TAB.agentMemory);
    return toObjects(table)
      .filter((row) => str(row.memory_id) !== '')
      .map((row) => ({
        memoryId: str(row.memory_id),
        scope: str(row.scope),
        key: str(row.key),
        value: num(row.value),
        confidence: num(row.confidence),
        source: str(row.source),
        updatedAt: str(row.updated_at),
      }));
  }

  /** Clears learned biases while keeping the sheet header row. */
  async clearMemory(): Promise<number> {
    return this.sheets.clearRows(TAB.agentMemory);
  }

  /**
   * Active cost biases for a product category, from the bounded learning loop.
   * The total per supplier is capped at 10% so memory can never dominate the
   * hard filters.
   */
  async costBiasFor(category: string): Promise<Record<string, number>> {
    const memory = await this.listMemory();
    const now = Date.now();
    const bias: Record<string, number> = {};

    for (const entry of memory) {
      if (entry.scope !== category && entry.scope !== 'global') continue;
      if (!entry.key.startsWith('cost_bias:')) continue;
      if (entry.value <= 0) continue;

      const updated = new Date(entry.updatedAt).getTime();
      if (Number.isFinite(updated) && now - updated > 30 * 86_400_000) continue;

      const supplierId = entry.key.slice('cost_bias:'.length).trim();
      if (!supplierId) continue;
      bias[supplierId] = (bias[supplierId] ?? 0) + entry.value;
    }

    for (const supplierId of Object.keys(bias)) {
      bias[supplierId] = Math.min(0.1, Math.round(bias[supplierId] * 1000) / 1000);
    }
    return bias;
  }
}
