import type { Store } from './db.js';
import { DAY, HOUR, windows, type FeeWindows } from './fees.js';

export function feeWindows(store: Store, mint: string, now: number): FeeWindows {
  const rows = store.feeHours(mint, Math.floor((now - 32 * DAY) / HOUR));
  return windows(rows, store.feeTotals(mint).fee, now);
}

export interface SyncInfo {
  state: 'pending' | 'syncing' | 'ready';
  window30dComplete: boolean;
  allTimeComplete: boolean;
  allTimePartialSince: number | null;
  coveredSince: number | null;
  trades: number;
}

export function syncInfo(store: Store, mint: string, now: number): SyncInfo {
  const cursors = store.feeCursors(mint).filter((c) => c.newestSig !== null);
  const curve = cursors.find((c) => c.source === 'curve');
  const covers = (c: { done: boolean; oldestTs: number | null }) => c.done || (c.oldestTs !== null && c.oldestTs <= now - 30 * DAY);
  const window30dComplete = !!curve && cursors.every(covers);
  const allTimeComplete = !!curve && cursors.every((c) => c.done && c.partialSince === null);
  const partials = cursors.map((c) => c.partialSince).filter((x): x is number => x !== null);
  const oldest = cursors.map((c) => c.oldestTs).filter((x): x is number => x !== null);
  return {
    state: !curve ? 'pending' : window30dComplete && cursors.every((c) => c.done) ? 'ready' : 'syncing',
    window30dComplete,
    allTimeComplete,
    allTimePartialSince: partials.length ? Math.max(...partials) : null,
    coveredSince: oldest.length ? Math.min(...oldest) : null,
    trades: store.feeTotals(mint).trades,
  };
}
