'use client';

import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { ForecastCheck } from '@/components/ForecastCheck';
import {
  Card,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
} from '@/components/ui';
import { useApi } from '@/lib/use-api';
import type { Health, Settings } from '@/lib/types';

export default function SettingsPage() {
  const settings = useApi<Settings>('/api/settings');
  const health = useApi<Health>('/api/health');

  const values = settings.data;

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Effective guardrails, model routing and integration health. Values come from the API environment, not from the browser."
      />

      {settings.error && <ErrorState message={settings.error} onRetry={settings.reload} />}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {settings.loading && !values
          ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28" />)
          : [
              {
                label: 'PO ceiling',
                value: values ? `${values.poCeilingEtb.toLocaleString()} ETB` : '-',
                hint: 'Hard cap per purchase order',
                icon: 'shield' as const,
              },
              {
                label: 'Max cover',
                value: values ? `${values.maxCoverDays} days` : '-',
                hint: 'Over-ordering is capped',
                icon: 'clock' as const,
              },
              {
                label: 'Safety stock',
                value: values ? `${values.safetyStockDays} days` : '-',
                hint: 'Added to supplier lead time',
                icon: 'box' as const,
              },
              {
                label: 'Review window',
                value: values ? `${values.reviewWindowDays} days` : '-',
                hint: 'Target cover after delivery',
                icon: 'calendar' as const,
              },
            ].map((item) => (
              <Card key={item.label} className="p-5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {item.label}
                  </p>
                  <Icon name={item.icon} className="h-4 w-4 text-slate-300" />
                </div>
                <p className="num mt-3 text-[22px] font-semibold tracking-tight">{item.value}</p>
                <p className="mt-1 text-[11px] text-slate-500">{item.hint}</p>
              </Card>
            ))}
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Model routing" subtitle="Gemini via the REST API" />
          <dl className="divide-y divide-line">
            {[
              ['Primary model', values?.model ?? '-'],
              ['Fallback model', values?.fallbackModel ?? '-'],
              ['Email provider', values?.emailProvider ?? '-'],
              ['Mail redirect', values?.mailToOverride ?? 'none'],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <dt className="text-[12px] text-slate-500">{label}</dt>
                <dd className="truncate font-mono text-[11px] text-slate-700">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="border-t border-line px-5 py-3.5 text-[11px] leading-relaxed text-slate-500">
            If the primary model is unavailable the agent retries, then falls back. If both
            fail it continues with a deterministic plan so a scan never silently stops.
          </p>
        </Card>

        <Card>
          <SectionHeader title="Integrations" subtitle="Live from the health endpoint" />
          <div className="divide-y divide-line">
            {health.loading && !health.data ? (
              <div className="space-y-2 p-5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-8" />
                ))}
              </div>
            ) : health.error ? (
              <p className="p-5 text-[12px] text-rose-600">{health.error}</p>
            ) : (
              [
                ['Google Sheets', Boolean(health.data?.config.sheet)],
                ['Gemini API', Boolean(health.data?.config.gemini)],
                ['Google Calendar', Boolean(health.data?.config.calendar)],
                ['Resend', Boolean(health.data?.config.resend)],
              ].map(([label, ok]) => (
                <div key={String(label)} className="flex items-center justify-between px-5 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-50 text-slate-400">
                      <Icon name="sheet" className="h-3.5 w-3.5" />
                    </span>
                    <span className="text-[12px] text-slate-700">{label}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                      ok ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {ok ? 'configured' : 'missing'}
                  </span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <div className="mt-3">
        <ForecastCheck configured={Boolean(health.data?.config.forecast)} />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <SectionHeader
            title="Scheduled scan"
            subtitle="Optional external scheduler, not required locally"
          />
          <div className="space-y-3 p-5">
            <div className="rounded-xl bg-[#0b1220] p-4 font-mono text-[11px] leading-relaxed text-slate-300">
              <p className="text-slate-500"># any scheduler, e.g. GitHub Actions</p>
              <p>schedule: "0 3 * * *"</p>
              <p>POST /api/cron/stock-check</p>
              <p>Authorization: Bearer $CRON_SECRET</p>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              The local build is fully functional without this. Trigger a scan from
              the dashboard, or call the endpoint manually with the cron secret.
              Automatic tests also run locally, so GitHub is not required.
            </p>
            <p className="text-[11px] leading-relaxed text-slate-500">
              The scheduled path behaves exactly like a manual scan: deterministic risk
              engine, Gemini planning, guardrails, and drafts with{' '}
              <span className="font-mono">pending_approval</span>. It never sends supplier
              email. A human must approve each order.
            </p>
          </div>
        </Card>

        <Card>
          <SectionHeader title="Data layout" subtitle="Google Sheets tabs" />
          <ol className="space-y-2.5 p-5 text-[11px] text-slate-600">
            {[
              ['inventory', 'SKU, stock, demand, lead time'],
              ['suppliers', 'contacts, MOQ, terms'],
              ['purchase_orders', 'drafts and dispatch state'],
              ['runs', 'scan history and token use'],
              ['activity_log', 'audit trail of every action'],
            ].map(([tab, description], i) => (
              <li key={tab} className="flex items-start gap-3">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-100 text-[9px] font-semibold text-slate-500">
                  {i + 1}
                </span>
                <div>
                  <p className="font-mono text-[11px] font-medium text-slate-700">{tab}</p>
                  <p className="text-[10px] text-slate-400">{description}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      <Card className="mt-3">
        <SectionHeader title="Demo tools" subtitle="Local build only" />
        <div className="flex flex-col gap-2 p-5 text-[12px] text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            Supplier confirmation and a data reset, without a terminal. Hidden from the
            main navigation and never used in the product workflow.
          </p>
          <Link
            href="/demo-tools"
            className="shrink-0 rounded-lg border border-line bg-white px-4 py-2 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open demo tools
          </Link>
        </div>
      </Card>

      <Card className="mt-3">
        <SectionHeader title="Admin" subtitle="Accounts, roles and audit" />
        <div className="flex flex-col gap-2 p-5 text-[12px] text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            Sign in to manage who can use the control tower. Accounts and sessions
            live in a local SQLite database, outside the Google Sheet.
          </p>
          <Link
            href="/admin"
            className="shrink-0 rounded-lg border border-line bg-white px-4 py-2 text-[12px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open admin
          </Link>
        </div>
      </Card>
    </>
  );
}
