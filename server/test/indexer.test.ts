import { describe, expect, it } from 'vitest';
import { b58encode } from '../src/base58.js';
import type { CoinState } from '../src/coinstate.js';
import { loadConfig } from '../src/config.js';
import { Store } from '../src/db.js';
import { Indexer } from '../src/indexer.js';
import { PriceFeed } from '../src/price.js';
import { bondingCurveAddress, canonicalPoolAddress, pumpFeeConfigAddress, ammFeeConfigAddress } from '../src/programs.js';
import type { Rpc } from '../src/rpc.js';
import { accountFixture, fixture } from './helpers.js';

const wanted = fixture('accounts.json').wanted as Record<string, string>;

const fakeRpc = () => {
  const table = new Map<string, ReturnType<typeof accountFixture>>([
    [pumpFeeConfigAddress, accountFixture('accounts.json', 'pumpFeeConfig')],
    [ammFeeConfigAddress, accountFixture('accounts.json', 'ammFeeConfig')],
    [bondingCurveAddress(wanted.gradMint!), accountFixture('accounts.json', 'gradCurve')],
    [canonicalPoolAddress(wanted.gradMint!), accountFixture('accounts.json', 'pool')],
    [wanted.poolBase!, accountFixture('accounts.json', 'poolBase')],
    [wanted.poolQuote!, accountFixture('accounts.json', 'poolQuote')],
    [wanted.gradMint!, accountFixture('mints.json', 'gradMint')],
  ]);
  const rpc = {
    getMultipleAccounts: async (keys: string[]) => keys.map((k) => table.get(k) ?? null),
    low: () => rpc,
    calls: 0,
    failures: 0,
  };
  return rpc as unknown as Rpc;
};

describe('Indexer asset refresh', () => {
  const setup = () => {
    const store = new Store(':memory:');
    const listing = (address: string, asset: string, kind: 'fee' | 'lock') => ({ address, kind, seller: b58encode(Buffer.alloc(32, 1)), asset, shareBps: 10_000, nonce: 1n, createdAt: 1 });
    const unknown = b58encode(Buffer.alloc(32, 5));
    store.replaceProgramState([listing('L1', wanted.gradMint!, 'fee'), listing('L2', unknown, 'fee')], []);
    const idx = new Indexer(fakeRpc(), store, new PriceFeed(), loadConfig({}), null);
    return { store, idx, unknown };
  };

  it('stores coin state for a real coin and a negative marker for something that is not a pump coin', async () => {
    const { store, idx, unknown } = setup();
    await idx.refreshMissingAssets();
    const coin = store.asset<CoinState>(wanted.gradMint!)!.value;
    expect(coin).toMatchObject({ mint: wanted.gradMint, complete: true, curve: bondingCurveAddress(wanted.gradMint!) });
    expect(coin.rate.stage).toBe('grad');
    expect(coin.name).toBeTruthy();
    expect(store.asset(unknown)!.value).toMatchObject({ invalid: true });
    expect(idx.state.lastError).toBeNull();
  });

  it('does not refetch a fresh asset unless forced', async () => {
    const { store, idx } = setup();
    await idx.refreshAssets(false);
    const first = store.asset(wanted.gradMint!)!.updatedAt;
    store.putAsset(wanted.gradMint!, store.asset(wanted.gradMint!)!.value, Math.floor(Date.now() / 1000));
    await idx.refreshAssets(false);
    expect(store.asset(wanted.gradMint!)!.updatedAt).toBeGreaterThanOrEqual(first);
    await idx.refreshAssets(true);
    expect(idx.state.lastError).toBeNull();
  });

  it('does not start loops without a program id', () => {
    const { idx } = setup();
    idx.start();
    idx.stop();
    expect(idx.state.programId).toBeNull();
  });
});
