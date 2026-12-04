import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CatalogService } from './catalog.service';

const INVENTORY = [
  'sku',
  'name',
  'category',
  'supplier_id',
  'on_hand',
  'reorder_point',
  'safety_stock',
  'moq',
  'pack_size',
  'unit_cost_etb',
  'unit_price_etb',
  'gross_margin_pct',
  'lead_time_days',
  'avg_daily_sales_7d',
  'avg_daily_sales_30d',
  'on_order',
  'status',
];

const SUPPLIERS = [
  'supplier_id',
  'name',
  'category',
  'contact_email',
  'lead_time_days',
  'moq',
  'payment_terms',
  'on_time_rate',
  'fill_rate',
  'quality_score',
  'active',
  'rating',
];

const QUOTES = [
  'quote_id',
  'supplier_id',
  'sku',
  'unit_cost_etb',
  'freight_per_unit_etb',
  'landed_cost_etb',
  'lead_time_days',
  'moq',
  'pack_size',
  'available_qty',
  'reliability_score',
  'valid_until',
];

const BUDGETS = [
  'category',
  'period',
  'budget_etb',
  'alert_threshold_pct',
  'owner',
];

interface StoredTable {
  header: string[];
  rows: Array<{ rowNumber: number; values: string[] }>;
}

class FakeSheets {
  readonly tables = new Map<string, StoredTable>();
  readonly writes: string[] = [];

  seed(tab: string, header: string[], rows: string[][]): void {
    this.tables.set(tab, {
      header,
      rows: rows.map((values, index) => ({ rowNumber: index + 2, values })),
    });
  }

  async readTable(tab: string): Promise<StoredTable> {
    const table = this.tables.get(tab);
    if (!table) return { header: [], rows: [] };
    return {
      header: [...table.header],
      rows: table.rows.map((row) => ({
        rowNumber: row.rowNumber,
        values: [...row.values],
      })),
    };
  }

  async appendRow(tab: string, values: string[]): Promise<number> {
    const table = this.tables.get(tab);
    if (!table) throw new Error(`no table ${tab}`);
    const rowNumber = table.rows.length + 2;
    table.rows.push({ rowNumber, values: [...values] });
    this.writes.push(`append ${tab}`);
    return rowNumber;
  }

  async updateRow(tab: string, rowNumber: number, values: string[]): Promise<void> {
    const table = this.tables.get(tab);
    const row = table?.rows.find((item) => item.rowNumber === rowNumber);
    if (!row) throw new Error(`no row ${rowNumber} in ${tab}`);
    row.values = [...values];
    this.writes.push(`update ${tab}`);
  }
}

class FakeActivity {
  readonly entries: Array<{ action: string; detail: string }> = [];

  async log(
    _actor: string,
    action: string,
    _entity: string,
    _entityId: string,
    detail: string,
  ): Promise<void> {
    this.entries.push({ action, detail });
  }
}

const product = (sku: string, overrides: Partial<Record<string, string>> = {}) => {
  const base: Record<string, string> = {
    sku,
    name: 'Sparkling Water',
    category: 'Beverage',
    supplier_id: 'SUP-01',
    on_hand: '40',
    reorder_point: '24',
    safety_stock: '12',
    moq: '24',
    pack_size: '6',
    unit_cost_etb: '10',
    unit_price_etb: '20',
    gross_margin_pct: '50.0',
    lead_time_days: '7',
    avg_daily_sales_7d: '4',
    avg_daily_sales_30d: '4',
    on_order: '0',
    status: 'active',
    ...overrides,
  };
  return INVENTORY.map((key) => base[key] ?? '');
};

describe('CatalogService', () => {
  let sheets: FakeSheets;
  let activity: FakeActivity;
  let catalog: CatalogService;

  beforeEach(() => {
    sheets = new FakeSheets();
    activity = new FakeActivity();
    catalog = new CatalogService(
      sheets as never,
      activity as never,
    );
    sheets.seed('inventory', INVENTORY, [product('SKU-1001')]);
    sheets.seed('suppliers', SUPPLIERS, [
      ['SUP-01', 'Biftu Trading', 'Pantry', 'biftu@example.com', '7', '24', 'Net 30', '0.93', '0.96', '4.5', 'true', '4.6'],
      ['SUP-02', 'Abay Wholesale', 'Pantry', 'abay@example.com', '10', '24', 'Net 45', '0.88', '0.91', '4.1', 'true', '4.2'],
    ]);
    sheets.seed('supplier_quotes', QUOTES, [
      ['Q-0001', 'SUP-01', 'SKU-1001', '620', '19', '639', '7', '24', '6', '400', '0.93', '2027-03-31'],
      ['Q-0002', 'SUP-02', 'SKU-1001', '583', '23', '606', '11', '24', '6', '453', '0.88', '2027-03-31'],
    ]);
    sheets.seed('budgets', BUDGETS, [
      ['Beverage', '2026-12', '45000', '85', 'Store Manager'],
    ]);
  });

  it('lists the schema and the rows, and never exposes the tab name', async () => {
    const list = await catalog.list('products');
    expect(list.title).toBe('Products');
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0].__id).toBe('SKU-1001');
    expect(list.fields.map((field) => field.name)).toContain('on_hand');
    expect(list.fields.map((field) => field.name)).not.toContain('gross_margin_pct');
  });

  it('rejects a field the engines own instead of ignoring it', async () => {
    await expect(
      catalog.create('products', { sku: 'SKU-2000', status: 'active' }, 'admin@example.com'),
    ).rejects.toThrow(/"status" is not a writable field/);
    expect(sheets.writes).toHaveLength(0);
  });

  it('rejects a negative or malformed number', async () => {
    await expect(
      catalog.create('products', { sku: 'SKU-2000', on_hand: -5 }, 'admin@example.com'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      catalog.create('products', { sku: 'SKU-2000', unit_cost_etb: '12.345' }, 'admin@example.com'),
    ).rejects.toThrow(/two decimals/);
  });

  it('rejects a reference to a supplier that does not exist', async () => {
    await expect(
      catalog.create(
        'products',
        {
          sku: 'SKU-2000',
          name: 'Green Tea',
          category: 'Beverage',
          supplier_id: 'SUP-99',
        },
        'admin@example.com',
      ),
    ).rejects.toThrow(/does not exist in suppliers/);
  });

  it('creates a product with derived margin and an activity row', async () => {
    const created = await catalog.create(
      'products',
      {
        sku: 'SKU-2000',
        name: 'Green Tea',
        category: 'Beverage',
        supplier_id: 'SUP-02',
        on_hand: 12,
        unit_cost_etb: 30,
        unit_price_etb: 40,
      },
      'admin@example.com',
    );

    expect(created.sku).toBe('SKU-2000');
    expect(created.__margin).toBe('25.0');
    expect(created.__status).toBe('active');
    expect(activity.entries[0].action).toBe('catalog.create');
    expect(activity.entries[0].detail).toContain('admin@example.com');
  });

  it('updates only the fields it is given and keeps the rest', async () => {
    const updated = await catalog.update(
      'products',
      'SKU-1001',
      { on_hand: 80 },
      'admin@example.com',
    );

    expect(updated.on_hand).toBe('80');
    expect(updated.name).toBe('Sparkling Water');
    expect(updated.unit_cost_etb).toBe('10');
    expect(activity.entries[0].detail).toContain('on_hand: 40 -> 80');
  });

  it('refuses to rewrite the identity of a row', async () => {
    await expect(
      catalog.update('products', 'SKU-1001', { sku: 'SKU-9999' }, 'admin@example.com'),
    ).rejects.toThrow(/cannot be changed/);
  });

  it('soft deletes a product and restores it', async () => {
    const archived = await catalog.softDelete('products', 'SKU-1001', 'admin@example.com');
    expect(archived.__archived).toBe(true);
    expect(archived.__status).toBe('archived');

    const restored = await catalog.restore('products', 'SKU-1001', 'admin@example.com');
    expect(restored.__archived).toBe(false);
    expect(restored.__status).toBe('active');
  });

  it('soft deletes a supplier by clearing active, not by removing the row', async () => {
    const supplier = await catalog.softDelete('suppliers', 'SUP-02', 'admin@example.com');
    expect(supplier.active).toBe('false');
    expect(supplier.__archived).toBe(true);
    expect(sheets.tables.get('suppliers')?.rows).toHaveLength(2);
  });

  it('auto-numbers a quote and derives the landed cost', async () => {
    const created = await catalog.create(
      'quotes',
      {
        supplier_id: 'SUP-01',
        sku: 'SKU-1001',
        unit_cost_etb: 500,
        freight_per_unit_etb: 25,
        lead_time_days: 5,
        moq: 24,
        pack_size: 6,
        available_qty: 300,
        valid_until: '2027-06-30',
      },
      'admin@example.com',
    );

    expect(created.quote_id).toBe('Q-0003');
    expect(created.__landed).toBe('525.00');
  });

  it('retires a quote by expiring it, which sourcing already excludes', async () => {
    const retired = await catalog.softDelete('quotes', 'Q-0002', 'admin@example.com');
    expect(retired.valid_until).toBe('2000-01-01');
    expect(retired.__archived).toBe(true);
  });

  it('does not delete a budget, because a budget is a period plan', async () => {
    await expect(
      catalog.softDelete('budgets', 'Beverage|2026-12', 'admin@example.com'),
    ).rejects.toThrow(/period plan/);
  });

  it('updates a budget and rejects a bad period', async () => {
    const updated = await catalog.update(
      'budgets',
      'Beverage|2026-12',
      { budget_etb: 60000 },
      'admin@example.com',
    );
    expect(updated.budget_etb).toBe('60000');

    await expect(
      catalog.create(
        'budgets',
        { category: 'Dairy', period: '2026-13', budget_etb: 1000 },
        'admin@example.com',
      ),
    ).rejects.toThrow(/2026-12/);
  });

  it('reports an unknown entity instead of guessing', async () => {
    await expect(catalog.list('users')).rejects.toThrow(NotFoundException);
  });
});
