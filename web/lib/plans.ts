/**
 * Shared reader for the two candidate plans stored on a purchase order.
 *
 * The API writes them once at draft time. Nothing here decides anything: it
 * only turns the stored JSON into something the UI can compare.
 */
export interface PlanOption {
  path: 'code' | 'ai' | 'ai-retry';
  quantity: number;
  priority: 'urgent' | 'high' | 'normal';
  supplierId: string;
  supplierName: string;
  unitCostEtb: number;
  totalEtb: number;
  daysOfCoverAfter: number;
  guardrailNotes: string[];
  rationale: string;
  proposedQuantity: number | null;
  clamped: boolean;
  traceId: string;
  emailSubject: string;
  emailBody: string;
  expectedDelivery: string;
  /** Only on an `ai-retry` option: the model's note on why it moved. */
  revision?: { note: string; at: string };
}

export function parsePlanOptions(raw?: string): PlanOption[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PlanOption[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export interface PlanDelta {
  quantity: number;
  cost: number;
  cover: number;
}

/** Difference between the AI plan and the code plan. Null if either is missing. */
export function planDelta(options: PlanOption[]): PlanDelta | null {
  const code = options.find((option) => option.path === 'code');
  const ai = options.find((option) => option.path === 'ai');
  if (!code || !ai) return null;
  return {
    quantity: ai.quantity - code.quantity,
    cost: ai.totalEtb - code.totalEtb,
    cover: ai.daysOfCoverAfter - code.daysOfCoverAfter,
  };
}
