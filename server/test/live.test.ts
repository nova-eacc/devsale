import { describe, expect, it } from 'vitest';
import { FeeConfigCache, fetchCoinState } from '../src/coinstate.js';
import { Store } from '../src/db.js';
import { feeWindows, syncInfo } from '../src/feeview.js';
import { FeeSync } from '../src/feesync.js';
import { PriceFeed } from '../src/price.js';
import { TokenBucket } from '../src/rate.js';
import { Rpc } from '../src/rpc.js';
import { decodeLock } from '../src/streamflow.js';
import { walletCoins, walletLocks } from '../src/wallet.js';
import { fixture, rawAccount } from './helpers.js';

const live = process.env.LIVE === '1';
const url = process.env.RPC_SOLANA_URL?.split(',')[0]?.trim() || 'https://api.mainnet-beta.solana.com';
const rps = process.env.RPC_SOLANA_URL ? 20 : 2;

describe.skipIf(!live)('live mainnet smoke (read-only)', () => {
  const rpc = new Rpc({ urls: [url], bucket: new TokenBucket(rps), retries: 12 });
  const wanted = fixture('accounts.json').wanted as Record<string, string>;

  it('reads the current SOL price from a public source', async () => {
    const p = await new PriceFeed().solUsd();
    expect(p).not.toBeNull();
    expect(p!.usd).toBeGreaterThan(1);
    expect(p!.stale).toBe(false);
  }, 30_000);

  it('reads a graduated pump coin: state, tier rate and the first page of fee history', async () => {
    const configs = await new FeeConfigCache().get(rpc);
    const state = await fetchCoinState(rpc, wanted.gradMint!, configs);
    expect(state).not.toBeNull();
    expect(state!.complete).toBe(true);
    expect(state!.rate.stage).toBe('grad');
    expect(state!.rate.creatorFeeBps).toBeGreaterThanOrEqual(5);
    expect(state!.rate.creatorFeeBps).toBeLessThanOrEqual(95);
    expect(state!.name).toBeTruthy();

    const store = new Store(':memory:');
    const sync = new FeeSync(rpc, store, { maxBackfillTx: 16, concurrency: process.env.RPC_SOLANA_URL ? 6 : 1, chunk: 8 });
    for (let r = await sync.syncMint(wanted.gradMint!); r.backlog; r = await sync.syncMint(wanted.gradMint!));
    const now = Math.floor(Date.now() / 1000);
    const w = feeWindows(store, wanted.gradMint!, now);
    const info = syncInfo(store, wanted.gradMint!, now);
    expect(info.trades).toBeGreaterThan(0);
    expect(w.all).toBeGreaterThan(0n);
    expect(w.history).toHaveLength(30);
    expect(w.all).toBeGreaterThanOrEqual(w.d30);
    expect(w.d30).toBeGreaterThanOrEqual(w.d1);
  }, 180_000);

  it('lists a wallet\'s Streamflow locks with reasons', async () => {
    const contract = fixture('locks.json').contracts[0];
    const lock = decodeLock(rawAccount(contract).data)!;
    const out = await walletLocks(rpc, new Store(':memory:'), new PriceFeed(), lock.recipient);
    expect(out.items.some((i) => i.contract === contract.address)).toBe(true);
    for (const i of out.items) expect(i.reasonText).toBeTruthy();
  }, 60_000);

  it('finds the pump coins a wallet created with one getProgramAccounts call', async () => {
    const { decodeBondingCurve } = await import('../src/programs.js');
    const curve = decodeBondingCurve(rawAccount(fixture('accounts.json').accounts.gradCurve).data)!;
    const out = await walletCoins(rpc, new Store(':memory:'), curve.creator);
    expect(out.items.length + out.unresolved).toBeGreaterThan(0);
    for (const i of out.items) expect(i.reasonText).toBeTruthy();
  }, 240_000);
});
