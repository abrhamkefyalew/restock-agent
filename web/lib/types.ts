import type { components } from './api-schema';

export type InventoryItem = components['schemas']['InventoryItem'];
export type InventorySummary = components['schemas']['InventorySummary'];
export type InventoryResponse = {
  items: InventoryItem[];
  summary: InventorySummary;
};
export type PurchaseOrder = components['schemas']['PurchaseOrder'];
export type Run = components['schemas']['Run'];
export type RunResult = components['schemas']['RunResult'];
export type RunDetail = {
  run: Run;
  purchaseOrders: PurchaseOrder[];
};
export type Settings = components['schemas']['Settings'];
export type SkuPlan = components['schemas']['SkuPlan'];
export type DecisionTrace = components['schemas']['DecisionTrace'];
export type ScenarioResult = components['schemas']['ScenarioResult'];
export type AnalyticsSummary = components['schemas']['AnalyticsSummary'];
export type Budget = components['schemas']['Budget'];
export type BudgetAllocation = components['schemas']['BudgetAllocation'];
export type TraceResponse = {
  poId: string;
  rebuilt: boolean;
  trace: DecisionTrace;
  /** The trace behind the model's plan, when the draft carries one. */
  aiTrace?: DecisionTrace | null;
};
export type SupplierBasket = {
  supplierId: string;
  supplierName: string;
  totalEtb: number;
  orders: PurchaseOrder[];
};
export type MemoryRow = {
  memoryId: string;
  scope: string;
  key: string;
  value: number;
  confidence: number;
  source: string;
  updatedAt: string;
};
export type SourcingException = components['schemas']['SourcingException'];
export type Health = {
  status: 'ok';
  service: string;
  time: string;
  config: Record<string, boolean | string>;
};
export type EmailPreview = {
  poId: string;
  subject: string;
  body: string;
  intendedTo: string;
  deliveredTo: string;
  redirected: boolean;
};
