'use client';

import { useEffect } from 'react';
import { Icon } from './Icon';

export function Toast({
  message,
  tone = 'good',
  onClose,
}: {
  message: string;
  tone?: 'good' | 'bad' | 'info';
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onClose, 6000);
    return () => clearTimeout(timer);
  }, [message, onClose]);

  const tones = {
    good: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    bad: 'border-rose-200 bg-rose-50 text-rose-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
  };
  const icons = { good: 'check', bad: 'alert', info: 'spark' } as const;

  return (
    <div className="fixed bottom-5 left-1/2 z-[60] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 sm:left-auto sm:right-6 sm:translate-x-0">
      <div
        className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[12px] shadow-lg ${tones[tone]}`}
      >
        <Icon name={icons[tone]} className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="flex-1 leading-relaxed">{message}</p>
        <button type="button" onClick={onClose} aria-label="Dismiss" className="opacity-60">
          <Icon name="x" className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
