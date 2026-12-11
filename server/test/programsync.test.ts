import { beforeEach, describe, expect, it } from 'vitest';
import { b58encode } from '../src/base58.js';
import { Store } from '../src/db.js';
import { devsale } from '../src/devsale.js';
import { EVENT_CPI_TAG, idlDiscriminator } from '../src/idl.js';
import { scanProgramEvents, syncProgramState } from '../src/programsync.js';
import type { Rpc, RpcAccount, RpcTx, SigInfo } from '../src/rpc.js';

const PROGRAM = b58encode(Buffer.alloc(32, 7));
const key = (n: number) => b58encode(Buffer.alloc(32, n));
const pk = (n: number) => Buffer.alloc(32, n);
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const account = (data: Buffer): RpcAccount => ({ lamports: 1, owner: PROGRAM, executable: false, data });

const listing = (kind: number, asset: number) => Buffer.concat([idlDiscriminator(devsale, 'accounts', 'Listing'), Buffer.from([kind]), pk(1), pk(asset), u16(10_000), u64(1n), i64(100), Buffer.from([1])]);
const bid = Buffer.concat([idlDiscriminator(devsale, 'accounts', 'Bid'), pk(10), pk(11), u64(10_000_000n), u64(1n), u16(10_000), u64(0n), i64(1), i64(2), Buffer.from([1])]);

const soldTx = (sig: string, price: bigint): RpcTx => {
  const body = Buffer.concat([pk(10), Buffer.from([0]), pk(20), pk(1), pk(30), u64(price), u64(price / 10n), u16(10_000)]);
  const data = b58encode(Buffer.concat([EVENT_CPI_TAG, idlDiscriminator(devsale, 'events', 'Sold'), body]));
  return {
    slot: 1,
    blockTime: 1_800_000_000,
    meta: { err: null, innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, accounts: [], data }] }], loadedAddresses: { writable: [], readonly: [] } },
    transaction: { signatures: [sig], message: { accountKeys: [key(9), PROGRAM], instructions: [] } },
  };
};

let store: Store;
beforeEach(() => {
  store = new Store(':memory:');
});

describe('syncProgramState', () => {
  it('splits program accounts into listings and bids and replaces the previous snapshot', async () => {
    const rpc = {
      getProgramAccounts: async () => [
        { pubkey: 'L1', account: account(listing(0, 20)) },
        { pubkey: 'L2', account: account(listing(1, 21)) },
        { pubkey: 'B1', account: account(bid) },
        { pubkey: 'junk', account: account(Buffer.alloc(40)) },
      ],
    } as unknown as Rpc;
    expect(await syncProgramState(rpc, store, PROGRAM)).toEqual({ listings: 2, bids: 1 });
    expect(store.listings().map((l) => [l.address, l.kind]).sort()).toEqual([['L1', 'fee'], ['L2', 'lock']]);
    expect(store.bids()[0]).toMatchObject({ address: 'B1', amount: 10_000_000n });
    const empty = { getProgramAccounts: async () => [] } as unknown as Rpc;
    await syncProgramState(empty, store, PROGRAM);
    expect(store.listings()).toEqual([]);
    expect(store.bids()).toEqual([]);
  });
});

describe('scanProgramEvents', () => {
  const chain = (sigs: string[], txs: Record<string, RpcTx>) =>
    ({
      getSignatures: async (_a: string, o: { until?: string; before?: string; limit?: number }) => {
        const all: SigInfo[] = sigs.map((s, i) => ({ signature: s, slot: 100 - i, err: null, blockTime: 1_800_000_000 }));
        let start = o.before ? all.findIndex((s) => s.signature === o.before) + 1 : 0;
        let end = o.until ? all.findIndex((s) => s.signature === o.until) : all.length;
        if (end < 0) end = all.length;
        return all.slice(start, end);
      },
      getTransaction: async (s: string) => txs[s] ?? null,
    }) as unknown as Rpc;

  it('records sales once, advances its cursor and only reads new signatures afterwards', async () => {
    const txs = { s1: soldTx('s1', 1_000_000_000n), s2: soldTx('s2', 2_000_000_000n) };
    expect(await scanProgramEvents(chain(['s2', 's1'], txs), store, PROGRAM)).toBe(2);
    expect(store.sold().map((s) => [s.signature, s.price])).toEqual([['s1', 1_000_000_000n], ['s2', 2_000_000_000n]].sort());
    expect(store.sold()[0]).toMatchObject({ kind: 'fee', fee: 100_000_000n, shareBps: 10_000, ts: 1_800_000_000 });
    expect(await scanProgramEvents(chain(['s2', 's1'], txs), store, PROGRAM)).toBe(0);
    expect(store.sold()).toHaveLength(2);
    const more = { ...txs, s3: soldTx('s3', 3_000_000_000n) };
    expect(await scanProgramEvents(chain(['s3', 's2', 's1'], more), store, PROGRAM)).toBe(1);
    expect(store.sold()).toHaveLength(3);
  });

  it('ignores transactions without a Sold event', async () => {
    const tx = soldTx('s1', 1n);
    tx.meta!.innerInstructions = [];
    expect(await scanProgramEvents(chain(['s1'], { s1: tx }), store, PROGRAM)).toBe(0);
    expect(store.sold()).toEqual([]);
  });
});
