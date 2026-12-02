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
}

export interface RiskAssessment {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  onHand: number;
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

export type PurchaseOrderStatus =
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'sent'
  | 'delivered'
  | 'failed';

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
