'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Entry = { data: unknown; at: number };
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();

/** Marks cached results stale (by key prefix) and wakes every mounted query. */
export function invalidate(prefix = '') {
  for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k);
  listeners.forEach((l) => l());
}

/**
 * The indexer sees a confirmed transaction a few seconds after the wallet does, so a refresh
 * right after a send can still read the old state. This refreshes now and twice more after it.
 */
export function invalidateSoon(...prefixes: string[]) {
  const run = () => prefixes.forEach((p) => invalidate(p));
  run();
  setTimeout(run, 2_500);
  setTimeout(run, 6_000);
}

export type Query<T> = { data: T | undefined; error: Error | null; loading: boolean; refetch: () => void };

/**
 * A small keyed fetcher: shows the last result while it refreshes, polls on an interval, refetches on invalidate.
 * `initial` is data the server already read for this render: it shows until the first fetch lands, and it is never
 * put in the shared cache, so one visitor's server read can't leak into another's.
 */
export function useQuery<T>(key: string | null, fn: () => Promise<T>, opts: { refreshMs?: number; keepPrevious?: boolean; initial?: T } = {}): Query<T> {
  const [, bump] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  const [previous, setPrevious] = useState<T | undefined>(undefined);
  const fnRef = useRef(fn);
  const keyRef = useRef(key);
  useEffect(() => {
    fnRef.current = fn;
    keyRef.current = key;
  });

  const run = useCallback(() => {
    const k = keyRef.current;
    if (!k) return;
    fnRef
      .current()
      .then((data) => {
        if (keyRef.current !== k) return;
        cache.set(k, { data, at: Date.now() });
        setError(null);
        bump((n) => n + 1);
      })
      .catch((e: Error) => {
        if (keyRef.current === k) setError(e);
      });
  }, []);

  useEffect(() => {
    if (!key) return;
    if (!cache.has(key)) run();
    const l = () => {
      if (!cache.has(key)) run();
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [key, run]);

  useEffect(() => {
    if (!key || !opts.refreshMs) return;
    const t = setInterval(run, opts.refreshMs);
    return () => clearInterval(t);
  }, [key, opts.refreshMs, run]);

  const entry = key ? cache.get(key) : undefined;
  const current = entry?.data as T | undefined;
  useEffect(() => {
    if (current !== undefined) setPrevious(current);
  }, [current]);
  const seeded = opts.initial !== undefined;
  const data = entry ? current : seeded ? opts.initial : opts.keepPrevious ? previous : undefined;
  return { data, error, loading: !!key && !entry && !seeded, refetch: run };
}
