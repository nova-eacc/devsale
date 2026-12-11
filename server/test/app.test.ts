import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { b58decode, b58encode } from '../src/base58.js';
import { buildCoinState, type FeeConfigs, type LockState } from '../src/coinstate.js';
import { loadConfig } from '../src/config.js';
import { Store, type BidRow, type ListingRow } from '../src/db.js';
import { DAY, HOUR } from '../src/fees.js';
import { PriceFeed } from '../src/price.js';
import { decodeFeeConfig, ammFeeConfigAddress, pumpFeeConfigAddress, bondingCurveAddress, sharingConfigAddress, BONDING_CURVE_CREATOR_OFFSET, decodeBondingCurve, PUMP, PUMP_FEES, STREAMFLOW } from '../src/programs.js';
import { decodeLock, lockRemaining } from '../src/streamflow.js';
import type { Rpc, RpcAccount } from '../src/rpc.js';
import { accountFixture, fixture, rawAccount } from './helpers.js';

const NOW_MS = Date.UTC(2026, 11, 9, 12, 0) * 1000 / 1000;
const NOW = Math.floor(NOW_MS / 1000);
const SOL_USD = 60;
const SOL = 1_000_000_000n;

const price = new PriceFeed((async () => new Response(JSON.stringify({ data: { amount: String(SOL_USD) } }))) as typeof fetch, () => NOW_MS);
const configs: FeeConfigs = {
  pump: decodeFeeConfig(accountFixture('accounts.json', 'pumpFeeConfig')!.data)!,
  amm: decodeFeeConfig(accountFixture('accounts.json', 'ammFeeConfig')!.data)!,
};
const wanted = fixture('accounts.json').wanted as Record<string, string>;
const acc = (k: string) => accountFixture('accounts.json', k);
const key = (n: number) => b58encode(Buffer.alloc(32, n));
const SELLER = key(1);
const BIDDER1 = key(2);
const BIDDER2 = key(3);

const gradState = () =>
  buildCoinState(
    wanted.gradMint!,
    { curve: acc('gradCurve'), sharing: null, mint: accountFixture('mints.json', 'gradMint'), metadata: null, pool: acc('pool'), poolBase: acc('poolBase'), poolQuote: acc('poolQuote') },
    configs,
    NOW,
  )!;
const curveState = () =>
  buildCoinState(
    wanted.curveMint!,
    { curve: acc('curve'), sharing: null, mint: accountFixture('mints.json', 'curveMint'), metadata: null, pool: null, poolBase: null, poolQuote: null },
    configs,
    NOW,
  )!;

const lockFixture = () => {
  const { contracts, mints } = fixture('locks.json');
  const lock = decodeLock(rawAccount(contracts[0]).data)!;
  const mint = rawAccount(mints[0]);
  return { address: contracts[0].address as string, lock, state: { contract: contracts[0].address, lock, mintProgram: mint.owner, decimals: 6, name: 'Locked', symbol: 'LCK', uri: null, remaining: lockRemaining(lock), updatedAt: NOW } satisfies LockState };
};

const deps = (store: Store, rpc: unknown = {}, env: NodeJS.ProcessEnv = { DEMO_LISTINGS: '0' }) => {
  const config = loadConfig(env);
  return { store, rpc: { calls: 3, failures: 1, ...(rpc as object) } as unknown as Rpc, price, config, state: () => ({ programId: null, lastProgramSyncAt: null, lastEventScanAt: null, lastAssetRefreshAt: null, lastFeePassAt: null, feeBacklog: 0, lastError: null }), now: () => NOW_MS };
};

const listing = (address: string, asset: string, kind: 'fee' | 'lock', shareBps: number, createdAt: number): ListingRow => ({ address, kind, seller: SELLER, asset, shareBps, nonce: 1n, createdAt });
const bid = (address: string, l: ListingRow, bidder: string, amount: bigint, o: Partial<BidRow> = {}): BidRow => ({
  address, listing: l.address, bidder, amount, listingNonce: l.nonce, shareBps: l.shareBps, lockRemaining: 0n, createdAt: NOW - 3600, updatedAt: NOW - 1800, ...o,
});

let store: Store;
let feeListing: ListingRow;
let gradListing: ListingRow;
let lockListing: ListingRow;
const lockFx = lockFixture();

beforeEach(() => {
  store = new Store(':memory:');
  feeListing = listing('LstFee', wanted.curveMint!, 'fee', 7000, NOW - 5 * DAY);
  gradListing = listing('LstGrad', wanted.gradMint!, 'fee', 10_000, NOW - 2 * DAY);
  lockListing = listing('LstLock', lockFx.address, 'lock', 10_000, NOW - DAY);
  store.replaceProgramState(
    [feeListing, gradListing, lockListing],
    [
      bid('b1', feeListing, BIDDER1, 2n * SOL),
      bid('b2', feeListing, BIDDER2, 3n * SOL),
      bid('b3', feeListing, BIDDER2, 9n * SOL, { shareBps: 5000 }),
      bid('b4', feeListing, BIDDER1, 9n * SOL, { listingNonce: 99n }),
      bid('b7', lockListing, BIDDER2, 8n * SOL, { lockRemaining: lockFx.state.remaining + 1n }),
      bid('b5', gradListing, BIDDER1, 1n * SOL),
      bid('b6', lockListing, BIDDER1, 4n * SOL),
    ],
  );
  store.putAsset(wanted.curveMint!, curveState(), NOW);
  store.putAsset(wanted.gradMint!, gradState(), NOW);
  store.putAsset(lockFx.address, lockFx.state, NOW);
  store.addFees(wanted.curveMint!, new Map([[Math.floor((NOW - 2 * HOUR) / HOUR), { fee: SOL, trades: 10, volume: 100n * SOL }], [Math.floor((NOW - 10 * DAY) / HOUR), { fee: 2n * SOL, trades: 20, volume: 0n }]]));
  store.addFees(wanted.gradMint!, new Map([[Math.floor((NOW - 3 * HOUR) / HOUR), { fee: 5n * SOL, trades: 5, volume: 0n }]]));
  store.saveCursor({ mint: wanted.curveMint!, addr: bondingCurveAddress(wanted.curveMint!), source: 'curve', newestSig: 's', oldestSig: 's', done: true, partialSince: null, oldestTs: NOW - 40 * DAY, processed: 30 });
  store.saveCursor({ mint: wanted.gradMint!, addr: bondingCurveAddress(wanted.gradMint!), source: 'curve', newestSig: 's', oldestSig: 's', done: false, partialSince: null, oldestTs: NOW - 2 * DAY, processed: 5 });
});

const get = async (app: ReturnType<typeof createApp>, path: string) => {
  const res = await app.request(path);
  return { status: res.status, body: (await res.json()) as any };
};

describe('GET /api/listings', () => {
  it('returns the page shape with USD beside lamports', async () => {
    const app = createApp(deps(store));
    const { status, body } = await get(app, '/api/listings?sort=earned:desc');
    expect(status).toBe(200);
    expect(body).toMatchObject({ total: 3, page: 1, pageSize: 12 });
    expect(body.items.map((i: any) => i.asset)).toEqual([wanted.gradMint, wanted.curveMint, lockFx.address]);
    const grad = body.items[0];
    expect(grad).toMatchObject({ kind: 'fee', stage: 'grad', shareBps: 10_000, earned30d: { lamports: '5000000000', usd: 300 }, earned30dComplete: false });
    expect(grad.bids).toEqual({ count: 1, highest: { lamports: '1000000000', usd: 60 } });
    const fee = body.items[1];
    expect(fee).toMatchObject({ stage: 'curve', creatorFeeBps: 30, ratePerTradeBps: 21, earned30d: { lamports: String((3n * SOL * 7000n) / 10_000n), usd: 126 }, earned30dComplete: true });
    expect(fee.bids.count).toBe(2);
    expect(fee.bids.highest.lamports).toBe((3n * SOL).toString());
  });

  it('describes a lock card', async () => {
    const { body } = await get(createApp(deps(store)), '/api/listings?type=lock');
    expect(body.total).toBe(1);
    const l = body.items[0];
    expect(l).toMatchObject({ kind: 'lock', name: 'Locked', symbol: 'LCK', stage: null, earned30d: null, ratePerTradeBps: null });
    expect(l.lock).toMatchObject({ decimals: 6, flags: { cancelableBySender: false, transferableByRecipient: true } });
    expect(l.lock.end).toBe(lockFx.lock.end);
    expect(l.bids.highest.lamports).toBe((4n * SOL).toString());
  });

  it('filters, sorts and pages through the query string', async () => {
    const app = createApp(deps(store));
    expect((await get(app, '/api/listings?stage=curve')).body.total).toBe(1);
    expect((await get(app, '/api/listings?emin=3')).body.items.map((i: any) => i.asset)).toEqual([wanted.gradMint]);
    expect((await get(app, '/api/listings?sort=new:asc')).body.items.map((i: any) => i.kind)).toEqual(['lock', 'fee', 'fee']);
    expect((await get(app, '/api/listings?sort=bids:desc')).body.items[0].asset).toBe(wanted.curveMint);
    expect((await get(app, '/api/listings?sort=unlock:asc')).body.items[0].kind).toBe('lock');
    expect((await get(app, '/api/listings?page=2')).body.items).toEqual([]);
    const f = (await get(app, '/api/listings?type=fee')).body.facets;
    expect(f.type).toEqual({ '': 3, fee: 2, lock: 1 });
  });

  it('searches by the coin symbol', async () => {
    const sym = (curveState().symbol ?? '').toLowerCase();
    expect(sym).not.toBe('');
    const { body } = await get(createApp(deps(store)), `/api/listings?q=%24${sym}`);
    expect(body.items.map((i: any) => i.asset)).toEqual([wanted.curveMint]);
  });
});

describe('GET /api/listings/:asset', () => {
  it('serves fees: 30 day history, kpis for the share, the buyer rate and valid bids only', async () => {
    const { status, body } = await get(createApp(deps(store)), `/api/listings/${wanted.curveMint}`);
    expect(status).toBe(200);
    expect(body.history).toHaveLength(30);
    expect(body.history[29]).toMatchObject({ day: '2026-12-09', lamports: String((SOL * 7000n) / 10_000n), total: { lamports: SOL.toString() } });
    expect(body.history[19].day).toBe('2026-11-29');
    expect(body.history[19].total.lamports).toBe((2n * SOL).toString());
    expect(body.kpis.d1).toEqual({ lamports: '700000000', usd: 42 });
    expect(body.kpis.d30.lamports).toBe(((3n * SOL * 7000n) / 10_000n).toString());
    expect(body.kpis.all.lamports).toBe(body.kpis.d30.lamports);
    expect(body.totalKpis.d30.lamports).toBe((3n * SOL).toString());
    expect(body.ratePerTradeBps).toBe(21);
    expect(body.creatorFeeBps).toBe(30);
    expect(body.stage).toBe('curve');
    expect(body.allTimePartialSince).toBeNull();
    expect(body.sync).toMatchObject({ state: 'ready', window30dComplete: true, allTimeComplete: true });
    expect(body.bids.map((b: any) => b.address)).toEqual(['b2', 'b1']);
    expect(body.bids[0].amount).toEqual({ lamports: (3n * SOL).toString(), usd: 180 });
    expect(body.listing.asset).toBe(wanted.curveMint);
  });

  it('serves a graduated coin with its market-cap tier and an unfinished sync', async () => {
    const { body } = await get(createApp(deps(store)), `/api/listings/${wanted.gradMint}`);
    expect(body.stage).toBe('grad');
    expect(body.sync.state).toBe('syncing');
    expect(body.sync.window30dComplete).toBe(false);
    expect(body.creatorFeeBps).toBe(body.ratePerTradeBps);
    expect(BigInt(body.marketCapLamports)).toBeGreaterThan(0n);
  });

  it('serves locks with the decoded lock', async () => {
    const { body } = await get(createApp(deps(store)), `/api/listings/${lockFx.address}`);
    expect(body.lock.remaining).toBe(lockFx.state.remaining.toString());
    expect(body.lock.flags.pausable).toBe(false);
    expect(body.history).toBeUndefined();
  });

  it('404s an unknown asset and 400s a malformed one', async () => {
    const app = createApp(deps(store));
    expect((await get(app, `/api/listings/${wanted.pool}`)).status).toBe(404);
    expect((await get(app, '/api/listings/nope')).status).toBe(400);
  });
});

describe('GET /api/sold, /api/stats, /api/price, /api/health', () => {
  beforeEach(() => {
    const row = (i: number, ts: number, price: bigint) => ({ listing: `S${i}`, kind: 'fee' as const, asset: wanted.curveMint!, seller: 'sel', buyer: 'buy', price, fee: price / 10n, shareBps: 7000, signature: `sig${i}`, ts, earned30d: i === 0 ? SOL : null, name: 'X', symbol: 'X' });
    for (let i = 0; i < 14; i++) store.insertSold(row(i, NOW - i * DAY, 10n * SOL));
  });

  it('pages sold listings newest first', async () => {
    const app = createApp(deps(store));
    const p1 = (await get(app, '/api/sold')).body;
    expect(p1).toMatchObject({ total: 14, page: 1, pageSize: 12 });
    expect(p1.items).toHaveLength(12);
    expect(p1.items[0]).toMatchObject({ signature: 'sig0', price: { lamports: (10n * SOL).toString(), usd: 600 }, fee: { usd: 60 }, sellerReceived: { usd: 540 }, earned30d: { usd: 60 } });
    expect((await get(app, '/api/sold?page=2')).body.items).toHaveLength(2);
  });

  it('serves the $devsale token page in its empty state before the token exists', async () => {
    const { status, body } = await get(createApp(deps(store)), '/api/token');
    expect(status).toBe(200);
    expect(body).toMatchObject({ address: null, boughtBack: null, burnedTokens: null, supply: null, lastBuyback: null, recent: [], salesCount: 14 });
    expect(body.lastSale).toEqual({ lamports: (10n * SOL).toString(), usd: 600 });
  });

  it('computes the weekly stats', async () => {
    const { body } = await get(createApp(deps(store)), '/api/stats');
    expect(body.listings).toBe(3);
    expect(body.soldThisWeek).toBe(8);
    expect(body.paidOutThisWeek.lamports).toBe((8n * 9n * SOL).toString());
    expect(body.volumeThisWeek.lamports).toBe((80n * SOL).toString());
    expect(body.waitingInBids.lamports).toBe(((2n + 3n + 1n + 4n) * SOL).toString());
  });

  it('serves the SOL price and a health report without secrets', async () => {
    const app = createApp(deps(store));
    expect((await get(app, '/api/price')).body).toMatchObject({ solUsd: 60, stale: false });
    const h = (await get(app, '/api/health')).body;
    expect(h.ok).toBe(true);
    expect(h.rpc).toMatchObject({ publicEndpoint: true });
    expect(JSON.stringify(h)).not.toMatch(/https?:/);
  });
});

describe('GET /api/wallet/:pubkey/bids', () => {
  it('lists every bid of a wallet with its status, including orphaned ones', async () => {
    const { body } = await get(createApp(deps(store)), `/api/wallet/${BIDDER1}/bids`);
    const by = Object.fromEntries(body.items.map((i: any) => [i.address, i.status]));
    expect(by).toEqual({ b1: 'open', b4: 'stale_terms', b5: 'open', b6: 'open' });
    const two = (await get(createApp(deps(store)), `/api/wallet/${BIDDER2}/bids`)).body;
    expect(Object.fromEntries(two.items.map((i: any) => [i.address, i.status]))).toEqual({ b2: 'open', b3: 'stale_terms', b7: 'lock_dropped' });
    store.replaceProgramState([], store.bids());
    const again = (await get(createApp(deps(store)), `/api/wallet/${BIDDER1}/bids`)).body;
    expect(again.items.every((i: any) => i.status === 'listing_gone')).toBe(true);
  });
});

describe('wallet coins and locks', () => {
  const curveAcc = acc('curve')!;
  const creator = decodeBondingCurve(curveAcc.data)!.creator;

  const fakeRpc = (opts: { sharing?: RpcAccount | null; asCreator?: boolean } = {}) => ({
    getProgramAccounts: async (program: string, filters: any[]) => {
      if (program === STREAMFLOW) {
        const { contracts } = fixture('locks.json');
        return contracts.map((c: any) => ({ pubkey: c.address, account: rawAccount(c) })).filter((_: any, i: number) => i === 0 || i === 1 || i === 2);
      }
      if (program === PUMP_FEES) return [];
      expect(program).toBe(PUMP);
      const off = filters[1].memcmp.offset;
      return off === BONDING_CURVE_CREATOR_OFFSET && opts.asCreator !== false ? [{ pubkey: wanted.curve, account: curveAcc }] : [];
    },
    getTokenAccountMints: async () => [wanted.curveMint],
    getMultipleAccounts: async (keys: string[]) => {
      const { mints } = fixture('locks.json');
      return keys.map((k) => {
        if (k === sharingConfigAddress(wanted.curveMint!)) return opts.sharing ?? null;
        if (k === wanted.curveMint) return accountFixture('mints.json', 'curveMint');
        const m = mints.find((x: any) => x.address === k);
        return m ? rawAccount(m) : null;
      });
    },
  });

  const call = (rpc: unknown, path: string) => get(createApp(deps(store, rpc)), path);

  it('lists the coins a wallet created, and says why one is not listable', async () => {
    const holder = decodeBondingCurve(curveAcc.data)!.isHolderReward;
    const { body } = await call(fakeRpc(), `/api/wallet/${creator}/coins`);
    expect(body.items).toHaveLength(1);
    const item = body.items[0];
    expect(item).toMatchObject({ mint: wanted.curveMint, stage: 'curve' });
    expect(item.reason).toBe(holder ? 'holder_reward' : 'already_listed');
    expect(item.listable).toBe(false);
  });

  it('marks a coin with a revoked fee split, a foreign admin, and a clean coin', async () => {
    const sc = fixture('sharing.json').accounts as any[];
    const patched = (revoked: boolean, admin: string) => {
      const a = rawAccount(sc[0]);
      a.data[75] = revoked ? 1 : 0;
      if (admin) Buffer.from(b58(admin)).copy(a.data, 43);
      return a;
    };
    const b58 = (s: string) => b58decode(s);
    store.replaceProgramState([], []);
    const curveBytes = Buffer.from(curveAcc.data);
    curveBytes[124] = 0;
    const clean = { ...curveAcc, data: curveBytes };
    const rpc = (sharing: RpcAccount | null) => ({ ...fakeRpc({ sharing }), getProgramAccounts: async (_p: string, f: any[]) => (f[1].memcmp.offset === 49 ? [{ pubkey: wanted.curve, account: clean }] : []) });
    expect((await call(rpc(null), `/api/wallet/${creator}/coins`)).body.items[0]).toMatchObject({ listable: true, reason: 'listable' });
    const revokedCfg = patched(true, '');
    expect((await call(rpc(revokedCfg), `/api/wallet/${creator}/coins`)).body.items[0].reason).toBe('fee_split_set');
    const foreign = patched(false, '');
    expect((await call(rpc(foreign), `/api/wallet/${creator}/coins`)).body.items[0].reason).toBe('not_sharing_admin');
    const mine = patched(false, creator);
    expect((await call(rpc(mine), `/api/wallet/${creator}/coins`)).body.items[0]).toMatchObject({ listable: true, reason: 'listable' });
  });

  it('mirrors the program: cashback, editable fee rate and a paused split are not listable; the rate comes from the fee config', async () => {
    store.replaceProgramState([], []);
    const coinWith = (offset: number) => {
      const b = Buffer.from(curveAcc.data);
      b[124] = 0;
      if (offset) b[offset] = 1;
      return { ...curveAcc, data: b };
    };
    const feeCfg = { [pumpFeeConfigAddress]: acc('pumpFeeConfig'), [ammFeeConfigAddress]: acc('ammFeeConfig') };
    const rpc = (curve: RpcAccount, sharing: RpcAccount | null = null) => {
      const base = fakeRpc({ sharing });
      return {
        ...base,
        getProgramAccounts: async (_p: string, f: any[]) => (f[1].memcmp.offset === 49 ? [{ pubkey: wanted.curve, account: curve }] : []),
        getMultipleAccounts: async (keys: string[]) => {
          const rest = await base.getMultipleAccounts(keys);
          return keys.map((k, i) => (feeCfg[k] as RpcAccount | undefined) ?? rest[i]);
        },
      };
    };
    const first = async (curve: RpcAccount, sharing: RpcAccount | null = null) => (await call(rpc(curve, sharing), `/api/wallet/${creator}/coins`)).body.items[0];
    const clean = await first(coinWith(0));
    expect(clean).toMatchObject({ listable: true, reason: 'listable', earned30d: { lamports: (3n * SOL).toString(), usd: 180 } });
    expect(clean.rateBps).toBe(Number(configs.pump.flatCreatorFeeBps || configs.pump.tiers[0]!.creatorFeeBps));
    expect((await first(coinWith(82))).reason).toBe('cashback_coin');
    expect((await first(coinWith(123))).reason).toBe('creator_fee_editable');
    const paused = rawAccount((fixture('sharing.json').accounts as any[])[0]);
    paused.data[75] = 0;
    Buffer.from(b58decode(creator)).copy(paused.data, 43);
    paused.data[10] = 0;
    expect((await first(coinWith(0), paused)).reason).toBe('fee_sharing_paused');
  });

  it('lists a wallet\'s Streamflow locks with the listable rule applied', async () => {
    const { body } = await call(fakeRpc(), `/api/wallet/${lockFx.lock.recipient}/locks`);
    const reasons = Object.fromEntries(body.items.map((i: any) => [i.contract, i.reason]));
    expect(Object.values(reasons).sort()).toEqual(expect.arrayContaining(['already_listed', 'sender_can_cancel', 'token_2022']));
    expect(body.items[0].listable).toBe(false);
    const listed = body.items.find((i: any) => i.contract === lockFx.address);
    expect(listed.reason).toBe('already_listed');
  });

  it('rejects bad pubkeys and rate limits abusive callers', async () => {
    const app = createApp(deps(store, fakeRpc()));
    expect((await get(app, '/api/wallet/zzz/coins')).status).toBe(400);
    expect((await get(app, '/api/wallet/zzz/locks')).status).toBe(400);
    const statuses: number[] = [];
    for (let i = 0; i < 45; i++) statuses.push((await app.request(`/api/wallet/${creator}/coins`)).status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(statuses[0]).toBe(200);
  });

  it('answers 502 when the RPC is down', async () => {
    const { RpcError } = await import('../src/rpc.js');
    const down = { getProgramAccounts: async () => { throw new RpcError('x'); } };
    expect((await call(down, `/api/wallet/${creator}/coins`)).status).toBe(502);
  });
});


describe('demo listings', () => {
  const demoDeps = () => deps(store, {}, {});

  it('shows labelled samples after the real listings while fewer than five are open, and keeps them out of the stats', async () => {
    const app = createApp(demoDeps());
    const { body } = await get(app, '/api/listings?sort=earned:desc');
    expect(body.total).toBe(9);
    const flags = body.items.map((i: any) => i.demo === true);
    expect(flags).toEqual([false, false, false, true, true, true, true, true, true]);
    for (const i of body.items.slice(3)) expect(i.symbol).toMatch(/^DEMO/);
    expect(body.facets.type).toEqual({ '': 9, fee: 6, lock: 3 });
    // sorted by bid ascending, real listings still come first
    const asc = (await get(app, '/api/listings?sort=bid:asc')).body.items.map((i: any) => i.demo === true);
    expect(asc.slice(0, 3)).toEqual([false, false, false]);
    expect((await get(app, '/api/stats')).body.listings).toBe(3);
  });

  it('serves a demo listing page, marked as a demo', async () => {
    const app = createApp(demoDeps());
    const demo = (await get(app, '/api/listings?type=fee')).body.items.find((i: any) => i.demo);
    const { status, body } = await get(app, `/api/listings/${demo.asset}`);
    expect(status).toBe(200);
    expect(body.demo).toBe(true);
    expect(body.listing.demo).toBe(true);
    expect(body.history).toHaveLength(30);
    expect(body.bids.length).toBe(demo.bids.count);
    const lock = (await get(app, '/api/listings?type=lock')).body.items.find((i: any) => i.demo);
    expect((await get(app, `/api/listings/${lock.asset}`)).body.lock.amount).toBeGreaterThan(0);
  });

  it('retires the samples for good once five real listings are open', async () => {
    const app = createApp(demoDeps());
    const demoAsset = (await get(app, '/api/listings')).body.items.find((i: any) => i.demo).asset;
    const extra = [listing('LstX1', 'So11111111111111111111111111111111111111112', 'fee', 5000, NOW), listing('LstX2', SELLER, 'fee', 5000, NOW)];
    store.replaceProgramState([feeListing, gradListing, lockListing, ...extra], []);
    const later = createApp(demoDeps());
    let body = (await get(later, '/api/listings')).body;
    expect(body.total).toBe(5);
    expect(body.items.some((i: any) => i.demo)).toBe(false);
    expect((await get(later, `/api/listings/${demoAsset}`)).status).toBe(404);
    // back under five: the samples stay retired
    store.replaceProgramState([feeListing], []);
    body = (await get(createApp(demoDeps()), '/api/listings')).body;
    expect(body.total).toBe(1);
  });

  it('can be turned off', async () => {
    const { body } = await get(createApp(deps(store, {}, { DEMO_LISTINGS: '0' })), '/api/listings');
    expect(body.total).toBe(3);
  });
});
