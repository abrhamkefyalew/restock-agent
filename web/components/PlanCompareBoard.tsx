'use client';

import { useMemo, useState } from 'react';
import { etb, number } from '@/lib/format';
import { parsePlanOptions, PlanOption } from '@/lib/plans';
import { PurchaseOrder } from '@/lib/types';
import { Modal } from '@/components/Modal';

/**
 * Read-only comparison board for the two plans stored on each draft.
 *
 * The API writes both plans once at draft time and never rewrites them, so
 * everything here is a view over stored numbers. Nothing on this board changes
 * a quantity, a choice or an order.
 */

type Metric = 'quantity' | 'totalEtb' | 'daysOfCoverAfter';
type Sort = 'difference' | 'cost' | 'name';
type Filter = 'all' | 'undecided' | 'ai-higher' | 'ai-lower';

interface Row {
  po: PurchaseOrder;
  code: PlanOption;
  ai: PlanOption;
}

interface CompareRow extends Row {
  quantityDelta: number;
  costDelta: number;
  coverDelta: number;
}

const METRICS: Array<{ key: Metric; label: string; format: (n: number) => string }> = [
  { key: 'quantity', label: 'Units', format: (n) => `${number(n)} units` },
  { key: 'totalEtb', label: 'Cost', format: (n) => etb(n) },
  {
    key: 'daysOfCoverAfter',
    label: 'Cover after',
    format: (n) => `${Math.round(n * 100) / 100} days`,
  },
];

const SORTS: Array<{ key: Sort; label: string }> = [
  { key: 'difference', label: 'Biggest difference' },
  { key: 'cost', label: 'Highest cost' },
  { key: 'name', label: 'SKU name' },
];

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'All drafts' },
  { key: 'undecided', label: 'Needs a choice' },
  { key: 'ai-higher', label: 'AI orders more' },
  { key: 'ai-lower', label: 'AI orders less' },
];

function signed(value: number, format: (n: number) => string): string {
  if (value === 0) return 'no change';
  return `${value > 0 ? '+' : '-'}${format(Math.abs(value))}`;
}

export function PlanCompareBoard({
  orders,
  ids,
  onClose,
}: {
  orders: PurchaseOrder[];
  /** When set, the board only shows these drafts. Omit for all drafts. */
  ids?: string[] | null;
  onClose: () => void;
}) {
  const [metric, setMetric] = useState<Metric>('quantity');
  const [sort, setSort] = useState<Sort>('difference');
  const [filter, setFilter] = useState<Filter>('all');

  const scoped = useMemo(() => {
    if (!ids || ids.length === 0) return orders;
    const wanted = new Set(ids);
    return orders.filter((po) => wanted.has(po.poId));
  }, [orders, ids]);

  const comparable = useMemo<Row[]>(
    () =>
      scoped.flatMap((po) => {
        const options = parsePlanOptions(po.planOptions);
        const code = options.find((option) => option.path === 'code');
        const revised = options.find((option) => option.path === 'ai-retry');
        const ai = revised ?? options.find((option) => option.path === 'ai');
        return code && ai ? [{ po, code, ai }] : [];
      }),
    [scoped],
  );

  const rows = useMemo<CompareRow[]>(() => {
    const enriched = comparable.map((row) => ({
      ...row,
      quantityDelta: row.ai.quantity - row.code.quantity,
      costDelta: row.ai.totalEtb - row.code.totalEtb,
      coverDelta:
        Math.round((row.ai.daysOfCoverAfter - row.code.daysOfCoverAfter) * 100) / 100,
    }));

    const kept = enriched.filter((row) => {
      if (filter === 'undecided') return !row.po.chosenPath;
      if (filter === 'ai-higher') return row.quantityDelta > 0;
      if (filter === 'ai-lower') return row.quantityDelta < 0;
      return true;
    });

    return kept.sort((a, b) => {
      if (sort === 'cost') {
        return Math.abs(b.costDelta) - Math.abs(a.costDelta);
      }
      if (sort === 'name') {
        return a.po.skuName.localeCompare(b.po.skuName);
      }
      return Math.abs(b.quantityDelta) - Math.abs(a.quantityDelta);
    });
  }, [comparable, filter, sort]);

  const totals = useMemo(() => {
    const sum = (pick: (row: Row) => number) =>
      comparable.reduce((total, row) => total + pick(row), 0);
    const chosen = comparable.filter(
      (row) =>
        row.po.chosenPath === 'ai' || row.po.chosenPath === 'ai-retry',
    ).length;
    return {
      codeUnits: sum((row) => row.code.quantity),
      aiUnits: sum((row) => row.ai.quantity),
      codeCost: sum((row) => row.code.totalEtb),
      aiCost: sum((row) => row.ai.totalEtb),
      chosenCode: comparable.filter((row) => row.po.chosenPath === 'code').length,
      chosenAi: chosen,
      undecided: comparable.filter((row) => !row.po.chosenPath).length,
    };
  }, [comparable]);

  const activeMetric = METRICS.find((entry) => entry.key === metric) ?? METRICS[0];
  const missing = scoped.length - comparable.length;

  return (
    <Modal
      title={ids && ids.length === 1 ? 'Compare plans for this draft' : 'Compare plans across drafts'}
      subtitle="Both plans passed the same guardrails. This board only reads stored numbers and changes nothing."
      width="max-w-5xl"
      onClose={onClose}
      footer={
        <>
          <p className="mr-auto text-[10px] text-slate-500">
            Choices and approvals stay on the Review queue.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-5 p-5">
        <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-4">
          <Tile
            label="Drafts compared"
            value={`${comparable.length}`}
            hint={`${scoped.length} in scope`}
          />
          <Tile
            label="Units ordered"
            value={`${number(totals.codeUnits)} code`}
            hint={`${number(totals.aiUnits)} AI, ${signed(
              totals.aiUnits - totals.codeUnits,
              (n) => `${number(n)} units`,
            )}`}
          />
          <Tile
            label="Order value"
            value={etb(totals.codeCost)}
            hint={`AI ${etb(totals.aiCost)}, ${signed(
              totals.aiCost - totals.codeCost,
              etb,
            )}`}
          />
          <Tile
            label="Choices"
            value={`${totals.undecided} left`}
            hint={`${totals.chosenCode} code, ${totals.chosenAi} AI`}
          />
        </div>

        <div className="grid gap-3 lg:grid-cols-[1.55fr_1fr]">
          <div className="rounded-xl border border-line">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {activeMetric.label} per draft
              </p>
              <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5">
                {METRICS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => setMetric(entry.key)}
                    className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition ${
                      metric === entry.key
                        ? 'bg-white text-slate-800 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[320px] space-y-3 overflow-y-auto p-4">
              {rows.length === 0 ? (
                <p className="py-6 text-center text-[12px] text-slate-500">
                  No draft matches this filter.
                </p>
              ) : (
                rows.map((row) => (
                  <BarPair
                    key={row.po.poId}
                    row={row}
                    metric={metric}
                    format={activeMetric.format}
                  />
                ))
              )}
            </div>

            <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-[10px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-3 rounded-sm bg-slate-400" />
                Code plan
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-3 rounded-sm bg-emerald-500" />
                AI plan
              </span>
              <span className="ml-auto">
                Bars are scaled to the larger of the two plans.
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-line p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Where the choices stand
            </p>
            <div className="mt-3 flex items-center gap-4">
              <ChoiceDonut
                code={totals.chosenCode}
                ai={totals.chosenAi}
                none={totals.undecided}
              />
              <dl className="space-y-1.5 text-[11px]">
                <Legend label="Code plan chosen" value={totals.chosenCode} tone="bg-slate-400" />
                <Legend label="AI plan chosen" value={totals.chosenAi} tone="bg-emerald-500" />
                <Legend label="No choice yet" value={totals.undecided} tone="bg-slate-200" />
              </dl>
            </div>
            <p className="mt-3 border-t border-line pt-3 text-[10px] leading-relaxed text-slate-500">
              Approve stays blocked until a draft with both plans has a choice.
              {missing > 0
                ? ` ${missing} draft(s) in scope still carry one plan only; use Build comparisons to fill them.`
                : ''}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Line by line
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value as Filter)}
                aria-label="Filter drafts"
                className="rounded-lg border border-line bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-emerald-400"
              >
                {FILTERS.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as Sort)}
                aria-label="Sort drafts"
                className="rounded-lg border border-line bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 outline-none focus:border-emerald-400"
              >
                {SORTS.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-line bg-slate-50 text-left text-[9px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-2 font-semibold">Draft</th>
                  <th className="px-3 py-2 text-right font-semibold">Code units</th>
                  <th className="px-3 py-2 text-right font-semibold">AI units</th>
                  <th className="px-3 py-2 text-right font-semibold">Unit gap</th>
                  <th className="px-3 py-2 text-right font-semibold">Code cost</th>
                  <th className="px-3 py-2 text-right font-semibold">AI cost</th>
                  <th className="px-3 py-2 text-right font-semibold">Cost gap</th>
                  <th className="px-3 py-2 text-right font-semibold">Cover code / AI</th>
                  <th className="px-4 py-2 text-right font-semibold">In use</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                      No draft matches this filter.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.po.poId} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-ink">{row.po.skuName}</p>
                        <p className="font-mono text-[9px] text-slate-400">
                          {row.po.poId} - {row.po.sku}
                        </p>
                      </td>
                      <td className="num px-3 py-2.5 text-right font-medium">
                        {number(row.code.quantity)}
                      </td>
                      <td className="num px-3 py-2.5 text-right font-medium">
                        {number(row.ai.quantity)}
                        {row.ai.path === 'ai-retry' && (
                          <span
                            title="The model was asked again and this is its revised answer"
                            className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-wider text-amber-700"
                          >
                            revised
                          </span>
                        )}
                      </td>
                      <td
                        className={`num px-3 py-2.5 text-right font-semibold ${
                          row.quantityDelta === 0
                            ? 'text-slate-400'
                            : row.quantityDelta > 0
                              ? 'text-emerald-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {signed(row.quantityDelta, (n) => number(n))}
                      </td>
                      <td className="num px-3 py-2.5 text-right">{etb(row.code.totalEtb)}</td>
                      <td className="num px-3 py-2.5 text-right">{etb(row.ai.totalEtb)}</td>
                      <td
                        className={`num px-3 py-2.5 text-right font-semibold ${
                          row.costDelta === 0
                            ? 'text-slate-400'
                            : row.costDelta > 0
                              ? 'text-rose-600'
                              : 'text-emerald-700'
                        }`}
                      >
                        {signed(row.costDelta, etb)}
                      </td>
                      <td className="num px-3 py-2.5 text-right text-slate-600">
                        {row.code.daysOfCoverAfter} / {row.ai.daysOfCoverAfter}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <ChoicePill chosen={row.po.chosenPath} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-line bg-slate-50/60 px-3.5 py-3">
      <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className="num mt-1 text-[16px] font-semibold leading-none text-ink">{value}</p>
      <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{hint}</p>
    </div>
  );
}

function BarPair({
  row,
  metric,
  format,
}: {
  row: CompareRow;
  metric: Metric;
  format: (n: number) => string;
}) {
  const codeValue = row.code[metric];
  const aiValue = row.ai[metric];
  const max = Math.max(codeValue, aiValue, 1);
  const pct = (value: number) => `${Math.max(1.5, (value / max) * 100)}%`;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-[11px] font-medium text-slate-700">{row.po.skuName}</p>
        <p className="shrink-0 text-[10px] text-slate-400">
          {signed(aiValue - codeValue, format)}
        </p>
      </div>
      <div className="mt-1 space-y-1" title={`${row.po.poId} ${format(codeValue)} vs ${format(aiValue)}`}>
        <div className="flex items-center gap-2">
          <span className="w-7 shrink-0 text-[9px] uppercase tracking-wider text-slate-400">
            Code
          </span>
          <div className="h-2.5 flex-1 rounded-full bg-slate-100">
            <div className="h-2.5 rounded-full bg-slate-400" style={{ width: pct(codeValue) }} />
          </div>
          <span className="num w-20 shrink-0 text-right text-[10px] text-slate-500">
            {format(codeValue)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-7 shrink-0 text-[9px] uppercase tracking-wider text-emerald-600">
            AI
          </span>
          <div className="h-2.5 flex-1 rounded-full bg-emerald-50">
            <div className="h-2.5 rounded-full bg-emerald-500" style={{ width: pct(aiValue) }} />
          </div>
          <span className="num w-20 shrink-0 text-right text-[10px] text-emerald-700">
            {format(aiValue)}
          </span>
        </div>
      </div>
    </div>
  );
}

function ChoiceDonut({ code, ai, none }: { code: number; ai: number; none: number }) {
  const total = code + ai + none;
  const parts = [
    { value: code, colour: '#94a3b8' },
    { value: ai, colour: '#10b981' },
    { value: none, colour: '#e2e8f0' },
  ];
  let offset = 0;

  return (
    <svg viewBox="0 0 80 80" className="h-24 w-24 shrink-0 -rotate-90" role="img" aria-label="Choices by plan">
      <circle cx="40" cy="40" r="30" fill="none" stroke="#f1f5f9" strokeWidth="12" />
      {total > 0 &&
        parts.map((part, index) => {
          const pct = (part.value / total) * 100;
          const dash = `${pct} ${100 - pct}`;
          const circle = (
            <circle
              key={index}
              cx="40"
              cy="40"
              r="30"
              fill="none"
              stroke={part.colour}
              strokeWidth="12"
              pathLength={100}
              strokeDasharray={dash}
              strokeDashoffset={-offset}
            />
          );
          offset += pct;
          return circle;
        })}
      <text
        x="40"
        y="44"
        textAnchor="middle"
        className="fill-slate-700 text-[14px] font-semibold"
        transform="rotate(90 40 40)"
      >
        {total}
      </text>
    </svg>
  );
}

function Legend({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`h-2.5 w-2.5 rounded-full ${tone}`} />
      <dt className="text-slate-500">{label}</dt>
      <dd className="num font-semibold text-slate-700">{value}</dd>
    </div>
  );
}

function ChoicePill({ chosen }: { chosen?: string | null }) {
  if (chosen === 'ai' || chosen === 'ai-retry') {
    return (
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-emerald-700">
        {chosen === 'ai-retry' ? 'AI revised' : 'AI'}
      </span>
    );
  }
  if (chosen === 'code') {
    return (
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-slate-600">
        Code
      </span>
    );
  }
  return (
    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-700">
      Not chosen
    </span>
  );
}
