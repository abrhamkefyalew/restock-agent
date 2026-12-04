'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { date, dateTime, etb, number } from '@/lib/format';
import type {
  AnalyticsSummary,
  MemoryRow,
  SourcingException,
  SupplierBasket,
} from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { Icon } from '@/components/Icon';
import { OrderStatusBadge, Pill, PriorityBadge } from '@/components/Badges';
import { Modal } from '@/components/Modal';
import { RunAgentButton } from '@/components/RunAgentButton';
import { Toast } from '@/components/Toast';
import {
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  Spinner,
  Stat,
} from '@/components/ui';

export default function ProcurementPage() {
  const analytics = useApi<AnalyticsSummary>('/api/procurement/analytics');
  const baskets = useApi<SupplierBasket[]>('/api/procurement/supplier-baskets');
  const memory = useApi<MemoryRow[]>('/api/procurement/memory');
  const exceptions = useApi<SourcingException[]>('/api/procurement/exceptions');
  const [busy, setBusy] = useState<string | null>(null);
  const [detail, setDetail] = useState<SupplierBasket | null>(null);
  const [confirmBasket, setConfirmBasket] = useState<SupplierBasket | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'good' | 'bad' } | null>(
    null,
  );

  const summary = analytics.data;
  const overBudget = summary?.budgets.filter((b) => b.status === 'over') ?? [];

  async function approveBasket(basket: SupplierBasket) {
    setBusy(basket.supplierId);
    try {
      const result = await api.post<{
        approved: number;
        failed: Array<{ poId: string; reason: string }>;
      }>(
        `/api/procurement/supplier-baskets/${encodeURIComponent(basket.supplierId)}/approve`,
        {},
      );
      setToast({
        message:
          result.failed.length === 0
            ? `${result.approved} order(s) sent to ${basket.supplierName}.`
            : `${result.approved} sent, ${result.failed.length} failed: ${result.failed
                .map((failure) => `${failure.poId} (${failure.reason})`)
                .join('; ')}`,
        tone: result.failed.length === 0 ? 'good' : 'bad',
      });
      analytics.reload();
      baskets.reload();
      memory.reload();
      if (result.failed.length === 0) setDetail(null);
    } catch (cause) {
      setToast({
        message: cause instanceof Error ? cause.message : String(cause),
        tone: 'bad',
      });
    } finally {
      setBusy(null);
    }
  }

  async function resetMemory() {
    setResetting(true);
    try {
      const result = await api.post<{ cleared: number }>(
        '/api/procurement/memory/reset',
        {},
      );
      setToast({
        message: `Learning loop reset. ${result.cleared} stored row(s) cleared.`,
        tone: 'good',
      });
      setResetOpen(false);
      memory.reload();
      analytics.reload();
    } catch (cause) {
      setToast({
        message: cause instanceof Error ? cause.message : String(cause),
        tone: 'bad',
      });
    } finally {
      setResetting(false);
    }
  }

  const loading = analytics.loading && !analytics.data;

  return (
    <>
      <PageHeader
        eyebrow="Procurement control tower"
        title="How much, from whom, at what cost and risk"
        description="Spend, budget pressure, supplier performance and the learning loop in one place. Nothing is sent until a manager approves a basket."
        actions={<RunAgentButton label="Run a scan" />}
      />

      {analytics.error && (
        <ErrorState message={analytics.error} onRetry={analytics.reload} />
      )}

      {overBudget.length > 0 && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[12px] text-rose-800">
          <span className="font-semibold">Budget breach:</span>{' '}
          {overBudget
            .map((budget) => `${budget.category} at ${budget.utilisationPct}%`)
            .join(', ')}
          . New orders in those categories need an override reason.
        </div>
      )}

      {exceptions.data && exceptions.data.length > 0 && (
        <Card className="mb-4 border-rose-200">
          <SectionHeader
            title="Escalations"
            subtitle="At-risk lines no quote can deliver before the projected stockout. Expedite, accept a short stockout, or renegotiate a quote; the agent will not pretend an order solves it."
            action={<Pill tone="bad">{exceptions.data.length} blocked</Pill>}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-line bg-rose-50/60 text-[10px] uppercase tracking-wider text-rose-700">
                <tr>
                  <th className="px-5 py-2 font-semibold">SKU</th>
                  <th className="px-3 py-2 font-semibold">Risk</th>
                  <th className="px-3 py-2 font-semibold">Cover</th>
                  <th className="px-3 py-2 font-semibold">Stockout</th>
                  <th className="px-3 py-2 font-semibold">Fastest quote</th>
                  <th className="px-3 py-2 font-semibold">Late by</th>
                  <th className="px-5 py-2 font-semibold">Why blocked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {exceptions.data.map((row) => (
                  <tr key={row.sku}>
                    <td className="px-5 py-2.5">
                      <span className="font-medium text-ink">{row.name}</span>
                      <span className="ml-2 font-mono text-[10px] text-slate-400">
                        {row.sku}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <Pill tone={row.risk === 'critical' ? 'bad' : 'warn'}>
                        {row.risk === 'at_risk' ? 'At risk' : 'Critical'}
                      </Pill>
                    </td>
                    <td className="px-3 py-2.5">{row.daysOfCover}d</td>
                    <td className="px-3 py-2.5">{row.projectedStockout ?? '-'}</td>
                    <td className="px-3 py-2.5">
                      {row.fastestSupplierName ?? 'No quote'}
                      {row.fastestLeadTimeDays !== null && (
                        <span className="ml-1 text-slate-400">
                          ({row.fastestLeadTimeDays}d)
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-rose-600">
                      {row.daysLate !== null ? `${row.daysLate}d` : '-'}
                    </td>
                    <td className="px-5 py-2.5 text-slate-500">{row.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((key) => (
            <Skeleton key={key} className="h-28" />
          ))}
        </div>
      ) : summary ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Stat
            label="Committed spend"
            value={etb(summary.spendEtb)}
            hint={`${summary.posSent} sent, ${summary.posConfirmed} confirmed`}
          />
          <Stat
            label="Saved vs single source"
            value={etb(summary.savingsEtb)}
            tone="good"
            hint="Bounded split savings recorded by the engine"
          />
          <Stat
            label="Forecast accuracy"
            value={
              summary.forecastAccuracySamples > 0
                ? `${summary.forecastAccuracyPct}%`
                : 'n/a'
            }
            tone={
              summary.forecastAccuracySamples === 0
                ? undefined
                : summary.forecastAccuracyPct >= 80
                  ? 'good'
                  : summary.forecastAccuracyPct >= 60
                    ? 'warn'
                    : 'bad'
            }
            hint={`${summary.forecastAccuracySamples} SKU(s), 7-day backtest`}
          />
          <Stat
            label="Awaiting approval"
            value={number(summary.pendingApprovals)}
            tone={summary.pendingApprovals > 0 ? 'warn' : 'good'}
            hint="Drafts never send themselves"
          />
          <Stat
            label="Short fills"
            value={number(summary.posShortFilled)}
            tone={summary.posShortFilled > 0 ? 'bad' : 'good'}
            hint={`${summary.posFailed} failed dispatch(es)`}
          />
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 xl:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <SectionHeader
            title="Category budgets"
            subtitle="Committed spend against the current period"
          />
          {analytics.loading && !summary ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-8" />
              <Skeleton className="h-8" />
            </div>
          ) : summary && summary.budgets.length > 0 ? (
            <div className="space-y-4 p-5">
              {summary.budgets.map((budget) => {
                const tone =
                  budget.status === 'over'
                    ? 'bg-rose-500'
                    : budget.status === 'alert'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                const budgetEtb = budget.budgetEtb ?? 0;
                const committedPct =
                  budgetEtb > 0
                    ? Math.min(
                        100,
                        ((budget.committedEtb ?? 0) / budgetEtb) * 100,
                      )
                    : 0;
                const pendingPct =
                  budgetEtb > 0
                    ? Math.min(
                        100 - committedPct,
                        ((budget.pendingEtb ?? 0) / budgetEtb) * 100,
                      )
                    : 0;
                return (
                  <div key={budget.category}>
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-[12px] font-semibold text-ink">
                        {budget.category}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {etb(budget.committedEtb)} committed
                        {(budget.pendingEtb ?? 0) > 0 && (
                          <span className="text-slate-400">
                            {' '}+ {etb(budget.pendingEtb)} pending
                          </span>
                        )}{' '}
                        of {etb(budget.budgetEtb)} -{' '}
                        <span
                          className={
                            budget.status === 'over'
                              ? 'font-semibold text-rose-600'
                              : budget.status === 'alert'
                                ? 'font-semibold text-amber-600'
                                : 'font-semibold text-emerald-600'
                          }
                        >
                          {budget.utilisationPct}%
                        </span>
                      </p>
                    </div>
                    <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full ${tone}`}
                        style={{ width: `${committedPct}%` }}
                      />
                      <div
                        className="h-full bg-slate-300"
                        style={{ width: `${pendingPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <p className="text-[11px] leading-relaxed text-slate-500">
                Critical lines are protected first. Lines below the safe-stock floor are
                deferred and reported, never silently dropped.
              </p>
            </div>
          ) : (
            <EmptyState
              title="No budgets configured"
              description="Add rows to the budgets tab to enforce a category cap."
              icon="box"
            />
          )}
        </Card>

        <Card>
          <SectionHeader
            title="Supplier baskets"
            subtitle="Approve every pending line for one supplier at once"
          />
          {baskets.error && <ErrorState message={baskets.error} onRetry={baskets.reload} />}
          {baskets.loading && !baskets.data ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : baskets.data && baskets.data.length > 0 ? (
            <div className="divide-y divide-line">
              {baskets.data.map((basket) => (
                <div key={basket.supplierId} className="px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[13px] font-semibold text-ink">
                        {basket.supplierName}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                        {basket.supplierId} - {basket.orders.length} line(s)
                      </p>
                    </div>
                    <p className="text-[15px] font-semibold text-ink">
                      {etb(basket.totalEtb)}
                    </p>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <p className="truncate text-[11px] text-slate-500">
                      {basket.orders.map((order) => order.skuName).join(', ')}
                    </p>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetail(basket)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmBasket(basket)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-[#062219] hover:bg-emerald-400 disabled:opacity-60"
                      >
                        {busy === basket.supplierId ? (
                          <Spinner className="h-3 w-3" />
                        ) : (
                          <Icon name="check" className="h-3 w-3" />
                        )}
                        Approve basket
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="check"
              title="No pending baskets"
              description="Run a scan to draft orders, or open the review queue for line-by-line approval."
            />
          )}
          <div className="border-t border-line px-5 py-3 text-right">
            <Link href="/review" className="text-[11px] font-semibold text-emerald-700">
              Review line by line
            </Link>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-3 xl:grid-cols-[1.25fr_0.75fr]">
        <Card>
          <SectionHeader
            title="Supplier scorecards"
            subtitle="On-time delivery, fill rate and spend from the order log"
          />
          {summary && summary.bySupplier.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-line bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-2 font-semibold">Supplier</th>
                    <th className="px-3 py-2 font-semibold">Orders</th>
                    <th className="px-3 py-2 font-semibold">On time</th>
                    <th className="px-3 py-2 font-semibold">Fill rate</th>
                    <th className="px-3 py-2 font-semibold">Short fills</th>
                    <th className="px-5 py-2 text-right font-semibold">Spend</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {summary.bySupplier.map((supplier) => (
                    <tr key={supplier.supplierId}>
                      <td className="px-5 py-2.5">
                        <span className="font-medium text-ink">{supplier.supplierName}</span>
                        <span className="ml-2 font-mono text-[10px] text-slate-400">
                          {supplier.supplierId}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">{supplier.orders}</td>
                      <td className="px-3 py-2.5">
                        <Pill tone={supplier.onTimeRate >= 90 ? 'good' : supplier.onTimeRate >= 75 ? 'warn' : 'bad'}>
                          {supplier.onTimeRate}%
                        </Pill>
                      </td>
                      <td className="px-3 py-2.5">{supplier.fillRate}%</td>
                      <td className="px-3 py-2.5">{supplier.shortFills ?? 0}</td>
                      <td className="px-5 py-2.5 text-right">{etb(supplier.spendEtb)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon="runs"
              title="No supplier history yet"
              description="Scorecards build from sent and delivered purchase orders."
            />
          )}
        </Card>

        <Card>
          <SectionHeader
            title="Learning loop"
            subtitle="Bounded, decaying objections from past rejections"
            action={
              <button
                type="button"
                onClick={() => setResetOpen(true)}
                className="rounded-full border border-line bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Reset
              </button>
            }
          />
          {memory.error && <ErrorState message={memory.error} onRetry={memory.reload} />}
          {memory.loading && !memory.data ? (
            <div className="space-y-3 p-5">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : memory.data && memory.data.length > 0 ? (
            <div className="divide-y divide-line">
              {memory.data.map((entry) => (
                <div key={entry.memoryId} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] font-semibold text-ink">{entry.scope}</p>
                    <Pill tone="info">{Math.round(entry.value * 100)}% bias</Pill>
                  </div>
                  <p className="mt-0.5 font-mono text-[10px] text-slate-500">{entry.key}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {entry.source} - updated {dateTime(entry.updatedAt)}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="box"
              title="No active adjustments"
              description="Two rejections with the same reason in the last 30 days would create a capped, expiring bias."
            />
          )}
        </Card>
      </div>

      {detail && (
        <Modal
          title={detail.supplierName}
          subtitle={`${detail.supplierId} - ${detail.orders.length} line(s) - ${etb(
            detail.totalEtb,
          )}`}
          width="max-w-4xl"
          onClose={() => setDetail(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const basket = detail;
                  setDetail(null);
                  setConfirmBasket(basket);
                }}
                disabled={busy !== null}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400 disabled:opacity-60"
              >
                {busy === detail.supplierId ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <Icon name="check" className="h-3.5 w-3.5" />
                )}
                Approve basket
              </button>
            </>
          }
        >
          <div className="p-5">
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[720px] text-left text-[11px]">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Order</th>
                    <th className="px-3 py-2 font-semibold">SKU</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Unit</th>
                    <th className="px-3 py-2 text-right font-semibold">Line total</th>
                    <th className="px-3 py-2 font-semibold">Expected</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {detail.orders.map((order) => (
                    <tr key={order.poId}>
                      <td className="px-3 py-2.5">
                        <span className="font-mono text-[10px] text-slate-600">
                          {order.poId}
                        </span>
                        <div className="mt-1">
                          <PriorityBadge priority={order.priority} />
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-ink">{order.skuName}</p>
                        <p className="font-mono text-[9px] text-slate-400">{order.sku}</p>
                      </td>
                      <td className="num px-3 py-2.5 text-right">{number(order.quantity)}</td>
                      <td className="num px-3 py-2.5 text-right">{etb(order.unitCostEtb)}</td>
                      <td className="num px-3 py-2.5 text-right font-medium">
                        {etb(order.totalEtb)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {date(order.expectedDelivery)}
                      </td>
                      <td className="px-3 py-2.5">
                        <OrderStatusBadge status={order.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-[11px]">
              <span className="text-slate-500">
                {detail.orders.length} line(s) for {detail.supplierName}
              </span>
              <span className="num font-semibold text-ink">{etb(detail.totalEtb)}</span>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              Approval uses the same idempotent path as a single order, so each line
              sends its own email and a retry cannot duplicate it. Nothing is sent until
              you confirm.
            </p>
          </div>
        </Modal>
      )}

      {confirmBasket && (
        <Modal
          title="Send this supplier basket?"
          subtitle={`${confirmBasket.supplierName} - ${confirmBasket.orders.length} line(s) - ${etb(
            confirmBasket.totalEtb,
          )}`}
          width="max-w-lg"
          onClose={() => setConfirmBasket(null)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setConfirmBasket(null)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const basket = confirmBasket;
                  setConfirmBasket(null);
                  void approveBasket(basket);
                }}
                disabled={busy !== null}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400 disabled:opacity-60"
              >
                {busy ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <Icon name="check" className="h-3.5 w-3.5" />
                )}
                Send {confirmBasket.orders.length} order(s)
              </button>
            </>
          }
        >
          <div className="p-5 text-[12px] leading-relaxed text-slate-600">
            Approving sends one supplier email per line and requests a delivery
            follow-up for each. It cannot be undone from the app, so check the
            supplier and the total first.
          </div>
        </Modal>
      )}

      {resetOpen && (
        <Modal
          title="Reset the learning loop"
          subtitle="Clear every stored supplier bias"
          width="max-w-lg"
          onClose={() => setResetOpen(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={resetMemory}
                disabled={resetting}
                className="rounded-lg bg-rose-600 px-4 py-2 text-[12px] font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
              >
                {resetting ? 'Resetting...' : 'Reset learning'}
              </button>
            </>
          }
        >
          <div className="space-y-3 p-5 text-[12px] leading-relaxed text-slate-600">
            <p>
              This clears the <span className="font-mono">agent_memory</span> tab. It
              removes the capped cost, lead-time, reliability and MOQ biases learned from
              past rejections.
            </p>
            <p>
              Orders, quotes, budgets and the activity log are not changed, and nothing is
              sent.
            </p>
          </div>
        </Modal>
      )}

      {toast && (
        <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />
      )}
    </>
  );
}
