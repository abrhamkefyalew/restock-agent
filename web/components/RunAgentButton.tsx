'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import type { RunResult } from '@/lib/types';
import { Icon } from './Icon';
import { Spinner } from './ui';

export function RunAgentButton({
  label = 'Run agent',
  className = '',
  compact = false,
}: {
  label?: string;
  className?: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<RunResult>('/api/agent/run', {});
      if (result.run.posDrafted === 0) {
        router.push(`/runs/${encodeURIComponent(result.run.runId)}`);
      } else {
        router.push(`/review?run=${encodeURIComponent(result.run.runId)}`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  }

  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className={`inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-[13px] font-semibold text-[#062219] shadow-sm transition hover:bg-emerald-400 disabled:cursor-wait disabled:opacity-70 ${
          compact ? 'px-3 py-2 text-xs' : ''
        }`}
      >
        {busy ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="play" className="h-3.5 w-3.5" />}
        {busy ? 'Scanning catalogue...' : label}
      </button>
      {error && (
        <p className="absolute right-0 top-full z-30 mt-2 w-72 rounded-lg border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-700 shadow-lg">
          {error}
        </p>
      )}
    </div>
  );
}
