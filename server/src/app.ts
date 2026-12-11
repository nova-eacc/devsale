import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { isPubkey } from './base58.js';
import type { Config } from './config.js';
import type { Store } from './db.js';
import { DEMO_UNTIL_REAL, demoListings, type DemoEntry } from './demo.js';
import { DAY, buyerRateBps, shareOf } from './fees.js';
import { feeWindows, syncInfo } from './feeview.js';
import type { IndexerState } from './indexer.js';
import type { PriceFeed } from './price.js';
import { PAGE_SIZE, parseQuery, runQuery, type ListingView } from './query.js';
import { RpcError, type Rpc } from './rpc.js';
import { bidIsValid, bidStatus, buildListing, contexts, isCoin, isLock, money, publicLock, type AssetState } from './views.js';
import { walletCoins, walletLocks } from './wallet.js';
import { parseMint } from './mint.js';
import { bondingCurveAddress, decodeBondingCurve } from './programs.js';

export interface AppDeps {
  store: Store;
  rpc: Rpc;
  price: PriceFeed;
  config: Config;
  state: () => IndexerState;
  now?: () => number;
}

class Ttl<T> {
  private m = new Map<string, { at: number; p: Promise<T> }>();
  constructor(private readonly ms: number, private readonly now: () => number, private readonly max = 500) {}
  get(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.m.get(key);
    if (hit && this.now() - hit.at < this.ms) return hit.p;
    const p = make();
    p.catch(() => this.m.delete(key));
    this.m.set(key, { at: this.now(), p });
    if (this.m.size > this.max) this.m.delete(this.m.keys().next().value!);
    return p;
  }
}

class IpLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly limit: number, private readonly windowMs: number, private readonly now: () => number) {}
  allow(ip: string): boolean {
    const t = this.now();
    const list = (this.hits.get(ip) ?? []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.limit) {
      this.hits.set(ip, list);
      return false;
    }
    list.push(t);
    this.hits.set(ip, list);
    if (this.hits.size > 5000) this.hits.delete(this.hits.keys().next().value!);
    return true;
  }
}

/** `built` holds the real listings only; `demos` the sample ones shown while fewer than five real ones are open. */
type Gathered = { sol: number | null; built: ReturnType<typeof buildListing>[]; demos: DemoEntry[]; tokens: Map<string, number> };

export function createApp(d: AppDeps) {
  const nowMs = d.now ?? Date.now;
  const nowSec = () => Math.floor(nowMs() / 1000);
  const app = new Hono();
  app.use('/api/*', cors({ origin: d.config.corsOrigin }));
  const coinsCache = new Ttl<unknown>(20_000, nowMs);
  const locksCache = new Ttl<unknown>(20_000, nowMs);
  const limiter = new IpLimiter(40, 60_000, nowMs);

  const solUsd = async () => (await d.price.solUsd())?.usd ?? null;

  let memo: { at: number; value: Promise<Gathered> } | null = null;
  const gather = (): Promise<Gathered> => {
    if (memo && nowMs() - memo.at < 2000) return memo.value;
    const value = gatherNow();
    value.catch(() => (memo = null));
    memo = { at: nowMs(), value };
    return value;
  };

  const gatherNow = async () => {
    const sol = await solUsd();
    const ctx = contexts(d.store);
    const lockMints = ctx.flatMap((c) => (isLock(c.asset) ? [c.asset.lock.mint] : []));
    const tokens = lockMints.length ? await d.price.tokenUsd(lockMints) : new Map<string, number>();
    const t = nowSec();
    const built = ctx.map((c) => buildListing(d.store, c, sol, tokens, t));
    // Once the market reaches the threshold the samples retire for good, even if real listings dip again later.
    if (built.length >= DEMO_UNTIL_REAL && !d.store.getKv('demo:retired')) d.store.setKv('demo:retired', String(t));
    const demos = d.config.demoListings && !d.store.getKv('demo:retired') ? demoListings(built.length, sol, t) : [];
    return { sol, built, demos, tokens };
  };

  const wrap = async (c: Context, fn: () => Promise<Response>) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof RpcError) return c.json({ error: 'rpc_unavailable' }, 502);
      return c.json({ error: 'internal_error' }, 500);
    }
  };

  app.get('/api/health', (c) => {
    const s = d.state();
    const price = d.store.getKv('price:sol');
    return c.json({
      ok: true,
      programConfigured: s.programId !== null,
      indexer: {
        lastProgramSyncAt: s.lastProgramSyncAt,
        lastEventScanAt: s.lastEventScanAt,
        lastAssetRefreshAt: s.lastAssetRefreshAt,
        lastFeePassAt: s.lastFeePassAt,
        feeBacklog: s.feeBacklog,
        lastError: s.lastError,
      },
      rpc: { calls: d.rpc.calls, failures: d.rpc.failures, publicEndpoint: d.config.usingPublicRpc, rps: d.config.rpcRps },
      priceCachedAt: price ? (JSON.parse(price) as { at: number }).at : null,
      listings: d.store.listings().length,
    });
  });

  app.get('/api/price', async (c) => {
    const p = await d.price.solUsd();
    if (!p) return c.json({ error: 'price_unavailable' }, 503);
    return c.json({ solUsd: p.usd, at: p.at, source: p.source, stale: p.stale });
  });

  app.get('/api/stats', async (c) => {
    const { sol, built } = await gather();
    const weekAgo = nowSec() - 7 * DAY;
    const sold = d.store.sold().filter((s) => s.ts >= weekAgo);
    const waiting = contexts(d.store).reduce((a, x) => a + x.bids.reduce((s, b) => s + b.amount, 0n), 0n);
    return c.json({
      listings: built.length,
      waitingInBids: money(waiting, sol),
      soldThisWeek: sold.length,
      paidOutThisWeek: money(sold.reduce((a, s) => a + (s.price - s.fee), 0n), sol),
      volumeThisWeek: money(sold.reduce((a, s) => a + s.price, 0n), sol),
    });
  });

  app.get('/api/listings', async (c) => {
    const q = parseQuery(new URL(c.req.url).searchParams);
    const { built, demos } = await gather();
    const all = [...built, ...demos];
    const { hits, total, facets } = runQuery(all.map((b) => b.view), q);
    const byAsset = new Map<string, (typeof all)[number]['pub']>(all.map((b) => [b.pub.asset, b.pub]));
    return c.json({ items: hits.map((h: ListingView) => byAsset.get(h.asset)!), total, page: q.page, pageSize: PAGE_SIZE, facets });
  });

  app.get('/api/listings/:asset', async (c) => {
    const asset = c.req.param('asset');
    if (!isPubkey(asset)) return c.json({ error: 'bad_pubkey' }, 400);
    const listing = d.store.listing(asset);
    if (!listing) {
      const { sol: s, demos } = await gather();
      const demo = demos.find((x) => x.pub.asset === asset);
      if (demo) return c.json(demo.detail(s));
    }
    if (!listing) return c.json({ error: 'not_found' }, 404);
    const { sol, built, tokens } = await gather();
    const entry = built.find((b) => b.pub.asset === asset);
    if (!entry) return c.json({ error: 'not_found' }, 404);
    const stored = d.store.asset<AssetState>(asset)?.value;
    const bids = d.store
      .bids()
      .filter((b) => bidIsValid(b, listing, stored))
      .sort((a, b) => (a.amount === b.amount ? a.createdAt - b.createdAt : a.amount > b.amount ? -1 : 1))
      .map((b) => ({ address: b.address, bidder: b.bidder, amount: money(b.amount, sol), shareBps: b.shareBps, lockRemaining: b.lockRemaining.toString(), createdAt: b.createdAt, updatedAt: b.updatedAt }));
    const out: Record<string, unknown> = { listing: entry.pub, bids, solUsd: sol };
    if (listing.kind === 'fee') {
      const t = nowSec();
      const w = feeWindows(d.store, asset, t);
      const info = syncInfo(d.store, asset, t);
      const share = (v: bigint) => money(shareOf(v, listing.shareBps), sol);
      const total = (v: bigint) => money(v, sol);
      const coin = isCoin(stored) ? stored : null;
      Object.assign(out, {
        history: w.history.map((h) => ({ day: h.day, ts: h.ts, ...share(h.fee), total: total(h.fee) })),
        kpis: { d1: share(w.d1), d30: share(w.d30), all: share(w.all) },
        totalKpis: { d1: total(w.d1), d30: total(w.d30), all: total(w.all) },
        ratePerTradeBps: coin ? buyerRateBps(coin.rate.creatorFeeBps, listing.shareBps) : null,
        creatorFeeBps: coin ? coin.rate.creatorFeeBps : null,
        stage: coin ? (coin.complete ? 'grad' : 'curve') : null,
        marketCapLamports: coin?.rate.marketCapLamports?.toString() ?? null,
        allTimePartialSince: info.allTimePartialSince,
        sync: { state: info.state, window30dComplete: info.window30dComplete, allTimeComplete: info.allTimeComplete, coveredSince: info.coveredSince, trades: info.trades },
      });
    } else if (isLock(stored)) {
      out.lock = publicLock(stored, tokens.get(stored.lock.mint));
    }
    return c.json(out);
  });

  app.get('/api/sold', async (c) => {
    const page = Math.max(1, Math.floor(Number(c.req.query('page') ?? 1)) || 1);
    const sol = await solUsd();
    const all = d.store.sold();
    const items = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((s) => ({
      listing: s.listing,
      kind: s.kind,
      asset: s.asset,
      name: s.name,
      symbol: s.symbol,
      seller: s.seller,
      buyer: s.buyer,
      shareBps: s.shareBps,
      price: money(s.price, sol),
      fee: money(s.fee, sol),
      sellerReceived: money(s.price - s.fee, sol),
      earned30d: s.earned30d === null ? null : money(s.earned30d, sol),
      signature: s.signature,
      soldAt: s.ts,
    }));
    return c.json({ items, total: all.length, page, pageSize: PAGE_SIZE });
  });

  const walletGuard = (c: Context): string | Response => {
    const w = c.req.param('pubkey') ?? '';
    if (!isPubkey(w)) return c.json({ error: 'bad_pubkey' }, 400);
    const ip = (d.config.trustProxy ? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() : undefined) ?? 'local';
    if (!limiter.allow(ip)) return c.json({ error: 'rate_limited' }, 429);
    return w;
  };

  app.get('/api/wallet/:pubkey/coins', (c) =>
    wrap(c, async () => {
      const w = walletGuard(c);
      if (typeof w !== 'string') return w;
      const sol = await solUsd();
      return c.json(await coinsCache.get(w, () => walletCoins(d.rpc, d.store, w, sol, nowSec())));
    }),
  );

  app.get('/api/wallet/:pubkey/locks', (c) =>
    wrap(c, async () => {
      const w = walletGuard(c);
      if (typeof w !== 'string') return w;
      return c.json(await locksCache.get(w, () => walletLocks(d.rpc, d.store, d.price, w)));
    }),
  );

  app.get('/api/wallet/:pubkey/bids', async (c) => {
    const w = c.req.param('pubkey');
    if (!isPubkey(w)) return c.json({ error: 'bad_pubkey' }, 400);
    const sol = await solUsd();
    const listings = new Map(d.store.listings().map((l) => [l.address, l]));
    const items = d.store.bidsByBidder(w).map((b) => {
      const l = listings.get(b.listing);
      const meta = l ? d.store.asset<AssetState>(l.asset)?.value : undefined;
      return {
        address: b.address,
        listing: b.listing,
        asset: l?.asset ?? null,
        kind: l?.kind ?? null,
        name: isCoin(meta) ? meta.name : isLock(meta) ? meta.name : null,
        symbol: isCoin(meta) ? meta.symbol : isLock(meta) ? meta.symbol : null,
        amount: money(b.amount, sol),
        shareBps: b.shareBps,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        status: l ? bidStatus(b, l, meta) : 'listing_gone',
      };
    });
    return c.json({ wallet: w, items });
  });

  app.get('/api/token', (c) =>
    wrap(c, async () => {
      const sol = await solUsd();
      const sold = d.store.sold();
      const mint = d.config.tokenMint;
      let supply: number | null = null;
      let burnedTokens: number | null = null;
      let burnedPct: number | null = null;
      if (mint && isPubkey(mint)) {
        const [mintAcc, curveAcc] = await d.rpc.getMultipleAccounts([mint, bondingCurveAddress(mint)]);
        const info = mintAcc && parseMint(mintAcc.owner, mintAcc.data, null);
        const curve = curveAcc && decodeBondingCurve(curveAcc.data);
        if (info) {
          const scale = 10 ** info.decimals;
          supply = Number(info.supply) / scale;
          if (curve) {
            const initial = Number(curve.tokenTotalSupply) / scale;
            burnedTokens = Math.max(0, initial - supply);
            burnedPct = initial > 0 ? (burnedTokens / initial) * 100 : 0;
            supply = initial;
          }
        }
      }
      return c.json({
        address: mint,
        boughtBack: null,
        salesCount: sold.length,
        burnedTokens,
        burnedPct,
        supply,
        lastBuyback: null,
        lastSale: sold[0] ? money(sold[0].price, sol) : null,
        recent: [],
      });
    }),
  );

  app.notFound((c) => c.json({ error: 'not_found' }, 404));
  return app;
}
