export type RiskStatus = 'critical' | 'at_risk' | 'healthy';

export interface InventoryRow {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  onHand: number;
  avgDailySales: number;
  leadTimeDays: number;
  packSize: number;
  moq: number;
  unitCostEtb: number;
  reorderPoint: number;
  status: string;
  /** v2 additive fields. Optional so older seed rows still load. */
  avgDailySales30d?: number;
  unitPriceEtb?: number;
  grossMarginPct?: number;
  safetyStock?: number;
  onOrder?: number;
}

export interface SupplierRow {
  supplierId: string;
  name: string;
  category: string;
  contactEmail: string;
  leadTimeDays: number;
  moq: number;
  paymentTerms: string;
  rating: number;
  /** v2 additive fields. */
  onTimeRate?: number;
  fillRate?: number;
  qualityScore?: number;
  active?: boolean;
}

export interface RiskAssessment {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  onHand: number;
  /** Stock already on an open purchase order. Optional on older seed rows. */
  onOrder?: number;
  avgDailySales: number;
  leadTimeDays: number;
  daysOfCover: number;
  reorderPoint: number;
  packSize: number;
  moq: number;
  unitCostEtb: number;
  status: RiskStatus;
  projectedStockout: string | null;
  /** Deterministic starting point before the model is consulted. */
  baselineQuantity: number;
}

export interface InventoryItemView extends RiskAssessment {
  supplierName: string;
}

export interface InventorySummary {
  total: number;
  critical: number;
  atRisk: number;
  healthy: number;
  stockValueEtb: number;
}

export type Priority = 'urgent' | 'high' | 'normal';

/** Which plan produced the numbers on a draft. */
export type DecisionPath = 'code' | 'ai' | 'ai-retry';

/**
 * One executable candidate plan for a single SKU.
 *
 * Both options are produced inside the same run. Both have already passed the
 * guardrails, the supplier hard filters and the category budget, so either one
 * is legal to send. The difference between them is judgement, not legality.
 */
export interface PlanOption {
  path: DecisionPath;
  quantity: number;
  priority: Priority;
  supplierId: string;
  supplierName: string;
  unitCostEtb: number;
  totalEtb: number;
  daysOfCoverAfter: number;
  guardrailNotes: string[];
  rationale: string;
  /** What the model asked for, before the guardrails. Null on the code path. */
  proposedQuantity: number | null;
  /** True when the guardrails changed the proposed quantity. */
  clamped: boolean;
  traceId: string;
  /** The exact email this option would send. Stored so a choice is a copy. */
  emailSubject: string;
  emailBody: string;
  expectedDelivery: string;
  /**
   * Only on an `ai-retry` option: what the model said when it was asked to
   * reconsider its own number against the code plan's arithmetic.
   */
  revision?: { note: string; at: string };
}

export type PurchaseOrderStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'sent'
  | 'confirmed'
  | 'partially_confirmed'
  | 'delivered'
  | 'failed';

/** A single SKU line inside a supplier basket. */
export interface PurchaseOrderItem {
  itemId: string;
  poId: string;
  sku: string;
  skuName: string;
  quantity: number;
  unitCostEtb: number;
  lineTotalEtb: number;
  rationale: string;
  riskIfDelayed: string;
}

export interface PurchaseOrder {
  poId: string;
  runId: string;
  sku: string;
  skuName: string;
  supplierId: string;
  supplierName: string;
  quantity: number;
  unitCostEtb: number;
  totalEtb: number;
  status: PurchaseOrderStatus;
  priority: Priority;
  rationale: string;
  createdAt: string;
  approvedAt: string | null;
  sentAt: string | null;
  expectedDelivery: string | null;
  idempotencyKey: string;
  emailSubject: string;
  emailBody: string;
  /** v2 additive fields for the basket / audit model. */
  approvedBy?: string | null;
  calendarEventId?: string | null;
  providerMessageId?: string | null;
  /** Quantity the supplier actually confirmed, from the signed webhook. */
  confirmedQty?: number | null;
  decisionTrace?: string;
  /** The trace behind the model's own plan, stored next to the code trace. */
  aiDecisionTrace?: string;
  items?: PurchaseOrderItem[];
  /**
   * Both candidate plans as JSON. Written once at draft time and never
   * rewritten, so the rejected option stays readable in the audit trail.
   */
  planOptions?: string;
  /** Which option the human picked. Null until somebody chooses. */
  chosenPath?: DecisionPath | null;
  chosenBy?: string | null;
  chosenAt?: string | null;
}

export interface Run {
  runId: string;
  startedAt: string;
  finishedAt: string | null;
  trigger: 'manual' | 'cron';
  skusScanned: number;
  skusAtRisk: number;
  posDrafted: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  status: 'running' | 'completed' | 'failed';
  error: string | null;
  /** v2 additive fields. */
  savingsEtb?: number;
  budgetUsedEtb?: number;
  skusFlagged?: number;
  durationMs?: number;
}

export interface AgentDecision {
  sku: string;
  quantity: number;
  priority: Priority;
  rationale: string;
  emailSubject: string;
  emailBody: string;
}

export interface RunResult {
  run: Run;
  drafts: PurchaseOrder[];
  skipped: Array<{ sku: string; reason: string }>;
}

export interface DraftPurchaseOrder {
  po: Omit<PurchaseOrder, 'poId'>;
  rowNumber: number;
}

// ---------------------------------------------------------------------------
// v2 procurement types
// ---------------------------------------------------------------------------

export interface SupplierQuote {
  quoteId: string;
  supplierId: string;
  sku: string;
  unitCostEtb: number;
  /**
   * Deliberately nullable: a missing freight cost is not a free cost. The
   * sourcing engine rejects the quote instead of treating it as zero.
   */
  freightPerUnitEtb: number | null;
  /** Informational only. The engine recomputes landed cost. */
  landedCostEtb?: number;
  leadTimeDays: number;
  moq: number;
  packSize: number;
  availableQty: number;
  /** 0..1 */
  reliabilityScore: number;
  /** ISO date, YYYY-MM-DD. */
  validUntil: string;
}

export interface Budget {
  category: string;
  /** Reporting period, e.g. 2026-12. */
  period: string;
  budgetEtb: number;
  alertThresholdPct: number;
  owner: string;
}

export interface DemandPoint {
  sku: string;
  date: string;
  unitsSold: number;
  promotionFlag: boolean;
}

export interface Forecast {
  sku: string;
  baseDailyDemand: number;
  trendPerDay: number;
  weekdayFactor: number;
  dailyDemand: number;
  sigma: number;
  leadTimeDays: number;
  leadTimeDemand: number;
  safetyStock: number;
  reorderPoint: number;
  daysOfCover: number;
  projectedStockout: string | null;
  stockoutRisk: number;
  serviceLevelZ: number;
  confidenceBand: { low: number; high: number };
  inputs: {
    avgDailySales7d: number;
    avgDailySales30d: number;
    onHand: number;
    onOrder: number;
  };
}

export type ForecastRisk = 'critical' | 'at_risk' | 'healthy';

export interface SourcingAllocation {
  supplierId: string;
  supplierName: string;
  quoteId: string;
  quantity: number;
  landedCostEtb: number;
  lineTotalEtb: number;
  score: number;
  leadTimeDays: number;
  isSplit: boolean;
}

export interface SupplierCandidate {
  quote: SupplierQuote;
  supplierId: string;
  supplierName: string;
  landedCostEtb: number;
  leadTimeDays: number;
  reliability: number;
  moqPenalty: number;
  score: number;
  eligible: boolean;
  exclusionReason: string | null;
  capacityInsufficient: boolean;
  reasons: string[];
}

export interface SourcingResult {
  sku: string;
  requiredQty: number;
  candidates: SupplierCandidate[];
  allocations: SourcingAllocation[];
  split: boolean;
  totalLandedCostEtb: number;
  singleSupplierCostEtb: number | null;
  savingVsSingleEtb: number;
  savingPct: number;
  notes: string[];
}

export interface BudgetLineInput {
  sku: string;
  category: string;
  unitCostEtb: number;
  unitPriceEtb?: number;
  requestedQty: number;
  /** The lowest quantity that still protects the safety-stock floor. */
  minSafeQty: number;
  marginAtRiskEtb: number;
  critical: boolean;
  tier?: 'critical' | 'standard' | 'slow';
}

export interface BudgetAllocationLine {
  sku: string;
  category: string;
  requestedQty: number;
  allocatedQty: number;
  requestedEtb: number;
  allocatedEtb: number;
  status: 'full' | 'reduced' | 'deferred' | 'blocked';
  reason: string;
  priority: number;
}

export interface BudgetAllocation {
  category: string;
  budgetEtb: number;
  requestedEtb: number;
  allocatedEtb: number;
  remainingEtb: number;
  utilisationPct: number;
  withinBudget: boolean;
  requiresOverride: boolean;
  lines: BudgetAllocationLine[];
  notes: string[];
}

export interface TraceStep {
  id: string;
  title: string;
  detail: string;
  metrics?: Record<string, string | number | null>;
}

export interface DecisionTrace {
  traceId: string;
  sku: string;
  createdAt: string;
  forecast: Forecast | null;
  candidates: SupplierCandidate[];
  allocations: SourcingAllocation[];
  guardrails: {
    quantity: number;
    totalEtb: number;
    blocked: boolean;
    notes: string[];
  } | null;
  budget: BudgetAllocationLine | null;
  memory: { applied: boolean; detail: string | null };
  steps: TraceStep[];
}

export type RejectionCategory =
  | 'price'
  | 'quality'
  | 'lead_time'
  | 'quantity'
  | 'budget'
  | 'other';

export interface SupplierScorecard {
  supplierId: string;
  supplierName: string;
  orders: number;
  onTimeDeliveries: number;
  shortFills: number;
  onTimeRate: number;
  fillRate: number;
  spendEtb: number;
}
