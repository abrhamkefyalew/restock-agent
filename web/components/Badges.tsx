import type { ReactNode } from 'react';
import type { InventoryItem, PurchaseOrder } from '@/lib/types';
import { titleCase } from '@/lib/format';

const base =
  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none';

const riskStyles: Record<InventoryItem['status'], string> = {
  critical: 'border-rose-200 bg-rose-50 text-rose-700',
  at_risk: 'border-amber-200 bg-amber-50 text-amber-700',
  healthy: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

const dotStyles: Record<InventoryItem['status'], string> = {
  critical: 'bg-rose-500',
  at_risk: 'bg-amber-500',
  healthy: 'bg-emerald-500',
};

export function RiskBadge({ status }: { status: InventoryItem['status'] }) {
  return (
    <span className={`${base} ${riskStyles[status]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotStyles[status]}`} />
      {status === 'at_risk' ? 'At risk' : titleCase(status)}
    </span>
  );
}

const orderStyles: Record<PurchaseOrder['status'], string> = {
  pending_approval: 'border-amber-200 bg-amber-50 text-amber-800',
  approved: 'border-sky-200 bg-sky-50 text-sky-700',
  rejected: 'border-slate-200 bg-slate-100 text-slate-600',
  sent: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  confirmed: 'border-teal-200 bg-teal-50 text-teal-700',
  partially_confirmed: 'border-amber-200 bg-amber-50 text-amber-800',
  delivered: 'border-teal-200 bg-teal-50 text-teal-700',
  failed: 'border-rose-200 bg-rose-50 text-rose-700',
};

const orderLabels: Record<PurchaseOrder['status'], string> = {
  pending_approval: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  sent: 'Sent to supplier',
  confirmed: 'Confirmed',
  partially_confirmed: 'Partially confirmed',
  delivered: 'Delivered',
  failed: 'Failed',
};

export function OrderStatusBadge({ status }: { status: PurchaseOrder['status'] }) {
  return <span className={`${base} ${orderStyles[status]}`}>{orderLabels[status]}</span>;
}

const priorityStyles: Record<PurchaseOrder['priority'], string> = {
  urgent: 'border-rose-200 bg-rose-50 text-rose-700',
  high: 'border-amber-200 bg-amber-50 text-amber-700',
  normal: 'border-slate-200 bg-slate-50 text-slate-600',
};

export function PriorityBadge({ priority }: { priority: PurchaseOrder['priority'] }) {
  return <span className={`${base} ${priorityStyles[priority]}`}>{titleCase(priority)}</span>;
}

export function Pill({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info';
}) {
  const tones = {
    neutral: 'border-slate-200 bg-white text-slate-600',
    good: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    warn: 'border-amber-200 bg-amber-50 text-amber-700',
    bad: 'border-rose-200 bg-rose-50 text-rose-700',
    info: 'border-sky-200 bg-sky-50 text-sky-700',
  };
  return <span className={`${base} ${tones[tone]}`}>{children}</span>;
}
