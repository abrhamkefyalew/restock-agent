'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { cover, date, etb, number } from '@/lib/format';
import {
  EmailPreview,
  InventoryItem,
  PurchaseOrder,
  TraceResponse,
} from '@/lib/types';
import { useApi } from '@/lib/use-api';
import { Icon } from '@/components/Icon';
import { OrderStatusBadge, PriorityBadge } from '@/components/Badges';
import { DecisionTracePanel } from '@/components/DecisionTracePanel';
import { DecisionCompare } from '@/components/DecisionCompare';
import { PlanCompareBoard } from '@/components/PlanCompareBoard';
import { Modal } from '@/components/Modal';
import { RunAgentButton } from '@/components/RunAgentButton';
import { Toast } from '@/components/Toast';
import {
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SectionHeader,
  Skeleton,
  Spinner,
} from '@/components/ui';

export default function ReviewPage() {
  const pending = useApi<PurchaseOrder[]>(
    '/api/purchase-orders?status=pending_approval&limit=100',
  );
  const orders = useMemo(() => pending.data ?? [], [pending.data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [bulkBusy, setBulkBusy] = useState<'code' | 'ai' | null>(null);
  const [rebuildingAll, setRebuildingAll] = useState(false);
  // null means closed. An empty ids array means every draft in the queue.
  const [compareIds, setCompareIds] = useState<string[] | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'good' | 'bad' } | null>(
    null,
  );

  useEffect(() => {
    if (!selectedId && orders.length > 0) setSelectedId(orders[0].poId);
    if (selectedId && orders.length > 0 && !orders.some((po) => po.poId === selectedId)) {
      setSelectedId(orders[0].poId);
    }
  }, [orders, selectedId]);

  const selected = orders.find((po) => po.poId === selectedId) ?? null;
  const preview = useApi<EmailPreview>(
    selected ? `/api/purchase-orders/${encodeURIComponent(selected.poId)}/email` : null,
  );
  const inventory = useApi<InventoryItem>(
    selected
      ? `/api/inventory/${encodeURIComponent(selected.sku)}`
      : null,
  );
  const trace = useApi<TraceResponse>(
    selected
      ? `/api/procurement/traces/${encodeURIComponent(selected.poId)}`
      : null,
  );

  async function approve() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.post<PurchaseOrder>(
        `/api/purchase-orders/${encodeURIComponent(selected.poId)}/approve`,
        { note: note.trim() || undefined },
      );
      setApproveOpen(false);
      setNote('');
      setToast({
        message: `${selected.poId} sent. Supplier email delivered and delivery follow-up requested for ${date(selected.expectedDelivery)}.`,
        tone: 'good',
      });
      setSelectedId(null);
      pending.reload();
    } catch (cause) {
      setToast({
        message: cause instanceof Error ? cause.message : String(cause),
        tone: 'bad',
      });
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.post<PurchaseOrder>(
        `/api/purchase-orders/${encodeURIComponent(selected.poId)}/reject`,
        { reason: reason.trim() },
      );
      setRejectOpen(false);
      setReason('');
      setToast({ message: `${selected.poId} rejected and removed from the queue.`, tone: 'good' });
      setSelectedId(null);
      pending.reload();
    } catch (cause) {
      setToast({
        message: cause instanceof Error ? cause.message : String(cause),
        tone: 'bad',
      });
    } finally {
      setBusy(false);
    }
  }

  const loading = pending.loading && !pending.data;

  async function rebuildAll() {
    setRebuildingAll(true);
    try {
      const result = await api.post<{ updated: string[] }>(
        '/api/agent/rebuild-options',
        {},
      );
      setToast({
        message:
          result.updated.length > 0
            ? `${result.updated.length} draft(s) now have both plans. The comparison board is open.`
            : 'Every draft already had both plans, so nothing was rebuilt. The comparison board is open.',
        tone: 'good',
      });
      pending.reload();
      // The board is the point of the button. It opens every time, even when
      // the repair found nothing to do, so the click always shows the plans.
      setCompareIds([]);
    } catch (cause) {
      setToast({
        message:
          cause instanceof Error ? cause.message : 'Comparison build failed',
        tone: 'bad',
      });
    } finally {
      setRebuildingAll(false);
    }
  }

  async function chooseAll(path: 'code' | 'ai') {
    if (orders.length === 0) return;
    setBulkBusy(path);
    try {
      let applied = 0;
      let skipped = 0;
      for (const order of orders) {
        try {
          await api.post<{ po: PurchaseOrder; budget: unknown }>(
            `/api/purchase-orders/${encodeURIComponent(order.poId)}/choose`,
            { path },
          );
          applied += 1;
        } catch {
          skipped += 1;
        }
      }
      setToast({
        message: `${applied} order(s) set to the ${
          path === 'ai' ? 'AI' : 'code'
        } plan${skipped ? `, ${skipped} kept their current plan` : ''}.`,
        tone: skipped ? 'bad' : 'good',
      });
      pending.reload();
      preview.reload();
      trace.reload();
    } finally {
      setBulkBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Human in the loop"
        title="Review queue"
        description="Every draft shows both plans side by side: the deterministic code plan and the AI plan, both guardrailed. Pick one, then approve. Approving is the only path to sending."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={rebuildAll}
              disabled={rebuildingAll || bulkBusy !== null || orders.length === 0}
              className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {rebuildingAll ? 'Building...' : 'Build comparisons'}
            </button>
            <button
              type="button"
              onClick={() => chooseAll('code')}
              disabled={bulkBusy !== null || orders.length === 0}
              className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {bulkBusy === 'code' ? 'Applying...' : 'Use code plan for all'}
            </button>
            <button
              type="button"
              onClick={() => chooseAll('ai')}
              disabled={bulkBusy !== null || orders.length === 0}
              className="rounded-lg border border-line bg-white px-3 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {bulkBusy === 'ai' ? 'Applying...' : 'Use AI plan for all'}
            </button>
            <RunAgentButton label="Scan again" />
          </div>
        }
      />

      {pending.error && <ErrorState message={pending.error} onRetry={pending.reload} />}

      {loading ? (
        <div className="grid gap-3 xl:grid-cols-[1fr_1.15fr]">
          <Skeleton className="h-[520px]" />
          <Skeleton className="h-[520px]" />
        </div>
      ) : pending.error && orders.length === 0 ? null : orders.length === 0 ? (
        <Card>
          <EmptyState
            icon="check"
            title="Queue is clear"
            description="No purchase orders are waiting for approval. Run the agent to scan the catalogue and draft new ones."
          />
          <div className="flex justify-center border-t border-line px-5 py-5">
            <RunAgentButton label="Run the agent" />
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 xl:grid-cols-[0.9fr_1.25fr]">
          <Card className="h-fit">
            <SectionHeader
              title={`Waiting for approval (${orders.length})`}
              subtitle={`${etb(orders.reduce((sum, po) => sum + po.totalEtb, 0))} total exposure`}
              action={
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Compare all drafts
                </button>
              }
            />
            <div className="max-h-[calc(100vh-270px)] divide-y divide-line overflow-y-auto">
              {orders.map((po) => {
                const active = po.poId === selectedId;
                return (
                  <div key={po.poId} className="flex items-stretch">
                    <button
                      type="button"
                      onClick={() => setSelectedId(po.poId)}
                      className={`min-w-0 flex-1 px-5 py-3.5 text-left transition ${
                        active ? 'bg-emerald-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-ink">
                            {po.skuName}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                            {po.poId} - {po.sku}
                          </p>
                        </div>
                        <PriorityBadge priority={po.priority} />
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                        <span>
                          {number(po.quantity)} units - {etb(po.totalEtb)}
                        </span>
                        <span className="flex items-center gap-1">
                          due {date(po.expectedDelivery)}
                          <Icon
                            name="chevron"
                            className={`h-3 w-3 transition ${active ? 'text-emerald-600' : 'text-slate-300'}`}
                          />
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompareIds([po.poId])}
                      title={`Compare the code and AI plans for ${po.poId}`}
                      className="shrink-0 border-l border-line px-3 text-[10px] font-semibold text-slate-500 transition hover:bg-slate-50 hover:text-emerald-700"
                    >
                      Compare
                    </button>
                  </div>
                );
              })}
            </div>
          </Card>

          {selected && (
            <div className="space-y-3">
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-ink">{selected.skuName}</h2>
                      <OrderStatusBadge status={selected.status} />
                    </div>
                    <p className="mt-1 font-mono text-[10px] text-slate-400">
                      {selected.poId} - {selected.sku}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="num text-[22px] font-semibold leading-none text-ink">
                      {etb(selected.totalEtb)}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-400">
                      {number(selected.quantity)} x {etb(selected.unitCostEtb)}
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 p-5 sm:grid-cols-2">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Supplier
                    </p>
                    <p className="mt-1 text-[13px] font-medium">{selected.supplierName}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                      {selected.supplierId}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Expected delivery
                    </p>
                    <p className="mt-1 text-[13px] font-medium">
                      {date(selected.expectedDelivery)}
                    </p>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      Calendar follow-up on approval
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Current cover
                    </p>
                    <p className="mt-1 text-[13px] font-medium">
                      {inventory.data ? (
                        <>
                          {cover(inventory.data.daysOfCover)} days
                          <span className="ml-1 text-[11px] font-normal text-slate-400">
                            vs {inventory.data.leadTimeDays}d lead
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-400">loading</span>
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Guardrails
                    </p>
                    <p className="mt-1 flex items-center gap-1 text-[13px] font-medium text-emerald-700">
                      <Icon name="shield" className="h-3.5 w-3.5" />
                      MOQ, packs, ceiling applied
                    </p>
                  </div>
                </div>

                <div className="mx-5 mb-5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <Icon name="spark" className="h-3 w-3 text-emerald-600" />
                    Agent rationale
                  </p>
                  <p className="mt-1.5 text-[12px] leading-relaxed text-slate-700">
                    {selected.rationale}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => setCompareIds([selected.poId])}
                    className="mr-auto rounded-lg border border-line bg-white px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Compare plans
                  </button>
                  <button
                    type="button"
                    onClick={() => setRejectOpen(true)}
                    className="rounded-lg border border-line bg-white px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => setApproveOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400"
                  >
                    <Icon name="check" className="h-3.5 w-3.5" />
                    Approve and send
                  </button>
                </div>
              </Card>

              <DecisionCompare
                po={selected}
                onRebuilt={() => pending.reload()}
                onChosen={(updated) => {
                  const plan =
                    updated.chosenPath === 'code'
                      ? 'code'
                      : updated.chosenPath === 'ai-retry'
                        ? 'revised AI'
                        : 'AI';
                  setToast({
                    message: `${updated.poId} now uses the ${plan} plan.`,
                    tone: 'good',
                  });
                  pending.reload();
                  preview.reload();
                  trace.reload();
                }}
                onRevised={(updated, model) => {
                  setToast({
                    message: `${updated.poId}: ${model} was asked again. Its answer is now the third plan; nothing is chosen or sent.`,
                    tone: 'good',
                  });
                  pending.reload();
                  preview.reload();
                  trace.reload();
                }}
              />

              <Card>
                <SectionHeader
                  title="Supplier email"
                  subtitle="Exactly what approval will send"
                  action={
                    <span className="rounded-full border border-line bg-slate-50 px-2 py-1 text-[10px] text-slate-500">
                      Resend
                    </span>
                  }
                />
                {preview.loading ? (
                  <div className="space-y-2 p-5">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-24" />
                  </div>
                ) : preview.error ? (
                  <p className="p-5 text-[12px] text-rose-600">{preview.error}</p>
                ) : preview.data ? (
                  <div className="p-5">
                    {preview.data.redirected && (
                      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                        <span className="font-semibold">Test-mode redirect.</span> Intended
                        recipient <span className="font-mono">{preview.data.intendedTo}</span>,
                        delivered to <span className="font-mono">{preview.data.deliveredTo}</span>.
                      </div>
                    )}
                    <div className="rounded-xl border border-line">
                      <div className="border-b border-line px-3.5 py-2.5 text-[11px] text-slate-500">
                        <span className="text-slate-400">To</span>{' '}
                        <span className="font-mono">{preview.data.deliveredTo}</span>
                      </div>
                      <div className="border-b border-line px-3.5 py-2.5 text-[12px] font-semibold text-ink">
                        {preview.data.subject}
                      </div>
                      <pre className="whitespace-pre-wrap px-3.5 py-3 font-sans text-[12px] leading-relaxed text-slate-700">
                        {preview.data.body}
                      </pre>
                    </div>
                  </div>
                ) : null}
              </Card>

              {trace.data ? (
                <DecisionTracePanel
                  key={`${selected.poId}:${selected.chosenPath ?? 'none'}`}
                  trace={trace.data.trace}
                  aiTrace={trace.data.aiTrace ?? null}
                  initialPath={selected.chosenPath === 'code' ? 'code' : 'ai'}
                />
              ) : trace.loading ? (
                <Skeleton className="h-64" />
              ) : null}
            </div>
          )}
        </div>
      )}

      {approveOpen && selected && (
        <Modal
          title="Approve and send to supplier"
          subtitle={`${selected.poId} - ${number(selected.quantity)} x ${selected.skuName}`}
          onClose={() => setApproveOpen(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setApproveOpen(false)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={approve}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-[12px] font-semibold text-[#062219] hover:bg-emerald-400 disabled:opacity-60"
              >
                {busy ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="mail" className="h-3.5 w-3.5" />}
                {busy ? 'Sending...' : 'Send supplier email'}
              </button>
            </>
          }
        >
          <div className="space-y-4 p-5">
            {preview.data?.redirected && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800">
                <p className="font-semibold">Delivery is redirected in test mode</p>
                <p className="mt-1">
                  The supplier address is{' '}
                  <span className="font-mono">{preview.data.intendedTo}</span>. Resend's
                  shared sender only delivers to the account owner, so this message goes
                  to <span className="font-mono">{preview.data.deliveredTo}</span>.
                </p>
              </div>
            )}

            <div className="rounded-xl border border-line">
              <div className="border-b border-line px-3.5 py-2.5 text-[11px] text-slate-500">
                To: <span className="font-mono">{preview.data?.deliveredTo ?? 'loading...'}</span>
              </div>
              {preview.loading && !preview.data ? (
                <div className="space-y-2 p-3.5">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-20" />
                </div>
              ) : (
                <>
                  <div className="border-b border-line px-3.5 py-2.5 text-[12px] font-semibold">
                    {preview.data?.subject}
                  </div>
                  <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap px-3.5 py-3 font-sans text-[12px] leading-relaxed text-slate-700">
                    {preview.data?.body}
                  </pre>
                </>
              )}
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-600" htmlFor="approval-note">
                Approval note (optional)
              </label>
              <textarea
                id="approval-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={500}
                rows={2}
                placeholder="e.g. Confirmed with supplier by phone"
                className="mt-1.5 w-full resize-none rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-emerald-400"
              />
            </div>

            <p className="text-[11px] leading-relaxed text-slate-500">
              Approving sends the email through Resend, marks the order sent, books a
              delivery follow-up on the calendar and writes to the activity log.
            </p>
          </div>
        </Modal>
      )}

      {compareIds !== null && (
        <PlanCompareBoard
          orders={orders}
          ids={compareIds.length > 0 ? compareIds : null}
          onClose={() => setCompareIds(null)}
        />
      )}

      {rejectOpen && selected && (
        <Modal
          title="Reject purchase order"
          subtitle={`${selected.poId} - this draft will not be sent`}
          width="max-w-lg"
          onClose={() => setRejectOpen(false)}
          footer={
            <>
              <button
                type="button"
                onClick={() => setRejectOpen(false)}
                className="rounded-lg border border-line px-3.5 py-2 text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={reject}
                disabled={busy || reason.trim().length < 3}
                className="rounded-lg bg-rose-600 px-4 py-2 text-[12px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {busy ? 'Rejecting...' : 'Reject draft'}
              </button>
            </>
          }
        >
          <div className="p-5">
            <label className="text-[11px] font-semibold text-slate-600" htmlFor="reject-reason">
              Reason (required)
            </label>
            <textarea
              id="reject-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              minLength={3}
              maxLength={500}
              placeholder="e.g. Existing stock is higher than the sheet shows"
              className="mt-1.5 w-full resize-none rounded-lg border border-line px-3 py-2 text-[12px] outline-none focus:border-rose-400"
            />
            <p className="mt-2 text-[11px] text-slate-500">
              The reason is written to the activity log. Nothing is sent.
            </p>
          </div>
        </Modal>
      )}

      {toast && (
        <Toast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />
      )}

      <p className="mt-5 text-center text-[11px] text-slate-400">
        Looking for a sent order?{' '}
        <Link href="/orders" className="font-semibold text-emerald-700">
          Open purchase orders
        </Link>
      </p>
    </>
  );
}
