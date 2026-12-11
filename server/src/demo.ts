import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { DAY, HOUR, buyerRateBps, shareOf, windows, type HourRow } from './fees.js';
import { money, type PublicListing, type PublicLock } from './views.js';
import type { ListingView, Money } from './query.js';

/**
 * Demo listings: sample entries that show a new visitor what a listing looks like while the market
 * is still empty. Every one carries `demo: true`, sorts after every real listing, takes no bids
 * and never counts in the stats. They retire for good once DEMO_UNTIL_REAL real listings are open.
 */
export const DEMO_UNTIL_REAL = 5;

/** A stable, valid-looking address per label, derived from a hash so it never names a real account on purpose. */
const key = (label: string) => new PublicKey(createHash('sha256').update(`devsale demo ${label}`).digest()).toBase58();

interface FeeSeed {
  kind: 'fee';
  id: string;
  symbol: string;
  name: string;
  stage: 'curve' | 'grad';
  shareBps: number;
  creatorFeeBps: number;
  /** Average fee per hour for the whole coin, in lamports. */
  hourly: number;
  ageHours: number;
  bids: number[];
}

interface LockSeed {
  kind: 'lock';
  id: string;
  symbol: string;
  name: string;
  tokens: number;
  worthUsd: number;
  unlockInDays: number;
  ageHours: number;
  bids: number[];
}

const SEEDS: (FeeSeed | LockSeed)[] = [
  { kind: 'fee', id: 'frog', symbol: 'DEMOFROG', name: 'demo frog', stage: 'grad', shareBps: 5000, creatorFeeBps: 30, hourly: 9_000_000, ageHours: 3, bids: [1.8, 1.45, 1.2, 0.9] },
  { kind: 'fee', id: 'cat', symbol: 'DEMOCAT', name: 'demo cat', stage: 'grad', shareBps: 10000, creatorFeeBps: 30, hourly: 2_600_000, ageHours: 9, bids: [0.95, 0.7] },
  { kind: 'lock', id: 'otter', symbol: 'DEMOOTTER', name: 'demo otter', tokens: 18_500_000, worthUsd: 4_200, unlockInDays: 64, ageHours: 14, bids: [9.5, 7.25, 6] },
  { kind: 'fee', id: 'moth', symbol: 'DEMOMOTH', name: 'demo moth', stage: 'curve', shareBps: 7000, creatorFeeBps: 95, hourly: 1_100_000, ageHours: 22, bids: [0.32] },
  { kind: 'fee', id: 'duck', symbol: 'DEMODUCK', name: 'demo duck', stage: 'grad', shareBps: 2500, creatorFeeBps: 5, hourly: 21_000_000, ageHours: 31, bids: [] },
  { kind: 'lock', id: 'snail', symbol: 'DEMOSNAIL', name: 'demo snail', tokens: 6_000_000, worthUsd: 950, unlockInDays: 180, ageHours: 40, bids: [1.5] },
];

const LAMPORTS = 1_000_000_000;
const sol = (n: number) => BigInt(Math.round(n * LAMPORTS));

/** Hourly fees for the last 32 days with a daily rhythm and a slow drift; deterministic per seed. */
function hours(s: FeeSeed, now: number): HourRow[] {
  const nowHour = Math.floor(now / HOUR);
  const salt = s.id.length;
  return Array.from({ length: 32 * 24 }, (_, i) => {
    const hour = nowHour - i;
    const wave = 1 + 0.45 * Math.sin((hour + salt * 5) / 3.8) + 0.25 * Math.sin((hour + salt) / 41);
    return { hour, fee: BigInt(Math.max(0, Math.round(s.hourly * wave))) };
  });
}

export interface DemoEntry {
  pub: PublicListing & { demo: true };
  view: ListingView;
  detail: (solUsd: number | null) => Record<string, unknown>;
}

function feeEntry(s: FeeSeed, solUsd: number | null, now: number): DemoEntry {
  const asset = key(`mint ${s.id}`);
  const createdAt = now - s.ageHours * HOUR;
  const rows = hours(s, now);
  const allTime = rows.reduce((a, r) => a + r.fee, 0n) * 3n;
  const w = windows(rows, allTime, now);
  const earned = shareOf(w.d30, s.shareBps);
  const bids = s.bids.map((b) => sol(b));
  const pub: DemoEntry['pub'] = {
    kind: 'fee',
    asset,
    listing: key(`listing ${s.id}`),
    seller: key(`seller ${s.id}`),
    shareBps: s.shareBps,
    createdAt,
    name: s.name,
    symbol: s.symbol,
    uri: null,
    stage: s.stage,
    earned30d: money(earned, solUsd),
    earned30dComplete: true,
    creatorFeeBps: s.creatorFeeBps,
    ratePerTradeBps: buyerRateBps(s.creatorFeeBps, s.shareBps),
    lock: null,
    bids: { count: bids.length, highest: bids.length ? money(bids[0]!, solUsd) : null },
    demo: true,
  };
  const view: ListingView = {
    kind: 'fee', asset, name: s.name, symbol: s.symbol, stage: s.stage, createdAt, earned, earnedUsd: pub.earned30d?.usd ?? null,
    highestBid: bids[0] ?? null, bidCount: bids.length, unlockAt: null, worthUsd: null, demo: true,
  };
  const share = (v: bigint, sol: number | null): Money => money(shareOf(v, s.shareBps), sol);
  return {
    pub,
    view,
    detail: (sol) => ({
      listing: { ...pub, earned30d: money(earned, sol), bids: { count: bids.length, highest: bids.length ? money(bids[0]!, sol) : null } },
      bids: demoBids(s.id, bids, createdAt, now, sol),
      solUsd: sol,
      history: w.history.map((h) => ({ day: h.day, ts: h.ts, ...share(h.fee, sol), total: money(h.fee, sol) })),
      kpis: { d1: share(w.d1, sol), d30: share(w.d30, sol), all: share(w.all, sol) },
      totalKpis: { d1: money(w.d1, sol), d30: money(w.d30, sol), all: money(w.all, sol) },
      ratePerTradeBps: pub.ratePerTradeBps,
      creatorFeeBps: s.creatorFeeBps,
      stage: s.stage,
      marketCapLamports: null,
      allTimePartialSince: null,
      sync: { state: 'ready', window30dComplete: true, allTimeComplete: true, coveredSince: now - 90 * DAY, trades: 0 },
      demo: true,
    }),
  };
}

function lockEntry(s: LockSeed, solUsd: number | null, now: number): DemoEntry {
  const asset = key(`lock ${s.id}`);
  const createdAt = now - s.ageHours * HOUR;
  const decimals = 6;
  const raw = (BigInt(s.tokens) * 10n ** BigInt(decimals)).toString();
  const start = now - 30 * DAY;
  const end = now + s.unlockInDays * DAY;
  const lock: PublicLock = {
    mint: key(`lock mint ${s.id}`),
    decimals,
    remaining: raw,
    amount: s.tokens,
    start,
    end,
    cliff: end,
    cliffAmount: raw,
    period: 1,
    amountPerPeriod: '0',
    deposited: raw,
    withdrawn: '0',
    sender: key(`seller ${s.id}`),
    streamName: `${s.name} lock`,
    worthUsd: s.worthUsd,
    flags: { cancelableBySender: false, transferableByRecipient: true, transferableBySender: false, pausable: false, canUpdateRate: false },
  };
  const bids = s.bids.map((b) => sol(b));
  const pub: DemoEntry['pub'] = {
    kind: 'lock',
    asset,
    listing: key(`listing ${s.id}`),
    seller: key(`seller ${s.id}`),
    shareBps: 10_000,
    createdAt,
    name: s.name,
    symbol: s.symbol,
    uri: null,
    stage: null,
    earned30d: null,
    earned30dComplete: null,
    creatorFeeBps: null,
    ratePerTradeBps: null,
    lock,
    bids: { count: bids.length, highest: bids.length ? money(bids[0]!, solUsd) : null },
    demo: true,
  };
  const view: ListingView = {
    kind: 'lock', asset, name: s.name, symbol: s.symbol, stage: null, createdAt, earned: null, earnedUsd: null,
    highestBid: bids[0] ?? null, bidCount: bids.length, unlockAt: end, worthUsd: s.worthUsd, demo: true,
  };
  return {
    pub,
    view,
    detail: (sol) => ({
      listing: { ...pub, bids: { count: bids.length, highest: bids.length ? money(bids[0]!, sol) : null } },
      bids: demoBids(s.id, bids, createdAt, now, sol),
      solUsd: sol,
      lock,
      demo: true,
    }),
  };
}

function demoBids(id: string, amounts: bigint[], createdAt: number, now: number, sol: number | null) {
  const span = Math.max(HOUR, now - createdAt);
  return amounts.map((a, i) => {
    const at = createdAt + Math.floor((span * (i + 1)) / (amounts.length + 1));
    return { address: key(`bid ${id} ${i}`), bidder: key(`bidder ${id} ${i}`), amount: money(a, sol), shareBps: 0, lockRemaining: '0', createdAt: at, updatedAt: at };
  });
}

/** The demo listings to show next to `realOpen` real ones: all of them below the threshold, none from it on. */
export function demoListings(realOpen: number, solUsd: number | null, now: number): DemoEntry[] {
  if (realOpen >= DEMO_UNTIL_REAL) return [];
  return SEEDS.map((s) => (s.kind === 'fee' ? feeEntry(s, solUsd, now) : lockEntry(s, solUsd, now)));
}
