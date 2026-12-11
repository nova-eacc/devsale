import bs58 from 'bs58';
import type { Bid, Listing, ListingDetail, LockDetail, Money, Sold, TokenInfo, WalletCoin, WalletLock } from '../api/types';

export const MOCK_SOL_USD = 196.2;
export const MOCK_NOW = Math.floor(Date.now() / 1000);

export const money = (usd: number, price = MOCK_SOL_USD): Money => ({
  usd,
  lamports: BigInt(Math.round((usd / price) * 1e9)).toString(),
});

export function makeRng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable, valid-looking 32 byte address for a label. */
export function addressFor(label: string): string {
  let h = 2166136261;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    for (let j = 0; j < label.length; j++) h = Math.imul(h ^ label.charCodeAt(j), 16777619);
    h = Math.imul(h ^ (i + 1), 2246822519);
    bytes[i] = (h >>> 8) & 255;
  }
  bytes[0] |= 1;
  return bs58.encode(bytes);
}

const A = ['MOON', 'PIXEL', 'LASER', 'NEKO', 'TURBO', 'SLEEPY', 'GIGA', 'TINY', 'HYPER', 'SOGGY', 'ZEN', 'GRAND', 'LUCKY', 'SPICY', 'COSMIC', 'RETRO'];
const B = ['CAT', 'DOG', 'FROG', 'BANK', 'HAMSTER', 'GOOSE', 'TOAD', 'OTTER', 'DUCK', 'PANDA', 'CRAB', 'MOTH', 'LLAMA', 'SNAIL'];
const cap = (w: string) => w[0] + w.slice(1).toLowerCase();
const round = (v: number, s: number) => Math.round(v / s) * s;

export type SeedEntry = { listing: Listing; detail: ListingDetail };

export function buildListings(count = 214, now = MOCK_NOW): SeedEntry[] {
  const rnd = makeRng(7);
  const pairs: [string, string][] = [];
  A.forEach((x) => B.forEach((y) => pairs.push([x, y])));
  for (let i = pairs.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }
  return pairs.slice(0, count).map(([x, y], i) => {
    const symbol = x + y;
    const name = `${cap(x)} ${cap(y)}`;
    const asset = addressFor(`asset:${symbol}:${i}`);
    const seller = addressFor(`seller:${symbol}:${i}`);
    if (i % 6 === 5) {
      const worth = round(Math.exp(6.5 + rnd() * 4.5), 10);
      const n = rnd() < 0.12 ? 0 : 1 + Math.floor(rnd() * 8);
      const bids = makeBids(n, worth * 0.35, worth * 0.85, now, rnd, `lock:${symbol}`);
      const unlockDays = 4 + Math.floor(rnd() * 400);
      const tokens = Math.round(Math.exp(13 + rnd() * 5));
      const ageH = Math.floor(rnd() * 30 * 24);
      const unlockAt = now + unlockDays * 86400;
      const lock: LockDetail = {
        contract: asset,
        mint: addressFor(`mint:${symbol}`),
        symbol,
        tokens,
        worth: money(worth),
        startAt: now - 30 * 86400,
        unlockAt,
        schedule: i % 12 === 5 ? 'cliff' : 'linear',
        releasedSoFar: 0,
        cancelableBySender: false,
        transferableByRecipient: true,
        remaining: String(tokens * 1_000_000),
      };
      const listing: Listing = {
        asset, kind: 'lock', seller, symbol, name, shareBps: 10000, tokens, worth: money(worth), unlockAt,
        highestBid: bids[0]?.amount ?? null, bidCount: bids.length, createdAt: now - ageH * 3600,
      };
      return { listing, detail: { listing, bids, lock } };
    }
    const earnedFull = Math.round(Math.exp(3.6 + rnd() * 6.2));
    const n = rnd() < 0.09 ? 0 : 1 + Math.floor(rnd() * 14);
    const grad = rnd() < 0.7;
    const days = 3 + Math.floor(rnd() * 120);
    const shareBps = [100, 100, 100, 100, 75, 70, 50, 25][Math.floor(rnd() * 8)] * 100;
    const share = shareBps / 10000;
    const earned = Math.max(1, Math.round(earnedFull * share));
    const ageH = Math.floor(rnd() * Math.min(30, days) * 24);
    const creatorRatePct = grad ? [0.95, 0.95, 0.3, 0.05][i % 4] : 0.3;
    const bids = makeBids(n, earned * 0.5, earned * 1.7, now, rnd, `fee:${symbol}`);
    const listing: Listing = {
      asset, kind: 'fee', seller, symbol, name, stage: grad ? 'grad' : 'curve', shareBps,
      earned30d: money(earned), ratePerTradeBps: creatorRatePct * 100 * share,
      highestBid: bids[0]?.amount ?? null, bidCount: bids.length, createdAt: now - ageH * 3600,
    };
    const raw = Array.from({ length: 30 }, (_, d) => Math.max(0.2, 1 + Math.sin(d * 0.55) * 0.32 + Math.cos(d * 1.7) * 0.15 - (d < 6 ? 0.3 : 0)));
    const sum = raw.reduce((a, b) => a + b, 0);
    const history = raw.map((v) => money(Math.round(((v / sum) * earned) * 100) / 100));
    const kpis = { d1: history[29], d30: money(earned), all: money(Math.round(earned * (1.4 + rnd() * 3))) };
    return { listing, detail: { listing, bids, history, kpis } };
  });
}

function makeBids(n: number, lo: number, hi: number, now: number, rnd: () => number, tag: string): Bid[] {
  const amounts = Array.from({ length: n }, () => Math.max(2, round(lo + rnd() * (hi - lo), 10)));
  amounts.sort((a, b) => b - a);
  return amounts.map((usd, k) => {
    const at = now - Math.floor((k + 1) * (600 + rnd() * 40000));
    return { bidder: addressFor(`bidder:${tag}:${k}`), amount: money(usd), createdAt: at, updatedAt: at };
  });
}

export function buildSold(entries: SeedEntry[], now = MOCK_NOW): Sold[] {
  const rnd = makeRng(99);
  return entries.slice(0, 40).map(({ listing }, i) => {
    const base = listing.earned30d?.usd ?? listing.worth?.usd ?? 100;
    return {
      asset: addressFor(`sold:${listing.asset}`), kind: listing.kind, symbol: listing.symbol, name: listing.name,
      shareBps: listing.shareBps, price: money(Math.max(20, round(base * (0.6 + rnd()), 10))),
      seller: addressFor(`soldseller:${i}`), buyer: addressFor(`soldbuyer:${i}`),
      soldAt: now - Math.floor((i + 1) * (3000 + rnd() * 30000)),
    };
  });
}

export function walletCoinsFor(pubkey: string): WalletCoin[] {
  const mk = (symbol: string, name: string, stage: 'curve' | 'grad', usd: number, rateBps: number, listable: boolean, reason?: string): WalletCoin => ({
    mint: addressFor(`wcoin:${pubkey}:${symbol}`), symbol, name, stage, earned30d: money(usd), rateBps, listable, reason,
  });
  return [
    mk('PIXELDOG', 'Pixel Dog', 'curve', 1760, 30, true),
    mk('GRANDMA', 'Grandma', 'grad', 12800, 95, true),
    mk('OKAY', 'Okay', 'curve', 90, 30, false, "fee split already set · can't list"),
  ];
}

export function walletLocksFor(pubkey: string, now = MOCK_NOW): WalletLock[] {
  const mk = (symbol: string, tokens: number, days: number, usd: number, listable: boolean, reason?: string): WalletLock => ({
    contract: addressFor(`wlock:${pubkey}:${symbol}`), mint: addressFor(`wlockmint:${pubkey}:${symbol}`), symbol, tokens,
    unlockAt: now + days * 86400, worth: money(usd), listable, reason,
  });
  return [
    mk('SOGGYOTTER', 29_060_000, 89, 41200, true),
    mk('LUCKYBANK', 5_400_000, 40, 8900, false, "sender can cancel · can't list"),
    mk('ZENMOTH', 1_200_000, 200, 2350, false, "not transferable · can't list"),
  ];
}

export function buildToken(now = MOCK_NOW): TokenInfo {
  const rows: [number, string, number, number][] = [
    [14 * 60, 'MOONCAT', 648, 71900], [2 * 3600, 'PIXELDUCK', 1210, 134800], [5 * 3600, 'GIGATOAD', 2151, 240300],
    [9 * 3600, 'SLEEPYFROG', 412, 46500], [26 * 3600, 'TURBOHAMSTER', 985, 112100],
  ];
  return {
    address: 'DSaLEtkn7Xq4bRw9mPz2hVc8LfK3nYj6sTg5uEapump',
    boughtBack: money(184200), salesCount: 412, burnedTokens: 21_400_000, burnedPct: 2.14, supply: 1_000_000_000,
    lastBuyback: { amount: money(648), at: now - 14 * 60 }, lastSale: money(12960),
    recent: rows.map(([ago, symbol, spent, burned], i) => ({ at: now - ago, symbol, spent: money(spent), burned, tx: addressFor(`tx:${i}`) })),
  };
}
