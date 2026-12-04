import { Injectable, NotFoundException } from '@nestjs/common';
import { assessAll } from '../domain/risk.engine';
import {
  InventoryItemView,
  InventoryRow,
  InventorySummary,
  RiskAssessment,
} from '../domain/types';
import { SettingsService } from '../settings/settings.service';
import { InventoryRepository } from './inventory.repository';

export type RiskFilter = 'all' | 'at_risk' | 'healthy';

@Injectable()
export class InventoryService {
  constructor(
    private readonly repo: InventoryRepository,
    private readonly settings: SettingsService,
  ) {}

  private assess(items: InventoryRow[]): RiskAssessment[] {
    const g = this.settings.guardrails;
    return assessAll(items, {
      safetyStockDays: g.safetyStockDays,
      reviewWindowDays: g.reviewWindowDays,
    });
  }

  private async joined(): Promise<InventoryItemView[]> {
    const [items, suppliers] = await Promise.all([
      this.repo.listInventory(),
      this.repo.supplierMap(),
    ]);

    return this.assess(items).map((item) => ({
      ...item,
      supplierName: suppliers.get(item.supplierId)?.name ?? 'Unknown supplier',
    }));
  }

  private summarise(items: InventoryItemView[]): InventorySummary {
    return {
      total: items.length,
      critical: items.filter((i) => i.status === 'critical').length,
      atRisk: items.filter((i) => i.status === 'at_risk').length,
      healthy: items.filter((i) => i.status === 'healthy').length,
      stockValueEtb: Math.round(
        items.reduce((sum, i) => sum + i.onHand * i.unitCostEtb, 0),
      ),
    };
  }

  async list(options: { risk?: RiskFilter; q?: string } = {}): Promise<{
    items: InventoryItemView[];
    summary: InventorySummary;
  }> {
    const all = await this.joined();

    let items = all;
    if (options.risk === 'at_risk') {
      items = items.filter((i) => i.status !== 'healthy');
    } else if (options.risk === 'healthy') {
      items = items.filter((i) => i.status === 'healthy');
    }

    const q = (options.q ?? '').trim().toLowerCase();
    if (q) {
      items = items.filter(
        (i) =>
          i.sku.toLowerCase().includes(q) ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      );
    }

    items = [...items].sort((a, b) => a.daysOfCover - b.daysOfCover);

    return { items, summary: this.summarise(all) };
  }

  async bySku(sku: string): Promise<InventoryItemView> {
    const items = await this.joined();
    const found = items.find((i) => i.sku.toLowerCase() === sku.toLowerCase());
    if (!found) throw new NotFoundException(`unknown SKU: ${sku}`);
    return found;
  }

  /** Raw v2 rows for the planning engine, including optional fields. */
  async rawAll(): Promise<InventoryRow[]> {
    return this.repo.listInventory();
  }

  async rawBySku(sku: string): Promise<InventoryRow> {
    const items = await this.repo.listInventory();
    const found = items.find((i) => i.sku.toLowerCase() === sku.toLowerCase());
    if (!found) throw new NotFoundException(`unknown SKU: ${sku}`);
    return found;
  }

  /** At-risk SKUs, most urgent first. Used by the agent run. */
  async atRisk(): Promise<InventoryItemView[]> {
    const items = await this.joined();
    return items
      .filter((i) => i.status !== 'healthy')
      .sort((a, b) => a.daysOfCover - b.daysOfCover);
  }
}
