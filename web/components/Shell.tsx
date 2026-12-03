'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from './Icon';
import { useApi } from '@/lib/use-api';
import type { Health } from '@/lib/types';

const nav = [
  { href: '/', label: 'Dashboard', icon: 'dashboard' as const },
  { href: '/procurement', label: 'Control tower', icon: 'shield' as const },
  { href: '/review', label: 'Review queue', icon: 'review' as const },
  { href: '/orders', label: 'Purchase orders', icon: 'orders' as const },
  { href: '/simulator', label: 'Scenario simulator', icon: 'spark' as const },
  { href: '/runs', label: 'Agent runs', icon: 'runs' as const },
  { href: '/settings', label: 'Settings', icon: 'settings' as const },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    data: health,
    error: healthError,
    loading: healthLoading,
    reload: reloadHealth,
  } = useApi<Health>('/api/health');

  // Re-check the API so a transient restart cannot leave a stale "offline" badge.
  useEffect(() => {
    const timer = setInterval(reloadHealth, 20000);
    return () => clearInterval(timer);
  }, [reloadHealth]);

  const online = health?.status === 'ok';
  const checking = healthLoading && !health && !healthError;
  const dot = online ? 'bg-emerald-400' : checking ? 'bg-amber-400' : 'bg-rose-400';
  const ping = online
    ? 'animate-ping bg-emerald-400 opacity-60'
    : checking
      ? 'bg-amber-400'
      : 'bg-rose-400';
  const statusLabel = online ? 'Agent online' : checking ? 'Checking API...' : 'API unreachable';

  return (
    <div className="min-h-screen bg-[#f4f5f2]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col bg-[#0b1220] text-slate-300 lg:flex">
        <Link href="/" className="flex items-center gap-3 px-5 py-6">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-400 text-[#0b1220] shadow-[0_0_0_4px_rgba(52,211,153,0.12)]">
            <Icon name="box" className="h-5 w-5" />
          </span>
          <span>
            <span className="block text-sm font-semibold tracking-tight text-white">
              StockPilot
            </span>
            <span className="block text-[11px] text-slate-400">
              Inventory operations
            </span>
          </span>
        </Link>

        <nav className="mt-2 flex-1 space-y-1 px-3">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
            Workspace
          </p>
          {nav.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`group flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] transition ${
                  active
                    ? 'bg-white/10 text-white shadow-inner'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                }`}
              >
                <Icon
                  name={item.icon}
                  className={`h-[17px] w-[17px] ${
                    active ? 'text-emerald-300' : 'text-slate-500 group-hover:text-slate-300'
                  }`}
                />
                {item.label}
                {active && (
                  <span className="ml-auto h-1.5 w-1.5 rounded-full bg-emerald-400" />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="mx-3 mb-3 rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-300">
            <span
              className={`relative flex h-2 w-2 ${
                online || checking ? '' : 'opacity-60'
              }`}
            >
              <span
                className={`absolute inline-flex h-full w-full rounded-full ${ping}`}
              />
              <span className={`relative inline-flex h-2 w-2 rounded-full ${dot}`} />
            </span>
            {statusLabel}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Google Sheets is the database. Nothing is sent without approval.
          </p>
        </div>

        <div className="border-t border-white/10 px-5 py-4 text-[10px] uppercase tracking-widest text-slate-500">
          Level 1 build - Dec 2026
        </div>
      </aside>

      <div className="lg:pl-60">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-[#f4f5f2]/90 px-4 py-3 backdrop-blur lg:hidden">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#0b1220] text-emerald-300">
            <Icon name="box" className="h-4 w-4" />
          </span>
          <span className="text-sm font-semibold">StockPilot</span>
          <span
            className={`ml-auto h-2 w-2 rounded-full ${
              online ? 'bg-emerald-500' : checking ? 'bg-amber-500' : 'bg-rose-500'
            }`}
          />
        </div>

        <nav className="flex gap-1 overflow-x-auto border-b border-line bg-[#f4f5f2] px-3 py-2 lg:hidden">
          {nav.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium ${
                  active ? 'bg-[#0b1220] text-white' : 'text-slate-600'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <main className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
