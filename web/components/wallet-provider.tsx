'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { env } from '@/lib/env';
import type { WalletSession } from '@/lib/wallet/types';

type Ctx = {
  session: WalletSession | null;
  connecting: boolean;
  error: string | null;
  connect: () => void;
  disconnect: () => void;
};

const WalletCtx = createContext<Ctx>({ session: null, connecting: false, error: null, connect: () => {}, disconnect: () => {} });
export const useWallet = () => useContext(WalletCtx);

const isE2eHost = () => env.e2e && typeof location !== 'undefined' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<WalletSession | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kitRef = useRef<Awaited<ReturnType<typeof import('@/lib/wallet/appkit').getAppKit>> | null>(null);
  const e2e = useRef(false);
  const e2eReady = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    e2e.current = isE2eHost();
    if (e2e.current) {
      e2eReady.current = import('@/lib/wallet/e2e-wallet').then((m) => m.registerE2eWallet());
      return;
    }
    if (!env.reownProjectId) return;
    let off: (() => void) | undefined;
    let cancelled = false;
    import('@/lib/wallet/appkit').then(async (m) => {
      const kit = await m.getAppKit();
      if (cancelled) return;
      kitRef.current = kit;
      off = kit.subscribeAccount((a) => {
        setConnecting(false);
        setSession(a.isConnected && a.address ? m.sessionFromAppKit(kit, a.address) : null);
      });
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, []);

  const connect = useCallback(() => {
    setError(null);
    if (e2e.current) {
      setConnecting(true);
      Promise.all([import('@/lib/wallet/standard'), import('@/lib/wallet/e2e-wallet'), e2eReady.current])
        .then(async ([std, e]) => {
          const w = std.findWallet(e.E2E_WALLET_NAME);
          if (!w) throw new Error('test wallet is not registered');
          setSession(await std.sessionFromStandard(w));
        })
        .catch((err: Error) => setError(err.message))
        .finally(() => setConnecting(false));
      return;
    }
    if (!env.reownProjectId) {
      setError('wallet connection is not configured on this site yet.');
      return;
    }
    // The modal is created ahead of time; opening it must stay inside the tap.
    if (kitRef.current) void kitRef.current.open();
    else setError('the wallet modal is still loading, try again in a moment.');
  }, []);

  const disconnect = useCallback(() => {
    if (e2e.current) setSession(null);
    else void kitRef.current?.disconnect();
  }, []);

  const value = useMemo(() => ({ session, connecting, error, connect, disconnect }), [session, connecting, error, connect, disconnect]);
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}
