import { createHmac, timingSafeEqual } from 'crypto';
import { PurchaseOrderStatus, RejectionCategory } from './types';

/**
 * The complete purchase order state machine. Any transition not listed here is
 * illegal, including a "helpful" retry that skips approval.
 */
export const ALLOWED_TRANSITIONS: Record<
  PurchaseOrderStatus,
  PurchaseOrderStatus[]
> = {
  pending_approval: ['approved', 'rejected'],
  approved: ['sent', 'failed'],
  sent: ['confirmed', 'partially_confirmed'],
  confirmed: ['delivered'],
  partially_confirmed: ['pending_approval'],
  failed: ['pending_approval'],
  delivered: [],
  rejected: [],
};

export function canTransition(
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus,
): boolean {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

export function assertTransition(
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus,
): void {
  if (!canTransition(from, to)) {
    throw new Error(`illegal purchase order transition: ${from} -> ${to}`);
  }
}

export function nextStatusAfterConfirmation(
  orderedQty: number,
  confirmedQty: number,
): 'confirmed' | 'partially_confirmed' {
  return confirmedQty >= orderedQty ? 'confirmed' : 'partially_confirmed';
}

/** HMAC-SHA256 over `<timestamp>.<raw body>`, hex encoded. */
export function signPayload(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

export interface VerifyWebhookInput {
  secret: string;
  timestamp: string;
  rawBody: string;
  signature: string;
  now?: Date;
  toleranceSeconds?: number;
}

export type VerifyWebhookResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Validates a supplier confirmation callback: known secret, a signature over
 * the timestamp and raw body, and a five-minute timestamp window. A valid
 * signature on an unknown PO is still rejected by the caller.
 */
export function verifyWebhook(input: VerifyWebhookInput): VerifyWebhookResult {
  if (!input.secret) return { ok: false, reason: 'webhook secret is not configured' };
  if (!input.signature) return { ok: false, reason: 'signature header is missing' };

  const timestamp = Number(input.timestamp);
  if (!Number.isFinite(timestamp)) {
    return { ok: false, reason: 'timestamp header is missing or invalid' };
  }

  const now = input.now ?? new Date();
  const tolerance = input.toleranceSeconds ?? 300;
  const ageSeconds = Math.abs(now.getTime() / 1000 - timestamp);
  if (ageSeconds > tolerance) {
    return { ok: false, reason: 'timestamp is outside the five-minute window' };
  }

  const expected = signPayload(input.secret, input.timestamp, input.rawBody);
  const received = input.signature.trim().toLowerCase();
  if (expected.length !== received.length) {
    return { ok: false, reason: 'signature does not match' };
  }

  const matches = timingSafeEqual(
    Buffer.from(expected, 'utf8'),
    Buffer.from(received, 'utf8'),
  );
  return matches ? { ok: true } : { ok: false, reason: 'signature does not match' };
}

const PRICE = ['expensive', 'price', 'cost', 'cheaper', 'overpriced', 'rate'];
const BUDGET = ['budget', 'afford', 'cash', 'spend', 'cap'];
const QUALITY = ['quality', 'damaged', 'defect', 'broken', 'bad', 'expired'];
const LEAD_TIME = ['late', 'delay', 'lead time', 'slow', 'delivery', 'leadtime'];
const QUANTITY = ['quantity', 'too much', 'too many', 'overstock', 'moq', 'pack'];

/** Maps free-text rejection notes onto a stable category for the memory loop. */
export function classifyRejection(reason: string): RejectionCategory {
  const text = (reason ?? '').toLowerCase();
  if (BUDGET.some((k) => text.includes(k))) return 'budget';
  if (PRICE.some((k) => text.includes(k))) return 'price';
  if (QUALITY.some((k) => text.includes(k))) return 'quality';
  if (LEAD_TIME.some((k) => text.includes(k))) return 'lead_time';
  if (QUANTITY.some((k) => text.includes(k))) return 'quantity';
  return 'other';
}

export interface SupplierConfirmation {
  poId: string;
  supplierId: string;
  orderedQty: number;
  confirmedQty: number;
  expectedDelivery?: string;
  shortfallReason?: string;
}

export interface ConfirmationOutcome {
  targetStatus: 'confirmed' | 'partially_confirmed';
  shortfallQty: number;
  note: string;
}

export function evaluateConfirmation(
  confirmation: SupplierConfirmation,
): ConfirmationOutcome {
  const ordered = Math.max(0, confirmation.orderedQty);
  const confirmed = Math.max(0, confirmation.confirmedQty);
  const shortfallQty = Math.max(0, ordered - confirmed);
  const targetStatus = nextStatusAfterConfirmation(ordered, confirmed);

  return {
    targetStatus,
    shortfallQty,
    note:
      targetStatus === 'confirmed'
        ? 'supplier confirmed the full quantity'
        : `supplier short-filled by ${shortfallQty} units; the balance needs a re-plan`,
  };
}
