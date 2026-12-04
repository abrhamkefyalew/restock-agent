import { RejectionCategory } from './types';
import { classifyRejection } from './webhook';

export type MemoryKind =
  | 'cost_penalty'
  | 'lead_time_penalty'
  | 'reliability_penalty'
  | 'moq_penalty';

export interface RejectionEvent {
  reason: string;
  category?: RejectionCategory;
  supplierId: string;
  /** Product category, used as the memory scope. Falls back to "global". */
  productCategory?: string;
  /** ISO timestamp of the rejection. */
  at: string;
}

export interface MemoryAdjustment {
  scope: string;
  supplierId: string;
  kind: MemoryKind;
  /** Bounded fraction. For a cost penalty, 0.10 means +10% on landed cost. */
  adjustment: number;
  sampleCount: number;
  reason: RejectionCategory;
  expiresAt: string;
  note: string;
}

export interface LearningOptions {
  now?: Date;
  /** Two rejections are required before any adjustment is applied. */
  minCount?: number;
  maxAdjustment?: number;
  perRejection?: number;
  decayDays?: number;
}

const DAY_MS = 86_400_000;

const kindFor = (category: RejectionCategory): MemoryKind => {
  switch (category) {
    case 'lead_time':
      return 'lead_time_penalty';
    case 'quality':
      return 'reliability_penalty';
    case 'quantity':
      return 'moq_penalty';
    default:
      return 'cost_penalty';
  }
};

function parseDate(value: string, fallback: Date): Date {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

/**
 * Turns repeated rejection reasons into a bounded, decaying supplier
 * preference. It is deliberately conservative: two events are required, the
 * adjustment is capped, and it expires so a stale objection cannot live
 * forever.
 */
export function applyLearning(
  events: RejectionEvent[],
  options: LearningOptions = {},
): MemoryAdjustment[] {
  const now = options.now ?? new Date();
  const minCount = options.minCount ?? 2;
  const maxAdjustment = options.maxAdjustment ?? 0.1;
  const perRejection = options.perRejection ?? 0.05;
  const decayDays = options.decayDays ?? 30;
  const cutoff = now.getTime() - decayDays * DAY_MS;

  const groups = new Map<
    string,
    {
      scope: string;
      supplierId: string;
      reason: RejectionCategory;
      count: number;
      latest: Date;
    }
  >();

  for (const event of events) {
    const at = parseDate(event.at, now);
    if (at.getTime() < cutoff) continue;

    const reason = event.category ?? classifyRejection(event.reason);
    const scope = event.productCategory?.trim() || 'global';
    const key = `${scope}::${event.supplierId}::${reason}`;
    const current = groups.get(key) ?? {
      scope,
      supplierId: event.supplierId,
      reason,
      count: 0,
      latest: at,
    };
    current.count += 1;
    if (at.getTime() > current.latest.getTime()) current.latest = at;
    groups.set(key, current);
  }

  const adjustments: MemoryAdjustment[] = [];
  for (const group of groups.values()) {
    if (group.count < minCount) continue;
    const adjustment = Math.min(maxAdjustment, perRejection * group.count);
    const expiresAt = new Date(
      group.latest.getTime() + decayDays * DAY_MS,
    ).toISOString();

    adjustments.push({
      scope: group.scope,
      supplierId: group.supplierId,
      kind: kindFor(group.reason),
      adjustment: Math.round(adjustment * 1000) / 1000,
      sampleCount: group.count,
      reason: group.reason,
      expiresAt,
      note: `learned from ${group.count} "${group.reason}" rejections in ${group.scope}; adjustment ${Math.round(
        adjustment * 100,
      )}% until ${expiresAt.slice(0, 10)}`,
    });
  }

  return adjustments.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope.localeCompare(b.scope);
    return a.supplierId.localeCompare(b.supplierId);
  });
}

/** Collapses adjustments into the supplierId -> cost-bias map sourcing expects. */
export function toCostBiasMap(
  adjustments: MemoryAdjustment[],
  maxTotal = 0.1,
): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const item of adjustments) {
    if (item.kind !== 'cost_penalty') continue;
    totals[item.supplierId] = (totals[item.supplierId] ?? 0) + item.adjustment;
  }
  for (const supplierId of Object.keys(totals)) {
    totals[supplierId] = Math.min(maxTotal, Math.round(totals[supplierId] * 1000) / 1000);
  }
  return totals;
}

export function isAdjustmentActive(
  adjustment: MemoryAdjustment,
  now = new Date(),
): boolean {
  return new Date(adjustment.expiresAt).getTime() > now.getTime();
}
