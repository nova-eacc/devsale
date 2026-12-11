import type { SendError } from './errors';

/**
 * The send flow as a pure state machine.
 *
 * ready is the only state in which a tap may call the wallet, and the tap must not await any
 * network call first: everything the wallet needs (fresh blockhash, simulation) is prepared
 * before the tap and refreshed on a timer.
 */
export type PreparedLike = { preparedAt: number; lastValidBlockHeight: number };

export type SendState<P extends PreparedLike = PreparedLike> =
  | { phase: 'idle'; reason?: string }
  | { phase: 'preparing'; stale?: P }
  | { phase: 'ready'; prepared: P }
  | { phase: 'signing'; prepared: P }
  | { phase: 'confirming'; signature: string }
  | { phase: 'done'; signature: string }
  | { phase: 'failed'; error: SendError; refresh: boolean };

export type SendEvent<P extends PreparedLike = PreparedLike> =
  | { type: 'inputs-invalid'; reason?: string }
  | { type: 'prepare-start' }
  | { type: 'prepared'; prepared: P }
  | { type: 'prepare-failed'; error: SendError }
  | { type: 'tap' }
  | { type: 'sent'; signature: string }
  | { type: 'confirmed' }
  | { type: 'failed'; error: SendError }
  | { type: 'reset' };

export const BLOCKHASH_MAX_AGE_MS = 45_000;
export const REFRESH_INTERVAL_MS = 20_000;

export const isFresh = (p: PreparedLike, now: number) => now - p.preparedAt < BLOCKHASH_MAX_AGE_MS;

export function reduce<P extends PreparedLike>(state: SendState<P>, ev: SendEvent<P>): SendState<P> {
  switch (ev.type) {
    case 'inputs-invalid':
      return state.phase === 'signing' || state.phase === 'confirming' || state.phase === 'done' ? state : { phase: 'idle', reason: ev.reason };
    case 'prepare-start':
      if (state.phase === 'signing' || state.phase === 'confirming' || state.phase === 'done') return state;
      if (state.phase === 'ready') return state;
      return { phase: 'preparing' };
    case 'prepared':
      if (state.phase === 'signing' || state.phase === 'confirming' || state.phase === 'done') return state;
      return { phase: 'ready', prepared: ev.prepared };
    case 'prepare-failed':
      if (state.phase === 'signing' || state.phase === 'confirming' || state.phase === 'done') return state;
      return { phase: 'failed', error: ev.error, refresh: false };
    case 'tap':
      return state.phase === 'ready' ? { phase: 'signing', prepared: state.prepared } : state;
    case 'sent':
      return state.phase === 'signing' ? { phase: 'confirming', signature: ev.signature } : state;
    case 'confirmed':
      return state.phase === 'confirming' ? { phase: 'done', signature: state.signature } : state;
    case 'failed':
      return state.phase === 'signing' || state.phase === 'confirming'
        ? { phase: 'failed', error: ev.error, refresh: ev.error.kind === 'expired' }
        : state;
    case 'reset':
      return { phase: 'idle' };
  }
}

export const canTap = (s: SendState, now: number): boolean => s.phase === 'ready' && isFresh(s.prepared, now);
export const isBusy = (s: SendState): boolean => s.phase === 'signing' || s.phase === 'confirming';

export function buttonLabel(s: SendState, now: number, idle: string): string {
  switch (s.phase) {
    case 'idle':
      return idle;
    case 'preparing':
      return 'preparing…';
    case 'ready':
      return isFresh(s.prepared, now) ? idle : 'refreshing…';
    case 'signing':
      return 'confirm in your wallet…';
    case 'confirming':
      return 'confirming…';
    case 'done':
      return 'done';
    case 'failed':
      return idle;
  }
}
