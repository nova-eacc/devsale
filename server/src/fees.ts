import type { FeeConfig, FeeTier, ProgramEvent } from './programs.js';
import { SYSTEM, WSOL } from './programs.js';

export const BPS = 10_000n;
export const LAMPORTS_PER_SOL = 1_000_000_000n;

export interface FeeSample {
  source: 'curve' | 'amm';
  key: string;
  ts: number;
  creatorFee: bigint;
  volume: bigint;
}

export function feeSamples(events: ProgramEvent[], blockTime: number | null): FeeSample[] {
  const out: FeeSample[] = [];
  for (const e of events) {
    const d = e.data;
    const ts = Number(d.timestamp ?? blockTime ?? 0);
    if (!ts) continue;
    if (e.name === 'TradeEvent') {
      const quote = d.quote_mint as string | undefined;
      if (quote && quote !== SYSTEM && quote !== WSOL) continue;
      out.push({
        source: 'curve',
        key: d.mint,
        ts,
        creatorFee: d.creator_fee ?? 0n,
        volume: d.sol_amount ?? 0n,
      });
    } else if (e.name === 'BuyEvent') {
      out.push({ source: 'amm', key: d.pool, ts, creatorFee: d.coin_creator_fee ?? 0n, volume: d.quote_amount_in ?? 0n });
    } else if (e.name === 'SellEvent') {
      out.push({ source: 'amm', key: d.pool, ts, creatorFee: d.coin_creator_fee ?? 0n, volume: d.quote_amount_out ?? 0n });
    }
  }
  return out;
}

export function selectTier(tiers: FeeTier[], marketCapLamports: bigint): { tier: FeeTier; index: number } | null {
  if (tiers.length === 0) return null;
  let index = 0;
  tiers.forEach((t, i) => {
    if (marketCapLamports >= t.marketCapLamportsThreshold) index = i;
  });
  return { tier: tiers[index]!, index };
}

export function ammMarketCap(poolBase: bigint, poolQuote: bigint, virtualQuote: bigint, baseSupply: bigint): bigint {
  if (poolBase <= 0n) return 0n;
  const quote = poolQuote + virtualQuote;
  return quote <= 0n ? 0n : (quote * baseSupply) / poolBase;
}

export interface CreatorRate {
  stage: 'curve' | 'grad';
  creatorFeeBps: number;
  marketCapLamports: bigint | null;
  tierIndex: number | null;
}

export function curveRate(config: FeeConfig): CreatorRate {
  return { stage: 'curve', creatorFeeBps: Number(config.flatCreatorFeeBps), marketCapLamports: null, tierIndex: null };
}

export function gradRate(config: FeeConfig, marketCapLamports: bigint): CreatorRate {
  const picked = selectTier(config.tiers, marketCapLamports);
  return {
    stage: 'grad',
    creatorFeeBps: picked ? Number(picked.tier.creatorFeeBps) : 0,
    marketCapLamports,
    tierIndex: picked ? picked.index : null,
  };
}

export const shareOf = (total: bigint, shareBps: number): bigint => (total * BigInt(shareBps)) / BPS;

export const buyerRateBps = (creatorFeeBps: number, shareBps: number): number =>
  (creatorFeeBps * shareBps) / 10_000;

export const lamportsToUsd = (lamports: bigint, solUsd: number): number =>
  Math.round((Number(lamports) / 1e9) * solUsd * 100) / 100;

export const DAY = 86_400;
export const HOUR = 3_600;
export const dayStart = (ts: number) => Math.floor(ts / DAY) * DAY;
export const dayKey = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);

export interface HourRow {
  hour: number;
  fee: bigint;
}

export interface FeeWindows {
  history: { day: string; ts: number; fee: bigint }[];
  d1: bigint;
  d30: bigint;
  all: bigint;
}

export function windows(rows: HourRow[], allTime: bigint, now: number, days = 30): FeeWindows {
  const today = dayStart(now);
  const buckets = new Map<number, bigint>();
  let d1 = 0n;
  const nowHour = Math.floor(now / HOUR);
  for (const r of rows) {
    const d = dayStart(r.hour * HOUR);
    buckets.set(d, (buckets.get(d) ?? 0n) + r.fee);
    if (r.hour > nowHour - 24) d1 += r.fee;
  }
  const history = Array.from({ length: days }, (_, i) => {
    const ts = today - (days - 1 - i) * DAY;
    return { day: dayKey(ts), ts, fee: buckets.get(ts) ?? 0n };
  });
  const d30 = history.reduce((a, h) => a + h.fee, 0n);
  return { history, d1, d30, all: allTime };
}
