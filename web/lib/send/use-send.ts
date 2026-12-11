'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TransactionInstruction } from '@solana/web3.js';
import { getRpc, type ChainRpc } from '../chain/rpc';
import type { WalletSession } from '../wallet/types';
import { SendError, classifyError } from './errors';
import { REFRESH_INTERVAL_MS, canTap, reduce, type SendEvent, type SendState } from './machine';
import { confirm, prepare, type Prepared } from './prepare';
import { tapToSend } from './tap';

export type Builder = () => Promise<TransactionInstruction[]> | TransactionInstruction[];

type Options = {
  wallet: WalletSession | null;
  /** Null while the inputs are not valid; a change of `key` re-prepares the transaction. */
  build: Builder | null;
  key: string;
  idleReason?: string;
  onDone?: (signature: string) => void;
};

/**
 * Prepares a transaction ahead of the tap (fresh blockhash, simulation), keeps it fresh on a
 * timer, and sends it from a tap handler that does no awaited work before the wallet call.
 */
export function useSend({ wallet, build, key, idleReason, onDone }: Options) {
  const [state, setState] = useState<SendState<Prepared>>({ phase: 'idle' });
  const [lastError, setLastError] = useState<SendError | null>(null);
  const stateRef = useRef(state);
  const rpcRef = useRef<ChainRpc | null>(null);
  const walletRef = useRef(wallet);
  const buildRef = useRef(build);
  const doneRef = useRef(onDone);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    walletRef.current = wallet;
    buildRef.current = build;
    doneRef.current = onDone;
  });

  const dispatch = useCallback((ev: SendEvent<Prepared>) => {
    stateRef.current = reduce(stateRef.current, ev);
    setState(stateRef.current);
  }, []);

  const run = useCallback(
    async (silent: boolean) => {
      const w = walletRef.current;
      const b = buildRef.current;
      if (!w || !b) {
        dispatch({ type: 'inputs-invalid', reason: !w ? 'connect a wallet first' : idleReason });
        return;
      }
      const mine = ++epoch.current;
      if (!silent) dispatch({ type: 'prepare-start' });
      try {
        const rpc = (rpcRef.current ??= await getRpc());
        const ixs = await b();
        const prepared = await prepare(rpc, w.publicKey, ixs);
        if (mine === epoch.current) dispatch({ type: 'prepared', prepared });
      } catch (e) {
        if (mine === epoch.current) dispatch({ type: 'prepare-failed', error: classifyError(e) });
      }
    },
    [dispatch, idleReason],
  );

  const hasBuilder = build !== null;
  const address = wallet?.address;
  useEffect(() => {
    setLastError(null);
    if (stateRef.current.phase === 'done') dispatch({ type: 'reset' });
    const t = setTimeout(() => void run(false), 250);
    const iv = setInterval(() => {
      const p = stateRef.current.phase;
      if (p === 'ready' || p === 'failed' || p === 'preparing') void run(true);
    }, REFRESH_INTERVAL_MS);
    const vis = () => {
      if (document.visibilityState === 'visible') void run(true);
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearTimeout(t);
      clearInterval(iv);
      document.removeEventListener('visibilitychange', vis);
      // eslint-disable-next-line react-hooks/exhaustive-deps
      epoch.current++;
    };
  }, [key, address, hasBuilder, run, dispatch]);

  /** Must be called straight from the click handler. Everything it needs is already prepared. */
  const tap = useCallback(() => {
    const s = stateRef.current;
    const w = walletRef.current;
    const rpc = rpcRef.current;
    if (!w || !rpc || s.phase !== 'ready' || !canTap(s, Date.now())) return;
    const { prepared } = s;
    const sending = tapToSend(w, rpc, prepared.tx);
    setLastError(null);
    dispatch({ type: 'tap' });
    sending
      .then(async (signature) => {
        dispatch({ type: 'sent', signature });
        await confirm(rpc, signature, prepared.lastValidBlockHeight);
        dispatch({ type: 'confirmed' });
        doneRef.current?.(signature);
      })
      .catch((e) => {
        const err = classifyError(e);
        setLastError(err);
        dispatch({ type: 'failed', error: err });
        void run(false);
      });
  }, [dispatch, run]);

  const reset = useCallback(() => {
    dispatch({ type: 'reset' });
    setLastError(null);
    void run(false);
  }, [dispatch, run]);

  const prepError = state.phase === 'failed' ? state.error : null;
  return { state, tap, reset, error: lastError ?? prepError };
}
