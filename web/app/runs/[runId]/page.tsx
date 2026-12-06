'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { OrderStatusBadge, PriorityBadge } from '@/components/Badges';
import {
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  Stat,
} from '@/components/ui';
import { date, dateTime, duration, etb, number } from '@/lib/format';
import { parsePlanOptions } from '@/lib/plans';
import type { PurchaseOrder, RunDetail } from '@/lib/types';
import { useApi } from '@/lib/use-api';

export default function RunDetailPage() {
  const params = useParams<{ runId: string }>();
  const runId = decodeURIComponent(params.runId);
  const detail = useApi<RunDetail>(`/api/agent/runs/${encodeURIComponent(runId)}`);

  if (detail.loading && !detail.data) {
    return (
      <>
        <Skeleton className="mb-5 h-8 w-72" />
        <div className="grid gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="mt-3 h-72" />
      </>
    );
  }

  if (detail.error) {
    return (
      <>
        <PageHeader title="Run detail" eyebrow="Agent observability" />
        <ErrorState message={detail.error} onRetry={detail.reload} />
      </>
    );
  }

  if (!detail.data) return null;

  const { run, purchaseOrders } = detail.data;

  return (
    <>
      <Link
        href="/runs"
        className="mb-4 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-700"
      >
        <Icon name="chevron" className="h-3 w-3 rotate-180" />
        All runs
      </Link>

      <PageHeader
        eyebrow={`${run.trigger} scan`}
        title={run.runId}
        description={`Started ${dateTime(run.startedAt)} and finished in ${duration(
          run.startedAt,
          run.finishedAt,
        )}.`}
        actions={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-[11px] font-semibold ${
              run.status === 'completed'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : run.status === 'failed'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-sky-200 bg-sky-50 text-sky-700'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {run.status}
          </span>
        }
      />

      {run.error && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-[12px] leading-relaxed text-amber-800">
          <div className="flex items-start gap-2">
            <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Run note</p>
              <p className="mt-1">{run.error}</p>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="SKUs scanned" value={run.skusScanned} hint="Whole catalogue" />
        <Stat label="At risk" value={run.skusAtRisk} tone="warn" hint="Flagged by the engine" />
        <Stat
          label="Drafts created"
          value={run.posDrafted}
          tone="good"
          hint="Status pending approval"
        />
        <Stat
          label="Tokens"
          value={number(run.inputTokens + run.outputTokens)}
          hint={`${number(run.inputTokens)} in / ${number(run.outputTokens)} out`}
        />
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <SectionHeader
            title={`Purchase orders (${purchaseOrders.length})`}
            subtitle="Code and AI quantity side by side, per draft"
          />
          {purchaseOrders.length === 0 ? (
            <EmptyState
              icon="orders"
              title="No new drafts in this run"
              description={
                run.skusAtRisk > 0
                  ? 'Every at-risk SKU is already covered by an open draft, so nothing was duplicated. Resolve those drafts on the Review queue, or the guardrails blocked the proposed order.'
                  : 'No SKU was at risk, so there was nothing to order.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-2.5 font-semibold">Order</th>
                    <th className="px-3 py-2.5 font-semibold">SKU</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Value</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Code / AI</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Expected</th>
                  </tr>
                </thead>
                <tbody>
                  {purchaseOrders.map((po) => (
                    <tr
                      key={po.poId}
                      className="border-b border-line/70 last:border-0 hover:bg-slate-50/60"
                    >
                      <td className="px-5 py-3">
                        <Link
                          href="/orders"
                          className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-700 hover:text-emerald-700"
                        >
                          {po.poId}
                          <Icon name="chevron" className="h-3 w-3 text-slate-300" />
                        </Link>
                        <div className="mt-0.5">
                          <PriorityBadge priority={po.priority} />
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <p className="text-[12px] font-medium">{po.skuName}</p>
                        <p className="font-mono text-[10px] text-slate-400">{po.sku}</p>
                      </td>
                      <td className="num px-3 py-3 text-right text-[12px]">
                        {number(po.quantity)}
                      </td>
                      <td className="num px-3 py-3 text-right text-[12px]">{etb(po.totalEtb)}</td>
                      <td className="px-3 py-3 text-right">
                        <PlanCell po={po} />
                      </td>
                      <td className="px-3 py-3">
                        <OrderStatusBadge status={po.status} />
                      </td>
                      <td className="px-5 py-3 text-right text-[11px] text-slate-500">
                        {date(po.expectedDelivery)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="h-fit">
          <SectionHeader title="Run metadata" subtitle="Recorded in the runs tab" />
          <dl className="divide-y divide-line">
            {[
              ['Run id', <span key="id" className="font-mono text-[11px]">{run.runId}</span>],
              ['Trigger', <span key="t" className="capitalize">{run.trigger}</span>],
              ['Model', <span key="m" className="font-mono text-[11px]">{run.model}</span>],
              ['Started', dateTime(run.startedAt)],
              ['Finished', dateTime(run.finishedAt)],
              ['Duration', duration(run.startedAt, run.finishedAt)],
              ['Input tokens', number(run.inputTokens)],
              ['Output tokens', number(run.outputTokens)],
            ].map(([label, value]) => (
              <div key={String(label)} className="flex items-center justify-between px-5 py-3">
                <dt className="text-[11px] text-slate-500">{label}</dt>
                <dd className="num text-[11px] text-slate-700">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="border-t border-line p-5">
            <Link
              href="/review"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0b1220] px-3 py-2 text-[12px] font-semibold text-white hover:bg-slate-800"
            >
              Open review queue
              <Icon name="arrow" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      </div>
    </>
  );
}

/**
 * Compact comparison for the run table: the code quantity, the AI quantity and
 * the gap. The chosen side is emphasised so the scan reads at a glance.
 */
function PlanCell({ po }: { po: PurchaseOrder }) {
  const options = parsePlanOptions(po.planOptions);
  const code = options.find((option) => option.path === 'code');
  const ai = options.find((option) => option.path === 'ai');

  if (!code) {
    return <span className="text-[11px] text-slate-300">-</span>;
  }

  if (!ai) {
    return (
      <span className="text-[11px] text-slate-500">
        {number(code.quantity)}
        <span className="ml-1 text-[9px] uppercase tracking-wider text-slate-400">
          same
        </span>
      </span>
    );
  }

  const gap = ai.quantity - code.quantity;

  return (
    <span className="inline-flex items-baseline gap-1 text-[11px]">
      <span
        className={
          po.chosenPath === 'code'
            ? 'font-semibold text-emerald-700'
            : 'text-slate-500'
        }
      >
        {number(code.quantity)}
      </span>
      <span className="text-slate-300">/</span>
      <span
        className={
          po.chosenPath === 'ai' || po.chosenPath === 'ai-retry'
            ? 'font-semibold text-emerald-700'
            : 'text-slate-500'
        }
      >
        {number(ai.quantity)}
      </span>
      {gap !== 0 && (
        <span className="ml-1 text-[9px] text-amber-600">
          {gap > 0 ? '+' : '-'}
          {number(Math.abs(gap))}
        </span>
      )}
    </span>
  );
}
