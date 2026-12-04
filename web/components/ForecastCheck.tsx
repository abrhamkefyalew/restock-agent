'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Icon } from '@/components/Icon';
import { Card, SectionHeader, Spinner } from '@/components/ui';

interface ForecastReply {
  source: string;
  fallbackReason?: string;
  forecast: {
    sku: string;
    dailyDemand: number;
    leadTimeDemand: number;
    reorderPoint: number;
    stockoutRisk: number;
  };
}

const SAMPLE = {
  sku: 'SKU-1011',
  avgDailySales7d: 12,
  avgDailySales30d: 10,
  onHand: 40,
  leadTimeDays: 5,
  history: [
    { sku: 'SKU-1011', date: '2026-11-20', unitsSold: 10, promotionFlag: false },
    { sku: 'SKU-1011', date: '2026-11-21', unitsSold: 14, promotionFlag: false },
  ],
};

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; reply: ForecastReply }
  | { kind: 'error'; message: string };

/**
 * Read-only diagnostic for the optional Python forecast sidecar. It calls the
 * additive POST /api/forecast endpoint, which never writes and never changes
 * plan numbers. The dashboard forecast stays on the TypeScript engine.
 */
export function ForecastCheck({ configured }: { configured: boolean }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  async function run() {
    setState({ kind: 'loading' });
    try {
      const reply = await api.post<ForecastReply>('/api/forecast', SAMPLE);
      setState({ kind: 'done', reply });
    } catch (cause) {
      setState({
        kind: 'error',
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText('node scripts/forecast-check.cjs');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const reply = state.kind === 'done' ? state.reply : null;
  const engine = reply?.source;

  return (
    <Card>
      <SectionHeader
        title="Forecast engine"
        subtitle="Optional Python sidecar, TypeScript by default"
        action={
          <button
            type="button"
            onClick={run}
            disabled={state.kind === 'loading'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {state.kind === 'loading' ? (
              <Spinner className="h-3 w-3" />
            ) : (
              <Icon name="play" className="h-3 w-3" />
            )}
            Run check
          </button>
        }
      />

      <div className="space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            Plan engine: TypeScript
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold ${
              configured ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                configured ? 'bg-emerald-500' : 'bg-slate-400'
              }`}
            />
            Sidecar: {configured ? 'configured' : 'off'}
          </span>
        </div>

        <p className="text-[11px] leading-relaxed text-slate-500">
          The dashboard, review queue and simulator always use the TypeScript forecast.
          This check sends one sample request to the read-only{' '}
          <span className="font-mono">POST /api/forecast</span> endpoint and tells you
          which engine answered. It writes nothing and changes no numbers.
        </p>

        <div className="flex items-center gap-2 rounded-lg bg-[#0b1220] px-3 py-2">
          <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-slate-300">
            node scripts/forecast-check.cjs
          </code>
          <button
            type="button"
            onClick={copyCommand}
            className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:bg-slate-800"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        {state.kind === 'error' && (
          <p className="rounded-lg bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
            {state.message}
          </p>
        )}

        {reply && (
          <div className="rounded-xl border border-line">
            <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Answered by
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  engine === 'python'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {engine}
              </span>
            </div>
            <dl className="grid grid-cols-2 divide-line text-[11px] sm:grid-cols-2">
              {[
                ['Daily demand', reply.forecast.dailyDemand],
                ['Lead-time demand', reply.forecast.leadTimeDemand],
                ['Reorder point', reply.forecast.reorderPoint],
                ['Stockout risk', reply.forecast.stockoutRisk],
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  className="flex items-center justify-between border-b border-line px-3 py-2 last:border-b-0"
                >
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="num font-semibold text-ink">{value}</dd>
                </div>
              ))}
            </dl>
            {reply.fallbackReason && (
              <p className="border-t border-line px-3 py-2 text-[10px] text-amber-700">
                Fallback: {reply.fallbackReason}
              </p>
            )}
          </div>
        )}

        <p className="text-[10px] leading-relaxed text-slate-400">
          First time here? Run{' '}
          <span className="font-mono">node scripts/forecast-check.cjs</span> in a
          terminal at the project folder. It starts the sidecar, proves it answers, and
          turns it back off.
        </p>
      </div>
    </Card>
  );
}
