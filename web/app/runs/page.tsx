'use client';

import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { RunAgentButton } from '@/components/RunAgentButton';
import {
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Stat,
} from '@/components/ui';
import { dateTime, duration, number } from '@/lib/format';
import type { Run } from '@/lib/types';
import { useApi } from '@/lib/use-api';

export default function RunsPage() {
  const runs = useApi<Run[]>('/api/agent/runs?limit=50');
  const all = runs.data ?? [];
  const last = all[0];
  const totalDrafts = all.reduce((sum, run) => sum + run.posDrafted, 0);

  return (
    <>
      <PageHeader
        eyebrow="Agent observability"
        title="Agent runs"
        description="Each scan is recorded with its trigger, model, token use and the purchase orders it produced."
        actions={<RunAgentButton label="Run a scan" />}
      />

      {runs.error && <ErrorState message={runs.error} onRetry={runs.reload} />}

      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <Stat label="Scans recorded" value={all.length} hint="Manual and scheduled" />
        <Stat
          label="Drafts produced"
          value={totalDrafts}
          hint="Across all recorded runs"
          tone="good"
        />
        <Stat
          label="Last model"
          value={
            <span className="font-mono text-[15px]">{last?.model ?? 'none'}</span>
          }
          hint={last ? dateTime(last.startedAt) : 'No runs yet'}
          tone="info"
        />
      </div>

      <Card>
        {runs.loading && !runs.data ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : all.length === 0 ? (
          <EmptyState
            icon="runs"
            title="No scans yet"
            description="Run the agent to create the first run record. Scheduled scans will appear here too."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="px-5 py-2.5 font-semibold">Run</th>
                  <th className="px-3 py-2.5 font-semibold">Model</th>
                  <th className="px-3 py-2.5 font-semibold">Trigger</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Scanned</th>
                  <th className="px-3 py-2.5 text-right font-semibold">At risk</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Drafted</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Tokens</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Duration</th>
                  <th className="px-5 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {all.map((run) => (
                  <tr
                    key={run.runId}
                    className="border-b border-line/70 last:border-0 hover:bg-slate-50/60"
                  >
                    <td className="px-5 py-3">
                      <Link
                        href={`/runs/${encodeURIComponent(run.runId)}`}
                        className="group inline-flex items-center gap-1.5"
                      >
                        <span>
                          <span className="block font-mono text-[11px] font-medium text-slate-700 group-hover:text-emerald-700">
                            {run.runId}
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {dateTime(run.startedAt)}
                          </span>
                        </span>
                        <Icon
                          name="chevron"
                          className="h-3 w-3 text-slate-300 group-hover:text-emerald-600"
                        />
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {run.model}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-[11px] capitalize text-slate-600">
                      {run.trigger}
                    </td>
                    <td className="num px-3 py-3 text-right text-[12px]">{run.skusScanned}</td>
                    <td className="num px-3 py-3 text-right text-[12px] text-amber-600">
                      {run.skusAtRisk}
                    </td>
                    <td className="num px-3 py-3 text-right text-[12px] font-medium text-emerald-700">
                      {run.posDrafted}
                    </td>
                    <td className="num px-3 py-3 text-right text-[11px] text-slate-500">
                      {number(run.inputTokens + run.outputTokens)}
                    </td>
                    <td className="num px-3 py-3 text-right text-[11px] text-slate-500">
                      {duration(run.startedAt, run.finishedAt)}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                          run.status === 'completed'
                            ? 'text-emerald-700'
                            : run.status === 'failed'
                              ? 'text-rose-600'
                              : 'text-sky-600'
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {run.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
