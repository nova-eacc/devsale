import { beforeEach, describe, expect, it } from 'vitest';
import { b58decode, b58encode } from '../src/base58.js';
import { Store } from '../src/db.js';
import { feeWindows, syncInfo } from '../src/feeview.js';
import { FeeSync, mapPool } from '../src/feesync.js';
import { HOUR } from '../src/fees.js';
import { AMM_EVENTS, PUMP_EVENTS, bondingCurveAddress, canonicalPoolAddress, extractEvents } from '../src/programs.js';
import type { Rpc, RpcTx, SigInfo } from '../src/rpc.js';
import { txFixtures } from './helpers.js';

const { curve, amm } = txFixtures();
const base = curve[0]!;
const baseEvent = extractEvents(base, [PUMP_EVENTS])[0]!.data;
const MINT = baseEvent.mint as string;
const FEE = baseEvent.creator_fee as bigint;
const T0 = 1_796_800_000;

const retime = (tx: RpcTx, ts: number, sig: string, eventOffset: number): RpcTx => {
  const t = structuredClone(tx);
  t.blockTime = ts;
  t.transaction.signatures = [sig];
  for (const inner of t.meta!.innerInstructions!) {
    for (const ix of inner.instructions) {
      const raw = b58decode(ix.data);
      if (raw.subarray(0, 8).toString('hex') === 'e445a52e51cb9a1d') {
        raw.writeBigInt64LE(BigInt(ts), eventOffset);
        ix.data = b58encode(raw);
      }
    }
  }
  return t;
};

class FakeChain {
  sigs = new Map<string, SigInfo[]>();
  txs = new Map<string, RpcTx | null>();
  calls = 0;
  failAfter = Infinity;
  add(addr: string, count: number, make: (i: number) => { ts: number; tx: RpcTx | null; err?: boolean }, startIndex = 0) {
    const list = this.sigs.get(addr) ?? [];
    const fresh: SigInfo[] = [];
    for (let i = startIndex; i < startIndex + count; i++) {
      const m = make(i);
      const signature = `${addr.slice(0, 4)}-${i}`;
      fresh.push({ signature, slot: i, err: m.err ? {} : null, blockTime: m.ts });
      this.txs.set(signature, m.tx);
    }
    fresh.sort((a, b) => b.blockTime! - a.blockTime!);
    this.sigs.set(addr, [...fresh, ...list]);
  }
  rpc(): Rpc {
    return {
      getSignatures: async (addr: string, o: { before?: string; until?: string; limit?: number } = {}) => {
        const list = this.sigs.get(addr) ?? [];
        let start = o.before ? list.findIndex((s) => s.signature === o.before) + 1 : 0;
        let end = o.until ? list.findIndex((s) => s.signature === o.until) : list.length;
        if (end < 0) end = list.length;
        return list.slice(start, end).slice(0, o.limit ?? 1000);
      },
      getTransaction: async (sig: string) => {
        if (++this.calls > this.failAfter) throw new Error('boom');
        return this.txs.get(sig) ?? null;
      },
    } as unknown as Rpc;
  }
}

const curveTx = (i: number, ts = T0 - i * 600) => retime(base, ts, `tx-${ts}-${i}`, 97);
const curveAddr = bondingCurveAddress(MINT);

let store: Store;
beforeEach(() => {
  store = new Store(':memory:');
});

const total = () => store.feeTotals(MINT).fee;

describe('FeeSync on the curve', () => {
  it('backfills a short history in one pass and marks it done', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 25, (i) => ({ ts: T0 - i * 600, tx: curveTx(i) }));
    const r = await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 4 }).syncMint(MINT);
    expect(r.backlog).toBe(false);
    expect(total()).toBe(25n * FEE);
    expect(store.feeTotals(MINT).trades).toBe(25);
    const c = store.feeCursor(MINT, curveAddr)!;
    expect(c.done).toBe(true);
    expect(c.partialSince).toBeNull();
    expect(c.newestSig).toBe(chain.sigs.get(curveAddr)![0]!.signature);
  });

  it('puts fees into the right hours', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 12, (i) => ({ ts: T0 - i * 600, tx: curveTx(i) }));
    await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 4 }).syncMint(MINT);
    const rows = store.feeHours(MINT, 0);
    const expected = new Map<number, bigint>();
    for (let i = 0; i < 12; i++) expected.set(Math.floor((T0 - i * 600) / HOUR), (expected.get(Math.floor((T0 - i * 600) / HOUR)) ?? 0n) + FEE);
    expect(rows.map((r) => [r.hour, r.fee])).toEqual([...expected.entries()].sort((a, b) => a[0] - b[0]));
  });

  it('picks up only new signatures on the next pass (no double counting)', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 10, (i) => ({ ts: T0 - (i + 5) * 600, tx: curveTx(i + 5) }), 5);
    const sync = new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 4 });
    await sync.syncMint(MINT);
    expect(total()).toBe(10n * FEE);
    await sync.syncMint(MINT);
    expect(total()).toBe(10n * FEE);
    chain.add(curveAddr, 5, (i) => ({ ts: T0 - i * 600, tx: curveTx(i) }), 0);
    const r = await sync.syncMint(MINT);
    expect(r.processed).toBe(5);
    expect(total()).toBe(15n * FEE);
    await sync.syncMint(MINT);
    expect(total()).toBe(15n * FEE);
  });

  it('walks several pages and chunks, exactly once each', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 2300, (i) => ({ ts: T0 - i * 60, tx: curveTx(i, T0 - i * 60) }));
    const sync = new FeeSync(chain.rpc(), store, { maxBackfillTx: 1_000_000, concurrency: 16, chunk: 300 });
    let passes = 0;
    for (let r = await sync.syncMint(MINT); r.backlog; r = await sync.syncMint(MINT)) passes++;
    expect(passes).toBeGreaterThanOrEqual(2);
    expect(total()).toBe(2300n * FEE);
    expect(store.feeCursor(MINT, curveAddr)!.done).toBe(true);
    expect(chain.calls).toBe(2300);
  });

  it('bounds an enormous history and reports where all-time starts', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 2000, (i) => ({ ts: T0 - i * 60, tx: curveTx(i, T0 - i * 60) }));
    const sync = new FeeSync(chain.rpc(), store, { maxBackfillTx: 700, concurrency: 8, chunk: 250 });
    for (let r = await sync.syncMint(MINT); r.backlog; r = await sync.syncMint(MINT));
    const c = store.feeCursor(MINT, curveAddr)!;
    expect(c.done).toBe(true);
    expect(c.processed).toBe(750);
    expect(total()).toBe(750n * FEE);
    expect(c.partialSince).toBe(T0 - 749 * 60);
    const info = syncInfo(store, MINT, T0);
    expect(info.allTimeComplete).toBe(false);
    expect(info.allTimePartialSince).toBe(T0 - 749 * 60);
  });

  it('resumes after a failure without losing or repeating a transaction', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 900, (i) => ({ ts: T0 - i * 60, tx: curveTx(i, T0 - i * 60) }));
    const sync = new FeeSync(chain.rpc(), store, { maxBackfillTx: 1_000_000, concurrency: 4, chunk: 100 });
    chain.failAfter = 450;
    await expect(sync.syncMint(MINT)).rejects.toThrow('boom');
    expect(total() % FEE).toBe(0n);
    expect(total()).toBeLessThan(900n * FEE);
    chain.failAfter = Infinity;
    for (let r = await sync.syncMint(MINT); r.backlog; r = await sync.syncMint(MINT));
    expect(total()).toBe(900n * FEE);
  });

  it('skips failed transactions and notes missing ones as a partial history', async () => {
    const chain = new FakeChain();
    chain.add(curveAddr, 10, (i) => ({ ts: T0 - i * 600, tx: i === 3 ? null : curveTx(i), err: i === 5 }));
    await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 4 }).syncMint(MINT);
    expect(total()).toBe(8n * FEE);
    expect(store.feeCursor(MINT, curveAddr)!.partialSince).toBe(T0 - 3 * 600);
  });

  it('ignores trades of other coins found in the same transactions', async () => {
    const other = extractEvents(curve[1]!, [PUMP_EVENTS])[0]!.data.mint as string;
    expect(other).not.toBe(MINT);
    const chain = new FakeChain();
    chain.add(curveAddr, 3, (i) => ({ ts: T0 - i * 60, tx: i === 1 ? curve[1]! : curveTx(i) }));
    await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 2 }).syncMint(MINT);
    expect(total()).toBe(2n * FEE);
  });
});

describe('FeeSync on the PumpSwap pool', () => {
  const ammTx = amm[0]!;
  const ev = extractEvents(ammTx, [AMM_EVENTS])[0]!.data;
  const pool = ev.pool as string;

  it('reads coin_creator_fee from Buy/Sell events of the canonical pool only', async () => {
    const gradMint = (await import('./helpers.js')).fixture('accounts.json').wanted.gradMint as string;
    expect(canonicalPoolAddress(gradMint)).toBe(pool);
    const chain = new FakeChain();
    chain.add(pool, 2, (i) => ({ ts: T0 - i * 60, tx: i === 0 ? ammTx : amm[1]! }));
    await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 2 }).syncMint(gradMint);
    expect(store.feeTotals(gradMint).fee).toBe(ev.coin_creator_fee as bigint);
    expect(syncInfo(store, gradMint, T0).state).toBe('pending');
  });
});

describe('fee views', () => {
  it('reports pending until a cursor exists, then 30 day coverage', async () => {
    expect(syncInfo(store, MINT, T0).state).toBe('pending');
    const chain = new FakeChain();
    chain.add(curveAddr, 5, (i) => ({ ts: T0 - i * 600, tx: curveTx(i) }));
    await new FeeSync(chain.rpc(), store, { maxBackfillTx: 10_000, concurrency: 2 }).syncMint(MINT);
    const info = syncInfo(store, MINT, T0);
    expect(info).toMatchObject({ state: 'ready', window30dComplete: true, allTimeComplete: true, allTimePartialSince: null });
    expect(info.trades).toBe(5);
    const w = feeWindows(store, MINT, T0);
    expect(w.all).toBe(5n * FEE);
    expect(w.d30).toBe(5n * FEE);
    expect(w.d1).toBe(5n * FEE);
  });
});

describe('mapPool', () => {
  it('preserves order and respects the concurrency bound', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapPool([1, 2, 3, 4, 5, 6, 7, 8], 3, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16]);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
