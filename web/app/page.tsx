'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/Icon';
import { RiskBadge } from '@/components/Badges';
import { RunAgentButton } from '@/components/RunAgentButton';
import {
  Card,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  Stat,
} from '@/components/ui';
import { cover, dateTime, duration, etb, number, pct } from '@/lib/format';
import type {
  InventoryResponse,
  PurchaseOrder,
  Run,
} from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { parsePlanOptions } from '@/lib/plans';

export default function DashboardPage() {
  const inventory = useApi<InventoryResponse>('/api/inventory?risk=all');
  const pending = useApi<PurchaseOrder[]>(
    '/api/purchase-orders?status=pending_approval&limit=100',
  );
  const runs = useApi<Run[]>('/api/agent/runs?limit=1');
  // The server runs in UTC and the browser runs in local time, so formatting
  // "today" during hydration can produce two different dates. Render it only
  // after mount to keep the first client render identical to the server one.
  const [today, setToday] = useState('');
  useEffect(() => {
    setToday(
      new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
      }).format(new Date()),
    );
  }, []);

  const items = inventory.data?.items ?? [];
  const summary = inventory.data?.summary;
  const pendingOrders = pending.data ?? [];
  const pendingValue = pendingOrders.reduce((sum, po) => sum + po.totalEtb, 0);
  const latestRun = runs.data?.[0];

  const planSplit = useMemo(() => {
    let differing = 0;
    let undecided = 0;
    for (const po of pendingOrders) {
      const options = parsePlanOptions(po.planOptions);
      const code = options.find((option) => option.path === 'code');
      const ai = options.find((option) => option.path === 'ai');
      if (code && ai && ai.quantity !== code.quantity) differing += 1;
      if (code && !po.chosenPath) undecided += 1;
    }
    return { differing, undecided };
  }, [pendingOrders]);

  const atRisk = useMemo(
    () =>
      [...items]
        .filter((item) => item.status !== 'healthy')
        .sort((a, b) => a.daysOfCover - b.daysOfCover),
    [items],
  );

  const supplierExposure = useMemo(() => {
    const map = new Map<string, { supplier: string; skus: number; value: number }>();
    for (const item of atRisk) {
      const current = map.get(item.supplierId) ?? {
        supplier: item.supplierName ?? item.supplierId,
        skus: 0,
        value: 0,
      };
      current.skus += 1;
      current.value += item.baselineQuantity * item.unitCostEtb;
      map.set(item.supplierId, current);
    }
    return [...map.values()].sort((a, b) => b.value - a.value).slice(0, 4);
  }, [atRisk]);

  const loading = inventory.loading && !inventory.data;

  return (
    <>
      <PageHeader
        eyebrow="Live inventory"
        title="Restock control"
        description={
          <>
            {summary ? number(summary.total) : '-'} SKUs monitored from Google
            Sheets. The agent scans, drafts, and waits for a human before anything
            leaves the building.
          </>
        }
        actions={
          <>
            <span className="hidden rounded-lg border border-line bg-white px-3 py-2 text-[11px] text-slate-500 sm:block">
              {today}
            </span>
            <RunAgentButton />
          </>
        }
      />

      {/* The inventory, queue and run counts are separate calls. One banner
          covers all three: without it, a failed call renders as "0 awaiting"
          and "No runs yet", which looks like data loss on screen. */}
      {(inventory.error || pending.error || runs.error) && (
        <ErrorState
          message={inventory.error ?? pending.error ?? runs.error ?? 'Could not load the dashboard'}
          onRetry={() => {
            inventory.reload();
            pending.reload();
            runs.reload();
          }}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[118px]" />
          ))
        ) : (
          <>
            <Stat
              label="Critical"
              value={summary?.critical ?? 0}
              hint="Cover below the supplier lead time"
              tone="bad"
              icon={<Icon name="alert" className="h-4 w-4" />}
            />
            <Stat
              label="At risk"
              value={summary?.atRisk ?? 0}
              hint="Inside lead time plus safety stock"
              tone="warn"
              icon={<Icon name="clock" className="h-4 w-4" />}
            />
            <Stat
              label="Awaiting approval"
              value={pending.data ? pendingOrders.length : '-'}
              hint={
                pending.error
                  ? 'Queue did not load'
                  : pending.data
                    ? `${etb(pendingValue)} in draft orders`
                    : 'Loading queue'
              }
              tone={pendingOrders.length ? 'info' : 'neutral'}
              icon={<Icon name="review" className="h-4 w-4" />}
            />
            <Stat
              label="Stock on hand"
              value={etb(summary?.stockValueEtb ?? 0)}
              hint={`${number(summary?.healthy ?? 0)} healthy SKUs`}
              icon={<Icon name="box" className="h-4 w-4" />}
            />
          </>
        )}
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[1.65fr_1fr]">
        <Card>
          <SectionHeader
            title="Priority queue"
            subtitle="Most urgent first, by days of cover"
            action={
              <Link
                href="/review"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
              >
                Review drafts
                <Icon name="chevron" className="h-3 w-3" />
              </Link>
            }
          />
          {loading ? (
            <div className="space-y-2 p-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-11" />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left">
                <thead>
                  <tr className="border-b border-line text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="px-5 py-2.5 font-semibold">SKU</th>
                    <th className="px-3 py-2.5 font-semibold">Cover</th>
                    <th className="px-3 py-2.5 font-semibold">Lead time</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-5 py-2.5 text-right font-semibold">Baseline</th>
                  </tr>
                </thead>
                <tbody>
                  {atRisk.slice(0, 8).map((item) => {
                    const width = Math.min(
                      100,
                      (item.daysOfCover / Math.max(item.leadTimeDays + 7, 1)) * 100,
                    );
                    return (
                      <tr
                        key={item.sku}
                        className="border-b border-line/70 last:border-0 hover:bg-slate-50/60"
                      >
                        <td className="px-5 py-3">
                          <p className="text-[13px] font-medium text-ink">{item.name}</p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                            {item.sku} - {item.supplierName}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${
                                  item.status === 'critical'
                                    ? 'bg-rose-500'
                                    : 'bg-amber-400'
                                }`}
                                style={{ width: `${Math.max(width, 4)}%` }}
                              />
                            </div>
                            <span className="num text-[12px] font-semibold text-ink">
                              {cover(item.daysOfCover)}d
                            </span>
                          </div>
                        </td>
                        <td className="num px-3 py-3 text-[12px] text-slate-600">
                          {item.leadTimeDays}d
                        </td>
                        <td className="px-3 py-3">
                          <RiskBadge status={item.status} />
                        </td>
                        <td className="num px-5 py-3 text-right text-[12px] font-medium text-slate-700">
                          {number(item.baselineQuantity)}
                        </td>
                      </tr>
                    );
                  })}
                  {atRisk.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-[12px] text-slate-500">
                        Every SKU has enough cover. Nothing to restock today.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-line px-5 py-3 text-[11px] text-slate-500">
            <span>
              {atRisk.length} of {summary?.total ?? 0} SKUs need attention
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> critical
              <span className="ml-2 h-1.5 w-1.5 rounded-full bg-amber-400" /> at risk
            </span>
          </div>
        </Card>

        <div className="space-y-3">
          <Card>
            <SectionHeader
              title="Latest run"
              subtitle="Agent execution log"
              action={
                <Link
                  href="/runs"
                  className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  All runs
                </Link>
              }
            />
            {latestRun ? (
              <div className="p-5">
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${
                      latestRun.status === 'completed'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : latestRun.status === 'failed'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : 'border-sky-200 bg-sky-50 text-sky-700'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {latestRun.status}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {duration(latestRun.startedAt, latestRun.finishedAt)}
                  </span>
                </div>
                <p className="mt-3 font-mono text-[11px] text-slate-500">
                  {latestRun.runId}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {dateTime(latestRun.startedAt)} - {latestRun.trigger}
                </p>

                <dl className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center">
                  <div>
                    <dt className="text-[9px] uppercase tracking-wider text-slate-400">
                      Scanned
                    </dt>
                    <dd className="num mt-1 text-[16px] font-semibold">
                      {latestRun.skusScanned}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[9px] uppercase tracking-wider text-slate-400">
                      At risk
                    </dt>
                    <dd className="num mt-1 text-[16px] font-semibold text-amber-600">
                      {latestRun.skusAtRisk}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[9px] uppercase tracking-wider text-slate-400">
                      Drafted
                    </dt>
                    <dd className="num mt-1 text-[16px] font-semibold text-emerald-600">
                      {latestRun.posDrafted}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 space-y-2 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Model</span>
                    <span className="font-mono text-slate-700">{latestRun.model}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Tokens</span>
                    <span className="num text-slate-700">
                      {number(latestRun.inputTokens)} in / {number(latestRun.outputTokens)} out
                    </span>
                  </div>
                </div>

                {latestRun.error && (
                  <p className="mt-3 rounded-lg bg-amber-50 p-2.5 text-[10px] leading-relaxed text-amber-800">
                    {latestRun.error}
                  </p>
                )}

                <Link
                  href={`/runs/${encodeURIComponent(latestRun.runId)}`}
                  className="mt-4 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700"
                >
                  Open run detail
                  <Icon name="arrow" className="h-3 w-3" />
                </Link>
              </div>
            ) : (
              <div className="px-5 py-10 text-center text-[12px] text-slate-500">
                {runs.data
                  ? 'No runs yet. Run the agent to start.'
                  : runs.error
                    ? 'Run history did not load.'
                    : 'Loading run history...'}
              </div>
            )}
          </Card>

          <Card>
            <SectionHeader title="Decision path" subtitle="Guardrails by design" />
            <ol className="space-y-3 p-5">
              {[
                ['Deterministic scan', 'days of cover vs lead time'],
                ['Two plans', 'code engine and Gemini, same guardrails'],
                ['Human picks', 'compare both, choose per order'],
                ['Human approval', 'nothing sends automatically'],
              ].map(([title, subtitle], index) => (
                <li key={title} className="flex gap-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line bg-slate-50 text-[10px] font-semibold text-slate-500">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-[12px] font-medium text-ink">{title}</p>
                    <p className="text-[11px] text-slate-500">{subtitle}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-slate-500">
              {pending.data ? (
                <>
                  <span className="font-semibold text-slate-700">
                    {planSplit.differing}
                  </span>{' '}
                  of {pendingOrders.length} draft(s) have a different AI plan
                  {planSplit.undecided > 0
                    ? `, ${planSplit.undecided} still need a choice`
                    : pendingOrders.length > 0
                      ? ', all chosen'
                      : ''}
                  .{' '}
                  <Link
                    href="/review"
                    className="font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    Compare
                  </Link>
                </>
              ) : (
                'Loading the draft comparison'
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <SectionHeader
            title="Risk distribution"
            subtitle="Across the whole catalogue"
            action={
              <span className="text-[11px] text-slate-400">
                {pct(summary?.critical ?? 0, summary?.total ?? 1)}% critical
              </span>
            }
          />
          <div className="p-5">
            <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
              <div
                className="bg-rose-500"
                style={{ width: `${pct(summary?.critical ?? 0, summary?.total ?? 1)}%` }}
              />
              <div
                className="bg-amber-400"
                style={{ width: `${pct(summary?.atRisk ?? 0, summary?.total ?? 1)}%` }}
              />
              <div
                className="bg-emerald-400"
                style={{ width: `${pct(summary?.healthy ?? 0, summary?.total ?? 1)}%` }}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                Critical {summary?.critical ?? 0}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400" />
                At risk {summary?.atRisk ?? 0}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Healthy {summary?.healthy ?? 0}
              </span>
            </div>
          </div>
        </Card>

        <Card>
          <SectionHeader title="Exposure by supplier" subtitle="At-risk baseline spend" />
          <div className="space-y-3 p-5">
            {supplierExposure.length === 0 && (
              <p className="text-[12px] text-slate-500">No exposure.</p>
            )}
            {supplierExposure.map((supplier) => (
              <div key={supplier.supplier}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="max-w-[62%] truncate font-medium text-slate-700">
                    {supplier.supplier}
                  </span>
                  <span className="num text-slate-500">{etb(supplier.value)}</span>
                </div>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-slate-400"
                    style={{
                      width: `${Math.min(
                        100,
                        (supplier.value / Math.max(supplierExposure[0].value, 1)) * 100,
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
