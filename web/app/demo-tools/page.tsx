'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import {
  Card,
  PageHeader,
  SectionHeader,
  Skeleton,
} from '@/components/ui';
import { api } from '@/lib/api';
import type { PurchaseOrder } from '@/lib/types';
import { useApi } from '@/lib/use-api';

type DemoStatus = { enabled: boolean };

type ConfirmResult = {
  status: number;
  po?: { poId: string; status: string; confirmedQty?: number; quantity?: number };
  outcome?: { targetStatus?: string; shortfallQty?: number; note?: string };
  duplicate?: boolean;
};

type ResetResult = { ok: boolean; summary: string[] };

export default function DemoToolsPage() {
  const demo = useApi<DemoStatus>('/api/demo/status');
  const sent = useApi<PurchaseOrder[]>('/api/purchase-orders?status=sent&limit=50');
  const orders = sent.data ?? [];

  const [poId, setPoId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [orderedQuantity, setOrderedQuantity] = useState<number | null>(null);
  const [reason, setReason] = useState('only part of the order is available');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConfirmResult | null>(null);

  const [resetStage, setResetStage] = useState<'idle' | 'confirm' | 'running' | 'done'>(
    'idle',
  );
  const [resetSummary, setResetSummary] = useState<string[]>([]);

  const [columnStage, setColumnStage] = useState<'idle' | 'running' | 'done'>(
    'idle',
  );
  const [columnResult, setColumnResult] = useState<{
    added: string[];
    present: string[];
  } | null>(null);
  const [columnError, setColumnError] = useState<string | null>(null);

  const selected = orders.find((order) => order.poId === poId);
  const disabled = demo.data ? !demo.data.enabled : false;

  function chooseOrder(value: string) {
    setPoId(value);
    const order = orders.find((item) => item.poId === value);
    setQuantity(order ? String(Math.max(1, order.quantity - 10)) : '');
    setOrderedQuantity(order?.quantity ?? null);
    setResult(null);
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) {
      setError('Choose a sent order first.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await api.post<ConfirmResult>('/api/demo/supplier-confirmation', {
        poId: selected.poId,
        confirmedQty: Number(quantity),
        shortfallReason: reason.trim() || undefined,
      });
      setResult(response);
      sent.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Confirmation failed');
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (resetStage === 'idle') {
      setResetStage('confirm');
      return;
    }
    if (resetStage !== 'confirm') return;

    setResetStage('running');
    setError(null);
    try {
      const response = await api.post<ResetResult>('/api/demo/reset');
      setResetSummary(response.summary ?? []);
      setResetStage('done');
      sent.reload();
      demo.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reset failed');
      setResetStage('idle');
    }
  }

  async function repairColumns() {
    setColumnStage('running');
    setColumnError(null);
    try {
      const response = await api.post<{ added: string[]; present: string[] }>(
        '/api/demo/sheet-columns',
      );
      setColumnResult(response);
      setColumnStage('done');
    } catch (cause) {
      setColumnError(
        cause instanceof Error ? cause.message : 'Column repair failed',
      );
      setColumnStage('idle');
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Local demo tools"
        title="Demo tools"
        description="Click-only helpers for the demo. This page is not part of the product workflow and is hidden from the main navigation."
      />

      <Card className="mb-3 border-amber-200 bg-amber-50/60 p-5">
        <p className="text-[12px] font-semibold text-amber-900">Local build only</p>
        <p className="mt-1 text-[12px] leading-relaxed text-amber-800">
          Reset wipes purchase orders, runs and the activity log. Supplier confirmation
          sends a real signed webhook to the API, exactly like a supplier portal. Neither
          action sends email to a supplier.
        </p>
      </Card>

      {disabled && (
        <Card className="mb-3 border-red-200 bg-red-50/60 p-5">
          <p className="text-[12px] font-semibold text-red-900">Demo tools are disabled</p>
          <p className="mt-1 text-[12px] text-red-800">
            Set <span className="font-mono">DEMO_TOOLS=true</span> in the API environment,
            then restart the api container.
          </p>
        </Card>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <SectionHeader
            title="Supplier confirmation"
            subtitle="Signs the same payload the supplier portal sends"
          />
          <div className="space-y-4 p-5">
            {sent.loading && !sent.data ? (
              <>
                <Skeleton className="h-9" />
                <Skeleton className="h-9" />
                <Skeleton className="h-9" />
              </>
            ) : orders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-5 text-[12px] text-slate-500">
                {result ? (
                  <>
                    That was the only sent order. It is now{' '}
                    <span className="font-semibold">
                      {(result.po?.status ?? 'updated').replace(/_/g, ' ')}
                    </span>
                    . Approve another draft in the{' '}
                    <Link href="/review" className="font-semibold text-emerald-700 hover:underline">
                      review queue
                    </Link>{' '}
                    to confirm one again.
                  </>
                ) : (
                  <>
                    No sent order yet. Approve one draft in the{' '}
                    <Link href="/review" className="font-semibold text-emerald-700 hover:underline">
                      review queue
                    </Link>
                    , then come back.
                  </>
                )}
              </div>
            ) : (
              <form className="space-y-4" onSubmit={confirm}>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Sent order
                  </span>
                  <select
                    value={poId}
                    onChange={(event) => chooseOrder(event.target.value)}
                    required
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px]"
                  >
                    <option value="">Choose a sent order</option>
                    {orders.map((order) => (
                      <option key={order.poId} value={order.poId}>
                        {order.poId} - {order.skuName} - {order.supplierName} - {order.quantity} units
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Confirmed quantity
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={selected?.quantity}
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    required
                    className="num w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px]"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">
                    Ordered {selected?.quantity ?? '-'}. Lower than that gives a short fill.
                  </span>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Shortfall reason
                  </span>
                  <input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={200}
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[13px]"
                  />
                </label>

                <button
                  type="submit"
                  disabled={busy || disabled}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-[12px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? 'Sending confirmation...' : 'Send supplier confirmation'}
                </button>
              </form>
            )}

            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                {error}
              </p>
            )}

            {result && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-[12px] text-emerald-900">
                <p className="font-semibold">
                  {result.po?.poId ?? 'Order'} is now{' '}
                  {(result.po?.status ?? result.outcome?.targetStatus ?? 'updated').replace(
                    /_/g,
                    ' ',
                  )}
                </p>
                <p className="mt-1 text-emerald-800">
                  Confirmed {result.po?.confirmedQty ?? quantity} of{' '}
                  {result.po?.quantity ?? orderedQuantity ?? '-'}
                  {typeof result.outcome?.shortfallQty === 'number'
                    ? `, short by ${result.outcome.shortfallQty}`
                    : ''}
                  .
                </p>
                {result.outcome?.note && (
                  <p className="mt-1 text-emerald-800">{result.outcome.note}</p>
                )}
                {result.duplicate && (
                  <p className="mt-1 text-emerald-800">
                    Duplicate callback: the order was already in this state, so nothing changed.
                  </p>
                )}
                <p className="mt-2 text-[11px] text-emerald-700">
                  Open Purchase orders and Control tower to see the new status and short fill.
                </p>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <SectionHeader
            title="Sheet schema"
            subtitle="Adds the AI versus code columns to purchase_orders"
          />
          <div className="space-y-4 p-5 text-[12px] text-slate-600">
            <p>
              Each draft stores two plans so a human can compare them. If the sheet
              predates that feature, the four columns are missing and the values are
              dropped on write. This adds them to the header row only. No order is
              changed and no row is cleared.
            </p>
            <button
              type="button"
              onClick={repairColumns}
              disabled={columnStage === 'running' || disabled}
              className="rounded-lg border border-line bg-white px-4 py-2 text-[12px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {columnStage === 'running' ? 'Checking...' : 'Repair sheet columns'}
            </button>

            {columnStage === 'done' && columnResult && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-[11px] text-emerald-900">
                {columnResult.added.length === 0 ? (
                  <p className="font-semibold">
                    Already up to date. Nothing was written.
                  </p>
                ) : (
                  <>
                    <p className="font-semibold">
                      Added {columnResult.added.length} column(s).
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-emerald-800">
                      {columnResult.added.join(', ')}
                    </p>
                  </>
                )}
              </div>
            )}

            {columnError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                {columnError}
              </p>
            )}
          </div>
        </Card>

        <Card>
          <SectionHeader
            title="Reset demo data"
            subtitle="Wipes orders, runs and the activity log, then restores the seed"
          />
          <div className="space-y-4 p-5 text-[12px] text-slate-600">
            <p>
              Use this between takes. It runs the same reset script the preflight uses, so
              the Sheet ends up matching the seed. Reload every open app tab afterwards.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={reset}
                disabled={resetStage === 'running' || disabled}
                className={`rounded-lg px-4 py-2 text-[12px] font-semibold disabled:opacity-50 ${
                  resetStage === 'confirm'
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'border border-red-200 bg-white text-red-700 hover:bg-red-50'
                }`}
              >
                {resetStage === 'confirm'
                  ? 'Confirm reset - this wipes data'
                  : resetStage === 'running'
                    ? 'Resetting...'
                    : 'Reset demo data'}
              </button>
              {resetStage === 'confirm' && (
                <button
                  type="button"
                  onClick={() => setResetStage('idle')}
                  className="rounded-lg border border-line bg-white px-4 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>

            {resetStage === 'done' && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-[11px] text-emerald-900">
                <p className="font-semibold">Reset finished.</p>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-emerald-800">
                  {resetSummary.join('\n') || 'Seed script finished.'}
                </pre>
                <p className="mt-2 text-emerald-700">
                  Reload the dashboard, review queue, orders, runs and control tower.
                </p>
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
