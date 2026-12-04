'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { OrderStatusBadge, PriorityBadge } from '@/components/Badges';
import { Modal } from '@/components/Modal';
import {
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
} from '@/components/ui';
import { RunAgentButton } from '@/components/RunAgentButton';
import { date, dateTime, etb, number, titleCase } from '@/lib/format';
import type { PurchaseOrder } from '@/lib/types';
import { useApi } from '@/lib/use-api';

const FILTERS = [
  'all',
  'pending_approval',
  'sent',
  'confirmed',
  'partially_confirmed',
  'delivered',
  'rejected',
  'failed',
] as const;

export default function OrdersPage() {
  const orders = useApi<PurchaseOrder[]>('/api/purchase-orders?limit=200');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<PurchaseOrder | null>(null);

  const all = useMemo(() => orders.data ?? [], [orders.data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((po) => {
      if (filter !== 'all' && po.status !== filter) return false;
      if (!q) return true;
      return (
        po.sku.toLowerCase().includes(q) ||
        po.skuName.toLowerCase().includes(q) ||
        po.supplierName.toLowerCase().includes(q) ||
        po.poId.toLowerCase().includes(q)
      );
    });
  }, [all, filter, query]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of all) map.set(po.status, (map.get(po.status) ?? 0) + 1);
    return map;
  }, [all]);

  const sentValue = all
    .filter((po) => Boolean(po.sentAt))
    .reduce((sum, po) => sum + po.totalEtb, 0);

  return (
    <>
      <PageHeader
        eyebrow="Procurement"
        title="Purchase orders"
        description="Every draft the agent produced, with its final status. Pending rows still need a human decision."
        actions={
          <>
            <Link
              href="/review"
              className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-3.5 py-2.5 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              <Icon name="review" className="h-3.5 w-3.5" />
              Review queue
            </Link>
            <RunAgentButton label="New scan" />
          </>
        }
      />

      {orders.error && <ErrorState message={orders.error} onRetry={orders.reload} />}

      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        <Card className="flex items-center gap-4 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600">
            <Icon name="mail" className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Dispatched value
            </p>
            <p className="num mt-1 text-[18px] font-semibold">{etb(sentValue)}</p>
          </div>
        </Card>
        <Card className="flex items-center gap-4 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-50 text-amber-600">
            <Icon name="clock" className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Pending decisions
            </p>
            <p className="num mt-1 text-[18px] font-semibold">
              {counts.get('pending_approval') ?? 0} orders
            </p>
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                  filter === value
                    ? 'bg-[#0b1220] text-white'
                    : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {value === 'all' ? 'All' : titleCase(value)}
                <span className={`ml-1.5 ${filter === value ? 'opacity-60' : 'text-slate-400'}`}>
                  {value === 'all' ? all.length : counts.get(value) ?? 0}
                </span>
              </button>
            ))}
          </div>
          <label className="relative block lg:w-64">
            <Icon
              name="search"
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search SKU, supplier, PO..."
              className="w-full rounded-lg border border-line py-2 pl-8 pr-3 text-[12px] outline-none focus:border-emerald-400"
            />
          </label>
        </div>

        {orders.loading && !orders.data ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : orders.error && all.length === 0 ? null : filtered.length === 0 ? (
          <EmptyState
            icon="orders"
            title={all.length === 0 ? 'No purchase orders yet' : 'No matches'}
            description={
              all.length === 0
                ? 'Run the agent to scan the inventory and draft the first purchase orders.'
                : 'Try a different status filter or search term.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="px-5 py-2.5 font-semibold">Order</th>
                  <th className="px-3 py-2.5 font-semibold">SKU</th>
                  <th className="px-3 py-2.5 font-semibold">Supplier</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Ordered</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Confirmed</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Created</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((po) => (
                  <tr
                    key={po.poId}
                    onClick={() => setSelected(po)}
                    className="cursor-pointer border-b border-line/70 last:border-0 hover:bg-slate-50/60"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-medium text-slate-700">
                          {po.poId}
                        </span>
                        <PriorityBadge priority={po.priority} />
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <p className="text-[12px] font-medium">{po.skuName}</p>
                      <p className="font-mono text-[10px] text-slate-400">{po.sku}</p>
                    </td>
                    <td className="px-3 py-3 text-[11px] text-slate-600">{po.supplierName}</td>
                    <td className="num px-3 py-3 text-right text-[12px]">{number(po.quantity)}</td>
                    <td className="num px-3 py-3 text-right text-[12px]">
                      {po.confirmedQty === null || po.confirmedQty === undefined
                        ? '-'
                        : number(po.confirmedQty)}
                      {po.confirmedQty !== null &&
                        po.confirmedQty !== undefined &&
                        po.confirmedQty < po.quantity && (
                          <span className="ml-1 text-[10px] text-rose-500">
                            -{number(po.quantity - po.confirmedQty)}
                          </span>
                        )}
                    </td>
                    <td className="num px-3 py-3 text-right text-[12px] font-medium">
                      {etb(po.totalEtb)}
                    </td>
                    <td className="px-3 py-3">
                      <OrderStatusBadge status={po.status} />
                    </td>
                    <td className="px-5 py-3 text-right text-[11px] text-slate-500">
                      {dateTime(po.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-line px-5 py-3 text-[11px] text-slate-400">
          Showing {filtered.length} of {all.length} orders
        </div>
      </Card>

      {selected && (
        <Modal
          title={selected.skuName}
          subtitle={`${selected.poId} - ${selected.supplierName}`}
          onClose={() => setSelected(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
              {selected.status === 'pending_approval' && (
                <Link
                  href="/review"
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400"
                >
                  Review this order
                </Link>
              )}
            </>
          }
        >
          <div className="space-y-4 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <OrderStatusBadge status={selected.status} />
              <PriorityBadge priority={selected.priority} />
              <span className="font-mono text-[10px] text-slate-400">
                {selected.idempotencyKey}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-4">
              {[
                ['Quantity', number(selected.quantity)],
                ['Unit cost', etb(selected.unitCostEtb)],
                ['Total', etb(selected.totalEtb)],
                ['Expected', date(selected.expectedDelivery)],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-[9px] uppercase tracking-wider text-slate-400">{label}</p>
                  <p className="num mt-1 text-[13px] font-semibold">{value}</p>
                </div>
              ))}
            </div>

            {selected.confirmedQty !== null && selected.confirmedQty !== undefined && (
              <div
                className={`rounded-xl border px-4 py-3 text-[11px] ${
                  selected.confirmedQty < selected.quantity
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <span className="font-semibold">
                  Supplier confirmed {number(selected.confirmedQty)} of{' '}
                  {number(selected.quantity)} units.
                </span>{' '}
                {selected.confirmedQty < selected.quantity
                  ? `Short by ${number(
                      selected.quantity - selected.confirmedQty,
                    )}; the balance needs a re-plan.`
                  : 'Full quantity confirmed.'}
                {selected.providerMessageId && (
                  <span className="mt-1 block font-mono text-[10px] opacity-70">
                    supplier email {selected.providerMessageId}
                  </span>
                )}
              </div>
            )}

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Rationale
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-slate-700">
                {selected.rationale}
              </p>
            </div>

            <div className="rounded-xl border border-line">
              <div className="border-b border-line px-3.5 py-2.5 text-[11px] font-semibold">
                {selected.emailSubject}
              </div>
              <pre className="max-h-52 overflow-y-auto whitespace-pre-wrap px-3.5 py-3 font-sans text-[12px] leading-relaxed text-slate-700">
                {selected.emailBody}
              </pre>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-[11px]">
              <div>
                <dt className="text-slate-400">Run</dt>
                <dd className="mt-0.5 font-mono text-slate-700">{selected.runId}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Created</dt>
                <dd className="mt-0.5 text-slate-700">{dateTime(selected.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Approved</dt>
                <dd className="mt-0.5 text-slate-700">{dateTime(selected.approvedAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Sent</dt>
                <dd className="mt-0.5 text-slate-700">{dateTime(selected.sentAt)}</dd>
              </div>
            </dl>
          </div>
        </Modal>
      )}
    </>
  );
}
