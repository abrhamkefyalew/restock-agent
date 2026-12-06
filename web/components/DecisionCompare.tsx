'use client';

import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { etb, number } from '@/lib/format';
import { parsePlanOptions, PlanOption } from '@/lib/plans';
import { PurchaseOrder } from '@/lib/types';
import { Icon } from '@/components/Icon';
import { Card, SectionHeader } from '@/components/ui';

export interface BudgetCheck {
  category: string;
  budgetEtb: number | null;
  spentEtb: number;
  overByEtb: number;
  withinBudget: boolean;
}

function signed(value: number, format: (n: number) => string): string {
  if (value === 0) return 'no change';
  return `${value > 0 ? '+' : '-'}${format(Math.abs(value))}`;
}

export function DecisionCompare({
  po,
  onChosen,
  onRebuilt,
  onRevised,
}: {
  po: PurchaseOrder;
  onChosen?: (updated: PurchaseOrder) => void;
  onRebuilt?: () => void;
  onRevised?: (updated: PurchaseOrder, model: string) => void;
}) {
  const options = useMemo(() => parsePlanOptions(po.planOptions), [po.planOptions]);
  const code = options.find((option) => option.path === 'code') ?? null;
  const ai = options.find((option) => option.path === 'ai') ?? null;
  const retry = options.find((option) => option.path === 'ai-retry') ?? null;
  const [busy, setBusy] = useState<'code' | 'ai' | 'ai-retry' | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState<BudgetCheck | null>(null);

  async function rebuild() {
    setRebuilding(true);
    setError(null);
    try {
      await api.post<{ updated: string[] }>('/api/agent/rebuild-options', {
        poId: po.poId,
      });
      onRebuilt?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRebuilding(false);
    }
  }

  async function askAgain() {
    setAsking(true);
    setError(null);
    try {
      const result = await api.post<{
        po: PurchaseOrder;
        option: PlanOption;
        model: string;
      }>('/api/agent/rechallenge', { poId: po.poId });
      onRevised?.(result.po, result.model);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAsking(false);
    }
  }

  async function choose(path: 'code' | 'ai' | 'ai-retry') {
    setBusy(path);
    setError(null);
    try {
      const result = await api.post<{ po: PurchaseOrder; budget: BudgetCheck }>(
        `/api/purchase-orders/${encodeURIComponent(po.poId)}/choose`,
        { path },
      );
      setBudget(result.budget);
      onChosen?.(result.po);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  if (options.length === 0) {
    return (
      <Card>
        <SectionHeader
          title="AI plan versus code plan"
          subtitle="Not built for this draft yet"
        />
        <div className="space-y-3 px-5 pb-5">
          <p className="text-[12px] leading-relaxed text-slate-500">
            This draft was created before the comparison feature, so only one plan
            is stored. Building the comparison asks the model what it would propose
            for this order. The order itself is not changed.
          </p>
          {po.status === 'pending_approval' && (
            <button
              type="button"
              onClick={rebuild}
              disabled={rebuilding}
              className="rounded-lg border border-line bg-white px-3.5 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {rebuilding ? 'Building...' : 'Build comparison'}
            </button>
          )}
          {error && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
              {error}
            </p>
          )}
        </div>
      </Card>
    );
  }

  if (!ai) {
    return (
      <Card>
        <SectionHeader
          title="AI plan versus code plan"
          subtitle="The model agreed with the code"
        />
        <div className="px-5 pb-5">
          <p className="text-[12px] leading-relaxed text-slate-600">
            The model proposed the same quantity as the deterministic engine, so
            there is nothing to compare. The code plan is used.
          </p>
        </div>
      </Card>
    );
  }

  const quantityDelta = ai.quantity - code!.quantity;
  const costDelta = ai.totalEtb - code!.totalEtb;
  const coverDelta =
    Math.round((ai.daysOfCoverAfter - code!.daysOfCoverAfter) * 100) / 100;
  const retryQuantityDelta = retry ? retry.quantity - code!.quantity : 0;
  const retryCostDelta = retry ? retry.totalEtb - code!.totalEtb : 0;
  const retryCoverDelta = retry
    ? Math.round((retry.daysOfCoverAfter - code!.daysOfCoverAfter) * 100) / 100
    : 0;

  return (
    <Card>
      <SectionHeader
        title="AI plan versus code plan"
        subtitle="Both plans already passed the same guardrails. Pick the one to use."
      />

      <div className="space-y-3 px-5 pb-5">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-700">
            Difference
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-amber-900">
            AI versus code: {signed(quantityDelta, (n) => `${number(n)} units`)} on
            quantity, {signed(costDelta, etb)} on cost, and{' '}
            {signed(coverDelta, (n) => `${n} days`)} of cover.
          </p>
          {retry && (
            <p className="mt-1 text-[12px] leading-relaxed text-amber-900">
              AI after a second look versus code:{' '}
              {signed(retryQuantityDelta, (n) => `${number(n)} units`)} on quantity,{' '}
              {signed(retryCostDelta, etb)} on cost, and{' '}
              {signed(retryCoverDelta, (n) => `${n} days`)} of cover.
            </p>
          )}
        </div>

        <div
          className={`grid gap-3 ${
            retry ? 'lg:grid-cols-3' : 'sm:grid-cols-2'
          }`}
        >
          <PlanColumn
            label="Code plan"
            tone="slate"
            option={code!}
            chosen={po.chosenPath === 'code'}
            disabled={busy !== null || asking}
            busy={busy === 'code'}
            onChoose={() => choose('code')}
          />
          <PlanColumn
            label="AI plan"
            tone="emerald"
            option={ai}
            chosen={po.chosenPath === 'ai'}
            disabled={busy !== null || asking}
            busy={busy === 'ai'}
            onChoose={() => choose('ai')}
          />
          {retry && (
            <PlanColumn
              label="AI, second look"
              tone="amber"
              option={retry}
              chosen={po.chosenPath === 'ai-retry'}
              disabled={busy !== null || asking}
              busy={busy === 'ai-retry'}
              onChoose={() => choose('ai-retry')}
            />
          )}
        </div>

        {error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
            {error}
          </p>
        )}

        {po.status === 'pending_approval' && (
          <div className="rounded-xl border border-line bg-slate-50 px-3.5 py-3">
            <p className="text-[11px] font-semibold text-slate-700">
              Does the AI plan look wrong?
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
              Ask the model once more with the warehouse arithmetic, the code plan,
              stock on order, the supplier quotes and the budget in front of it. The
              two stored plans stay, and the answer is added as a third option.
            </p>
            {retry ? (
              <p className="mt-1.5 text-[10px] text-slate-400">
                The model has already been asked again once for this draft. All three
                plans stay in the history.
              </p>
            ) : (
              <button
                type="button"
                onClick={askAgain}
                disabled={asking || busy !== null}
                className="mt-2 rounded-lg border border-line bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                {asking ? 'Asking the model...' : 'Ask the model again'}
              </button>
            )}
          </div>
        )}

        {budget && !budget.withinBudget && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
            <p className="font-semibold">
              {budget.category} is over budget by {etb(budget.overByEtb)}.
            </p>
            <p className="mt-0.5">
              {etb(budget.spentEtb)} spent
              {budget.budgetEtb === null ? '' : ` of ${etb(budget.budgetEtb)}`}. The
              choice was applied and logged. Approve only if the overspend is
              intended.
            </p>
          </div>
        )}

        {budget && budget.withinBudget && (
          <p className="text-[10px] text-emerald-700">
            {budget.category} is within budget: {etb(budget.spentEtb)} spent
            {budget.budgetEtb === null ? '' : ` of ${etb(budget.budgetEtb)}`}.
          </p>
        )}

        <p className="text-[10px] leading-relaxed text-slate-400">
          Choosing a plan only changes the draft. Nothing is sent until a human
          approves it.
        </p>
      </div>
    </Card>
  );
}

function PlanColumn({
  label,
  tone,
  option,
  chosen,
  disabled,
  busy,
  onChoose,
}: {
  label: string;
  tone: 'slate' | 'emerald' | 'amber';
  option: PlanOption;
  chosen: boolean;
  disabled: boolean;
  busy: boolean;
  onChoose: () => void;
}) {
  const accent =
    tone === 'emerald'
      ? 'border-emerald-300 bg-emerald-50/40'
      : tone === 'amber'
        ? 'border-amber-300 bg-amber-50/50'
        : 'border-slate-200 bg-slate-50/60';
  const shortLabel =
    option.path === 'code'
      ? 'code'
      : option.path === 'ai-retry'
        ? 'revised AI'
        : 'AI';

  return (
    <div
      className={`rounded-xl border p-3.5 ${accent} ${
        chosen ? 'ring-2 ring-emerald-400' : ''
      }`}
    >
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <Icon
            name={tone === 'slate' ? 'shield' : 'spark'}
            className="h-3 w-3"
          />
          {label}
        </p>
        {chosen && (
          <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#062219]">
            In use
          </span>
        )}
      </div>

      <p className="num mt-2 text-[20px] font-semibold leading-none text-ink">
        {number(option.quantity)}
        <span className="ml-1 text-[10px] font-normal text-slate-400">units</span>
      </p>
      <p className="mt-1 text-[11px] text-slate-500">{etb(option.totalEtb)}</p>

      <dl className="mt-3 space-y-1.5 text-[11px]">
        <Row label="Priority" value={option.priority} />
        <Row label="Supplier" value={option.supplierName} />
        <Row label="Unit cost" value={etb(option.unitCostEtb)} />
        <Row
          label="Cover after"
          value={`${option.daysOfCoverAfter} days`}
        />
        {option.proposedQuantity !== null && option.clamped && (
          <Row
            label="Model asked"
            value={`${number(option.proposedQuantity)} units, clamped`}
          />
        )}
      </dl>

      {option.rationale && (
        <p className="mt-2 line-clamp-4 border-t border-slate-200 pt-2 text-[10px] leading-relaxed text-slate-600">
          {option.rationale}
        </p>
      )}

      {option.revision && (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] leading-relaxed text-amber-900">
          <span className="font-semibold">What changed: </span>
          {option.revision.note}
        </p>
      )}

      <p className="mt-2 line-clamp-2 text-[10px] leading-relaxed text-slate-400">
        {option.emailSubject}
      </p>

      <button
        type="button"
        onClick={onChoose}
        disabled={disabled || chosen}
        className={`mt-3 w-full rounded-lg px-3 py-2 text-[11px] font-semibold ${
          chosen
            ? 'cursor-default bg-emerald-100 text-emerald-700'
            : 'border border-line bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50'
        }`}
      >
        {chosen
          ? 'Selected'
          : busy
            ? 'Saving...'
            : `Use ${shortLabel} plan`}
      </button>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right font-medium text-slate-700">{value}</dd>
    </div>
  );
}
