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
