'use client';

import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { etb, number } from '@/lib/format';
import type { Budget, InventoryItem, ScenarioResult } from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { Icon } from '@/components/Icon';
import { Pill } from '@/components/Badges';
import {
  Card,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  Spinner,
  Stat,
} from '@/components/ui';

type Snapshot = {
  marginAtRiskEtb: number;
  stockoutRisk: number;
  leadTimeDemand: number;
  daysOfCover: number;
};

type ScenarioLine = {
  sku: string;
  name: string;
  category: string;
  supplierId: string;
  baseline: Snapshot;
  scenario: Snapshot;
  recommendedQty: number;
  recommendedSpendEtb: number;
  marginAtRiskAfterEtb: number;
  marginProtectedEtb: number;
};

type Simulated = Omit<ScenarioResult, 'lines'> & { lines: ScenarioLine[] };

export default function SimulatorPage() {
  const inventory = useApi<{ items: InventoryItem[] }>('/api/inventory');
  const budgets = useApi<Budget[]>('/api/procurement/budgets');

  const [multiplier, setMultiplier] = useState(1.4);
  const [delayDays, setDelayDays] = useState(5);
  const [supplierId, setSupplierId] = useState('');
  const [category, setCategory] = useState('');
  const [budgetEtb, setBudgetEtb] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Simulated | null>(null);

  const suppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of inventory.data?.items ?? []) {
      map.set(item.supplierId, item.supplierName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [inventory.data]);

  const categories = useMemo(() => {
    const fromBudgets = (budgets.data ?? []).map((budget) => budget.category);
    const fromItems = (inventory.data?.items ?? []).map((item) => item.category);
    return [...new Set([...fromBudgets, ...fromItems])].sort();
  }, [budgets.data, inventory.data]);

  async function run(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const simulated = await api.post<Simulated>('/api/procurement/simulate', {
        demandMultiplier: multiplier,
        leadTimeDelayDays: delayDays,
        delayedSupplierId: supplierId || undefined,
        category: category || undefined,
        budgetEtb: budgetEtb.trim() === '' ? undefined : Number(budgetEtb),
      });
      setResult(simulated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  const worst = result
    ? [...result.lines].sort(
        (a, b) => b.scenario.marginAtRiskEtb - a.scenario.marginAtRiskEtb,
      )
    : [];

  return (
    <>
      <PageHeader
        eyebrow="Demand and supply what-if"
        title="Scenario simulator"
        description="Re-run the forecast with a demand spike or a supplier delay and see the margin at risk before and after the recommended order. Read-only: it never creates or sends a purchase order."
      />

      <div className="grid gap-3 xl:grid-cols-[0.8fr_1.2fr]">
        <Card className="h-fit">
          <SectionHeader title="Scenario inputs" subtitle="Applies to the whole catalogue unless a category is chosen" />
          <form onSubmit={run} className="space-y-4 p-5">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600" htmlFor="multiplier">
                  Demand multiplier
                </label>
                <span className="num text-[13px] font-semibold text-ink">
                  {multiplier.toFixed(2)}x
                </span>
              </div>
              <input
                id="multiplier"
                type="range"
                min={0.5}
                max={2.5}
                step={0.05}
                value={multiplier}
                onChange={(event) => setMultiplier(Number(event.target.value))}
                className="mt-2 w-full accent-emerald-500"
              />
              <p className="mt-1 text-[10px] text-slate-400">
                {multiplier > 1 ? `+${Math.round((multiplier - 1) * 100)}%` : `${Math.round((multiplier - 1) * 100)}%`} versus today
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600" htmlFor="delay">
                  Supplier delay
                </label>
                <span className="num text-[13px] font-semibold text-ink">{delayDays} days</span>
              </div>
              <input
                id="delay"
                type="range"
                min={0}
                max={21}
                step={1}
                value={delayDays}
                onChange={(event) => setDelayDays(Number(event.target.value))}
                className="mt-2 w-full accent-emerald-500"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600" htmlFor="supplier">
                Delayed supplier
              </label>
              <select
                id="supplier"
                value={supplierId}
                onChange={(event) => setSupplierId(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              >
                <option value="">Every supplier</option>
                {suppliers.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} ({id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600" htmlFor="category">
                Category
              </label>
              <select
                id="category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-line bg-white px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              >
                <option value="">All categories</option>
                {categories.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600" htmlFor="budget">
                Budget cap (ETB, optional)
              </label>
              <input
                id="budget"
                type="number"
                min={0}
                value={budgetEtb}
                onChange={(event) => setBudgetEtb(event.target.value)}
                placeholder="Uses the category budget when blank"
                className="mt-1.5 w-full rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400 disabled:opacity-60"
            >
              {busy ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="spark" className="h-3.5 w-3.5" />}
              {busy ? 'Simulating...' : 'Run scenario'}
            </button>
            <p className="text-[10px] leading-relaxed text-slate-400">
              A what-if is deterministic and read-only. It writes nothing to the Sheet and
              cannot send supplier mail.
            </p>
          </form>
        </Card>

        <div className="space-y-3">
          {error && <ErrorState message={error} />}
          {busy && !result && <Skeleton className="h-72" />}
          {!result && !busy && (
            <Card>
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-400">
                  <Icon name="spark" className="h-5 w-5" />
                </span>
                <p className="mt-4 text-sm font-semibold text-ink">No scenario yet</p>
                <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-slate-500">
                  Raise demand or delay a supplier, then compare the margin you would
                  protect against the spend the plan needs.
                </p>
              </div>
            </Card>
          )}

          {result && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Stat
                  label="Margin at risk now"
                  value={etb(result.totals.scenarioMarginAtRiskEtb)}
                  tone="bad"
                  hint="Under the scenario, before ordering"
                />
                <Stat
                  label="Margin protected"
                  value={etb(result.totals.marginProtectedEtb)}
                  tone="good"
                  hint="By the recommended order"
                />
                <Stat
                  label="Recommended spend"
                  value={etb(result.totals.recommendedSpendEtb)}
                  hint={result.totals.budgetEtb ? `Cap ${etb(result.totals.budgetEtb)}` : 'No cap set'}
                />
                <Stat
                  label="Budget"
                  value={result.totals.withinBudget ? 'Inside' : 'Over'}
                  tone={result.totals.withinBudget ? 'good' : 'bad'}
                  hint={`${Math.round(result.demandMultiplier * 100)}% demand, +${result.leadTimeDelayDays}d delay`}
                />
              </div>

              {!result.totals.withinBudget && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
                  The recommended plan exceeds the cap. Treat it as a request for an
                  override, not an approved basket.
                </div>
              )}

              <Card>
                <SectionHeader
                  title="Exposure by SKU"
                  subtitle="Ranked by margin at risk under the scenario"
                  action={<Pill tone={result.totals.withinBudget ? 'good' : 'warn'}>{worst.length} lines</Pill>}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="border-b border-line bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-5 py-2 font-semibold">SKU</th>
                        <th className="px-3 py-2 font-semibold">At risk now</th>
                        <th className="px-3 py-2 font-semibold">At risk after</th>
                        <th className="px-3 py-2 font-semibold">Order</th>
                        <th className="px-3 py-2 font-semibold">Spend</th>
                        <th className="px-5 py-2 text-right font-semibold">Protected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {worst.map((line) => (
                        <tr key={line.sku}>
                          <td className="px-5 py-2.5">
                            <span className="font-medium text-ink">{line.name}</span>
                            <span className="ml-2 font-mono text-[10px] text-slate-400">
                              {line.sku}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-rose-600">
                            {etb(line.scenario.marginAtRiskEtb)}
                          </td>
                          <td className="px-3 py-2.5">{etb(line.marginAtRiskAfterEtb)}</td>
                          <td className="px-3 py-2.5">{number(line.recommendedQty)}</td>
                          <td className="px-3 py-2.5">{etb(line.recommendedSpendEtb)}</td>
                          <td className="px-5 py-2.5 text-right font-semibold text-emerald-700">
                            {etb(line.marginProtectedEtb)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {result.notes.length > 0 && (
                  <div className="border-t border-line px-5 py-3">
                    <ul className="space-y-1 text-[11px] text-slate-500">
                      {result.notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
