/**
 * Master data, described once and driven from this table.
 *
 * Only the fields listed here can ever be written. Everything else in the tab
 * is either an identity column or a derived value that the engines own, so a
 * request that mentions it is rejected rather than silently ignored. That is
 * what keeps a hand edit from turning the scorecards and the decision trace
 * into fiction.
 */
export type FieldType =
  | 'text'
  | 'int'
  | 'money'
  | 'percent'
  | 'date'
  | 'email'
  | 'bool'
  | 'ref';

export interface FieldDef {
  type: FieldType;
  label: string;
  required?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  /** For `ref`: the entity whose id this field points at. */
  ref?: EntityKey;
  /** Shown next to the input, and used as the create-form default. */
  hint?: string;
  /** Only accepted on create; an identity the user must not rewrite later. */
  createOnly?: boolean;
}

export interface SoftDeleteDef {
  column: string;
  /** Value written on delete. */
  value: string;
  /** Value written on restore. */
  restore: string;
  /** How the list reports it. */
  label: string;
}

export interface EntityDef {
  key: EntityKey;
  tab: string;
  /** One column, or a composite key such as budgets (category + period). */
  idColumns: string[];
  title: string;
  subtitle: string;
  /** Auto-numbered ids: prefix and zero padding. Omit when the user supplies it. */
  idPrefix?: string;
  idPadding?: number;
  idColumn?: string;
  fields: Record<string, FieldDef>;
  /** Defaults applied on create only, never on update. */
  createDefaults?: Record<string, string>;
  softDelete?: SoftDeleteDef;
  /** Values computed from the writable fields after every write. */
  derive?: (row: Record<string, string>) => Record<string, string>;
  /** Cannot be created from the admin panel. */
  createDisabled?: string;
  deleteDisabled?: string;
}

export type EntityKey = 'products' | 'suppliers' | 'quotes' | 'budgets';

const margin = (row: Record<string, string>): Record<string, string> => {
  const cost = Number(row.unit_cost_etb);
  const price = Number(row.unit_price_etb);
  if (!Number.isFinite(cost) || !Number.isFinite(price) || price <= 0) {
    return { gross_margin_pct: '' };
  }
  return { gross_margin_pct: (((price - cost) / price) * 100).toFixed(1) };
};

export const ENTITIES: Record<EntityKey, EntityDef> = {
  products: {
    key: 'products',
    tab: 'inventory',
    idColumns: ['sku'],
    idColumn: 'sku',
    title: 'Products',
    subtitle:
      'Stock, cost and lead time per SKU. Sales history is observed, not typed here.',
    fields: {
      sku: {
        type: 'text',
        label: 'SKU',
        required: true,
        maxLength: 40,
        createOnly: true,
        hint: 'Your own identifier, e.g. SKU-1019. Cannot be changed later.',
      },
      name: { type: 'text', label: 'Name', required: true, maxLength: 80 },
      category: { type: 'text', label: 'Category', required: true, maxLength: 40 },
      supplier_id: {
        type: 'ref',
        ref: 'suppliers',
        label: 'Default supplier',
        required: true,
      },
      on_hand: { type: 'int', label: 'On hand', min: 0, max: 1_000_000 },
      reorder_point: { type: 'int', label: 'Reorder point', min: 0, max: 1_000_000 },
      safety_stock: { type: 'int', label: 'Safety stock', min: 0, max: 1_000_000 },
      moq: { type: 'int', label: 'MOQ', min: 1, max: 100_000 },
      pack_size: { type: 'int', label: 'Pack size', min: 1, max: 1_000 },
      unit_cost_etb: { type: 'money', label: 'Unit cost (ETB)', min: 0, max: 1_000_000 },
      unit_price_etb: {
        type: 'money',
        label: 'Unit price (ETB)',
        min: 0,
        max: 1_000_000,
      },
      lead_time_days: { type: 'int', label: 'Lead time (days)', min: 0, max: 365 },
    },
    createDefaults: {
      status: 'active',
      on_order: '0',
      avg_daily_sales_7d: '0',
      avg_daily_sales_30d: '0',
    },
    softDelete: {
      column: 'status',
      value: 'archived',
      restore: 'active',
      label: 'archived',
    },
    derive: margin,
  },

  suppliers: {
    key: 'suppliers',
    tab: 'suppliers',
    idColumns: ['supplier_id'],
    idColumn: 'supplier_id',
    idPrefix: 'SUP-',
    idPadding: 2,
    title: 'Suppliers',
    subtitle:
      'Contact and terms. The scorecard is measured from deliveries, so it is read-only.',
    fields: {
      name: { type: 'text', label: 'Name', required: true, maxLength: 80 },
      category: { type: 'text', label: 'Category', required: true, maxLength: 40 },
      contact_email: {
        type: 'email',
        label: 'Order email',
        required: true,
        maxLength: 200,
      },
      lead_time_days: { type: 'int', label: 'Lead time (days)', min: 0, max: 365 },
      moq: { type: 'int', label: 'MOQ', min: 1, max: 100_000 },
      payment_terms: { type: 'text', label: 'Payment terms', maxLength: 40 },
      active: {
        type: 'bool',
        label: 'Active',
        hint: 'An inactive supplier is skipped by sourcing, not deleted.',
      },
    },
    createDefaults: {
      on_time_rate: '0',
      fill_rate: '0',
      quality_score: '0',
      rating: '0',
      active: 'true',
    },
    softDelete: {
      column: 'active',
      value: 'false',
      restore: 'true',
      label: 'inactive',
    },
  },

  quotes: {
    key: 'quotes',
    tab: 'supplier_quotes',
    idColumns: ['quote_id'],
    idColumn: 'quote_id',
    idPrefix: 'Q-',
    idPadding: 4,
    title: 'Supplier quotes',
    subtitle:
      'Without a quote a supplier is invisible to sourcing. Expired quotes are kept for history.',
    fields: {
      supplier_id: {
        type: 'ref',
        ref: 'suppliers',
        label: 'Supplier',
        required: true,
      },
      sku: { type: 'ref', ref: 'products', label: 'SKU', required: true },
      unit_cost_etb: { type: 'money', label: 'Unit cost (ETB)', min: 0, max: 1_000_000 },
      freight_per_unit_etb: {
        type: 'money',
        label: 'Freight per unit (ETB)',
        min: 0,
        max: 100_000,
      },
      lead_time_days: { type: 'int', label: 'Lead time (days)', min: 0, max: 365 },
      moq: { type: 'int', label: 'MOQ', min: 1, max: 100_000 },
      pack_size: { type: 'int', label: 'Pack size', min: 1, max: 1_000 },
      available_qty: { type: 'int', label: 'Available qty', min: 0, max: 1_000_000 },
      valid_until: { type: 'date', label: 'Valid until' },
    },
    createDefaults: { reliability_score: '0' },
    softDelete: {
      column: 'valid_until',
      value: '2000-01-01',
      restore: '2099-12-31',
      label: 'expired',
    },
    derive: (row) => {
      const cost = Number(row.unit_cost_etb);
      const freight = Number(row.freight_per_unit_etb);
      if (!Number.isFinite(cost) || !Number.isFinite(freight)) {
        return { landed_cost_etb: '' };
      }
      return { landed_cost_etb: (cost + freight).toFixed(2) };
    },
  },

  budgets: {
    key: 'budgets',
    tab: 'budgets',
    idColumns: ['category', 'period'],
    title: 'Budgets',
    subtitle:
      'The monthly cap per category. Lowering a budget to zero blocks new orders in that category.',
    deleteDisabled:
      'A budget is a period plan, not a record. Set the amount to zero to stop spend; the row stays so the period keeps its history.',
    fields: {
      category: {
        type: 'text',
        label: 'Category',
        required: true,
        maxLength: 40,
        createOnly: true,
      },
      period: {
        type: 'text',
        label: 'Period',
        required: true,
        maxLength: 7,
        createOnly: true,
        hint: 'YYYY-MM',
      },
      budget_etb: { type: 'money', label: 'Budget (ETB)', min: 0, max: 10_000_000 },
      alert_threshold_pct: {
        type: 'percent',
        label: 'Alert threshold (%)',
        min: 1,
        max: 100,
      },
      owner: { type: 'text', label: 'Owner', maxLength: 80 },
    },
  },
};

export const ENTITY_KEYS = Object.keys(ENTITIES) as EntityKey[];

export const entityDef = (key: string): EntityDef | null =>
  (ENTITIES as Record<string, EntityDef>)[key] ?? null;
