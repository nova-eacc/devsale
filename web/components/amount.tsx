'use client';

import { usePrice } from '@/lib/api/hooks';
import type { Money } from '@/lib/api/types';
import { approxUsd, sol, solShort } from '@/lib/format';

/** The current SOL price in dollars, or null before it loads. */
export function useSolUsd(): number | null {
  return usePrice().data?.usd ?? null;
}

/** Dollars for lamports at the current SOL price; falls back to the server's own figure, then to null. */
export function usdFor(lamports: bigint | string | number, price: number | null, fallback: number | null = null): number | null {
  if (price) return (Number(lamports) / 1e9) * price;
  return fallback;
}

/** A dollar estimate line under a SOL figure. Renders nothing while no price is known. */
export function Approx({ lamports, fallback = null }: { lamports: bigint | string | number; fallback?: number | null }) {
  const price = useSolUsd();
  const text = approxUsd(usdFor(lamports, price, fallback));
  return text ? <small className="approx">{text}</small> : null;
}

/**
 * A money figure in SOL, the main unit, with its dollar estimate beneath.
 * A lock's worth comes from a dollar price, so its lamports are 0 until a SOL price is known: it shows "—" then.
 */
export function Amt({ m, short = false }: { m: Money | null | undefined; short?: boolean }) {
  if (!m || (m.lamports === '0' && m.usd)) return <b>—</b>;
  return (
    <>
      <b>{short ? solShort(m.lamports) : sol(m.lamports)}</b>
      <Approx lamports={m.lamports} fallback={m.usd} />
    </>
  );
}
