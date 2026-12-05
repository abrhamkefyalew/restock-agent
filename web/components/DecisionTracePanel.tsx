'use client';

import { useEffect, useState } from 'react';
import type { DecisionTrace } from '@/lib/types';
import { etb, number } from '@/lib/format';
import { Pill } from './Badges';
import { Icon } from './Icon';
import { Card, SectionHeader } from './ui';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className="mt-1 text-[13px] font-medium text-ink">{value}</p>
    </div>
  );
}

/**
 * The audit trail behind a draft. Every number here comes from the same plan
 * the order was built from, so the explanation cannot drift from the decision.
 *
 * Both plans carry a trace. The code trace is the record of the order as
 * drafted. The AI trace is the model's proposal after the same guardrails, so
 * the two can be read side by side instead of one replacing the other.
 */
export function DecisionTracePanel({
  trace,
  aiTrace,
  initialPath = 'code',
}: {
  trace: DecisionTrace;
  aiTrace?: DecisionTrace | null;
  initialPath?: 'code' | 'ai';
}) {
  const [path, setPath] = useState<'code' | 'ai'>(
    aiTrace ? initialPath : 'code',
  );

  useEffect(() => {
    setPath(aiTrace ? initialPath : 'code');
  }, [aiTrace, initialPath]);

  const active = path === 'ai' && aiTrace ? aiTrace : trace;
  const forecast = active.forecast;
  const guardrails = active.guardrails as
    | {
        quantity?: number;
        totalEtb?: number;
        blocked?: boolean;
        notes?: string[];
      }
    | null
    | undefined;
  const candidates = [...(active.candidates ?? [])].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return (a.score ?? Number.POSITIVE_INFINITY) - (b.score ?? Number.POSITIVE_INFINITY);
  });

  return (
    <Card>
      <SectionHeader
        title={path === 'ai' ? 'AI plan trace' : 'Code plan trace'}
        subtitle={`${active.traceId} - generated ${active.createdAt.slice(0, 16).replace('T', ' ')}`}
        action={
          <div className="flex items-center gap-2">
            {aiTrace && (
              <div className="flex rounded-lg border border-line bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setPath('code')}
                  className={`rounded-md px-2.5 py-1 text-[10px] font-semibold ${
                    path === 'code'
                      ? 'bg-white text-ink shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  Code
                </button>
                <button
                  type="button"
                  onClick={() => setPath('ai')}
                  className={`rounded-md px-2.5 py-1 text-[10px] font-semibold ${
                    path === 'ai'
                      ? 'bg-emerald-500 text-[#062219] shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  AI
                </button>
              </div>
            )}
            <Pill tone={active.memory.applied ? 'info' : 'neutral'}>
              {active.memory.applied ? 'Learning applied' : 'No learning bias'}
            </Pill>
          </div>
        }
      />

      {path === 'ai' && aiTrace && (
        <p className="border-b border-line bg-emerald-50/50 px-5 py-2.5 text-[11px] leading-relaxed text-emerald-800">
          This is the trace behind the model's proposal, priced through the same
          guardrails. The code plan trace is unchanged and still stored.
        </p>
      )}

      {forecast && (
        <div className="grid gap-4 border-b border-line px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Forecast demand" value={`${number(forecast.dailyDemand)} units/day`} />
          <Metric
            label="Stockout risk"
            value={`${Math.round(forecast.stockoutRisk * 100)}% over ${forecast.leadTimeDays}d`}
          />
          <Metric label="Reorder point" value={`${number(forecast.reorderPoint)} units`} />
          <Metric label="Days of cover" value={`${forecast.daysOfCover}`} />
        </div>
      )}

      {guardrails && (
        <div className="border-b border-line px-5 py-4">
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <Icon name="shield" className="h-3 w-3 text-emerald-600" />
            Guardrails
          </p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-slate-700">
            {guardrails.blocked
              ? 'Blocked: no safe quantity could be produced.'
              : `${number(guardrails.quantity ?? 0)} units for ${etb(guardrails.totalEtb ?? 0)}.`}{' '}
            {(guardrails.notes ?? []).join('; ') || 'No adjustment was needed.'}
          </p>
        </div>
      )}

      {active.budget && (
        <div className="border-b border-line px-5 py-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Category budget - {active.budget.category}
          </p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-slate-700">
            Requested {etb(active.budget.requestedEtb)}, allocated{' '}
            {etb(active.budget.allocatedEtb)} ({active.budget.status}). {active.budget.reason}
          </p>
        </div>
      )}

      <div className="border-b border-line px-5 py-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Reasoning
        </p>
        <ol className="mt-2 space-y-2">
          {active.steps.map((step, index) => (
            <li key={step.id} className="flex gap-3">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-100 text-[10px] font-semibold text-slate-500">
                {index + 1}
              </span>
              <div>
                <p className="text-[12px] font-semibold text-ink">{step.title}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                  {step.detail}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {candidates.length > 0 && (
        <div>
          <div className="px-5 py-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Supplier comparison
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="border-y border-line bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-2 font-semibold">Supplier</th>
                  <th className="px-3 py-2 font-semibold">Landed / unit</th>
                  <th className="px-3 py-2 font-semibold">Lead</th>
                  <th className="px-3 py-2 font-semibold">Reliability</th>
                  <th className="px-3 py-2 font-semibold">Score</th>
                  <th className="px-5 py-2 font-semibold">Why</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {candidates.map((candidate) => (
                  <tr key={candidate.quote?.quoteId ?? candidate.supplierId} className={candidate.eligible ? '' : 'bg-slate-50/60'}>
                    <td className="px-5 py-2.5">
                      <span className="font-medium text-ink">{candidate.supplierName}</span>
                      <span className="ml-2 font-mono text-[10px] text-slate-400">
                        {candidate.supplierId}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">{etb(candidate.landedCostEtb)}</td>
                    <td className="px-3 py-2.5">{candidate.leadTimeDays}d</td>
                    <td className="px-3 py-2.5">{Math.round(candidate.reliability * 100)}%</td>
                    <td className="px-3 py-2.5">
                      {candidate.eligible ? candidate.score : 'excluded'}
                    </td>
                    <td className="px-5 py-2.5 text-slate-500">
                      {candidate.eligible
                        ? (candidate.reasons ?? []).slice(-2).join('; ')
                        : candidate.exclusionReason}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
