'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './api';

const RETRIES = 2;
const RETRY_BASE_MS = 400;

function shouldRetry(cause: unknown): boolean {
  // Network failures reject without an ApiError; retry those and server errors.
  if (cause instanceof ApiError) return cause.status >= 500;
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    async function run() {
      for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
        try {
          const result = await api.get<T>(path as string);
          if (cancelled) return;
          setData(result);
          setError(null);
          setLoading(false);
          return;
        } catch (cause) {
          if (cancelled) return;
          if (attempt < RETRIES && shouldRetry(cause)) {
            await sleep(RETRY_BASE_MS * (attempt + 1));
            continue;
          }
          setError(cause instanceof Error ? cause.message : String(cause));
          setLoading(false);
          return;
        }
      }
    }

    void run();

    return () => {
      cancelled = true;
    };
  }, [path, version]);

  return { data, error, loading, reload };
}
