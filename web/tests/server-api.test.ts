import { describe, expect, it } from 'vitest';
import { labelOf, toDetail, toListing, toLockDetail, toSold, toWalletBid, toWalletCoin, toWalletLock, type SListing, type SLock } from '@/lib/api/server';

const SOL = 1_000_000_000;
const lock: SLock = {
  mint: 'LockMint1111111111111111111111111111111111',
  decimals: 6,
  remaining: '5000000000000',
  amount: 5_000_000,
  start: 2_000_000_000,
  end: 2_000_000_000,
  cliff: 2_000_000_000,
  cliffAmount: '5000000000000',
  period: 1,
  amountPerPeriod: '1',
  deposited: '5000000000000',
  withdrawn: '0',
  sender: 'Sender11111111111111111111111111111111111111',
  streamName: 'team lock',
  worthUsd: null,
  flags: { cancelableBySender: false, transferableByRecipient: true, transferableBySender: false, pausable: false, canUpdateRate: false },
};

const fee: SListing = {
  kind: 'fee',
  asset: 'Mint111111111111111111111111111111111111111',
  listing: 'Listing11111111111111111111111111111111111',
  seller: 'Seller1111111111111111111111111111111111111',
  shareBps: 7000,
  createdAt: 1_765_000_000,
  name: 'devsale curve',
  symbol: 'CURVE',
  uri: null,
  stage: 'curve',
  earned30d: { lamports: String(2 * SOL), usd: 400 },
  earned30dComplete: true,
  creatorFeeBps: 30,
  ratePerTradeBps: 21,
  lock: null,
  bids: { count: 2, highest: { lamports: String(SOL), usd: 200 } },
};

describe('server response mapping', () => {
  it('maps a fee listing card', () => {
    expect(toListing(fee, 200)).toEqual({
      asset: fee.asset, kind: 'fee', seller: fee.seller, symbol: 'CURVE', name: 'devsale curve', shareBps: 7000,
      stage: 'curve', earned30d: { usd: 400, lamports: String(2 * SOL) }, ratePerTradeBps: 21,
      highestBid: { usd: 200, lamports: String(SOL) }, bidCount: 2, createdAt: fee.createdAt,
    });
  });

  it('maps a lock card and keeps a token without metadata labelled by its mint', () => {
    const l = toListing({ ...fee, kind: 'lock', asset: 'Contract11111111111111111111111111111111111', shareBps: 10000, name: null, symbol: null, stage: null, earned30d: null, ratePerTradeBps: null, lock }, 200);
    expect(l).toMatchObject({ kind: 'lock', symbol: 'LOCK', name: 'LOCK', tokens: 5_000_000, unlockAt: lock.end, worth: { usd: null, lamports: '0' } });
    expect(labelOf('  ', 'abcd123')).toBe('ABCD');
  });

  it('carries the raw remaining tokens a lock bid needs, and reads the schedule', () => {
    const before = toLockDetail('C', 'X', lock, 200, lock.cliff - 10);
    expect(before).toMatchObject({ remaining: '5000000000000', schedule: 'cliff', releasedSoFar: 0, tokens: 5_000_000, transferableByRecipient: true });
    expect(toLockDetail('C', 'X', lock, 200, lock.cliff + 10).releasedSoFar).toBe(5_000_000);
    const linear = { ...lock, cliffAmount: '0', period: 10, amountPerPeriod: '1000000' };
    expect(toLockDetail('C', 'X', linear, 200, lock.start + 100)).toMatchObject({ schedule: 'linear', releasedSoFar: 10 });
  });

  it('maps a listing page with history, kpis and bids', () => {
    const d = toDetail({
      listing: fee,
      solUsd: 200,
      bids: [{ address: 'B', bidder: 'Bidder', amount: { lamports: String(SOL), usd: 200 }, shareBps: 7000, lockRemaining: '0', createdAt: 1, updatedAt: 2 }],
      history: [{ day: '2026-12-09', ts: 1, lamports: '5', usd: null, total: { lamports: '7', usd: null } }],
      kpis: { d1: { lamports: '1', usd: 1 }, d30: { lamports: '2', usd: 2 }, all: { lamports: '3', usd: 3 } },
    });
    expect(d.bids).toEqual([{ bidder: 'Bidder', amount: { usd: 200, lamports: String(SOL) }, createdAt: 1, updatedAt: 2 }]);
    expect(d.history).toEqual([{ usd: null, lamports: '5' }]);
    expect(d.kpis?.all).toEqual({ usd: 3, lamports: '3' });
    expect(d.lock).toBeUndefined();
  });

  it('maps sold rows, wallet coins, locks and bids', () => {
    expect(toSold({ listing: 'L', kind: 'fee', asset: 'Asset', name: null, symbol: 'CURVE', seller: 'S', buyer: 'B', shareBps: 7000, price: { lamports: '1', usd: 1 }, fee: { lamports: '0', usd: 0 }, sellerReceived: { lamports: '1', usd: 1 }, earned30d: null, signature: 'sig', soldAt: 9 }))
      .toEqual({ asset: 'Asset', kind: 'fee', symbol: 'CURVE', name: 'CURVE', shareBps: 7000, price: { usd: 1, lamports: '1' }, seller: 'S', buyer: 'B', soldAt: 9 });
    expect(toWalletCoin({ mint: 'M', name: 'n', symbol: 'HOLDR', stage: 'curve', earned30d: null, rateBps: 30, listable: false, reason: 'holder_reward', reasonText: 'holder-reward coins cannot split their creator fees' }))
      .toMatchObject({ listable: false, reason: 'holder-reward coins cannot split their creator fees', earned30d: null, rateBps: 30 });
    expect(toWalletLock({ contract: 'C', mint: 'M', name: null, symbol: null, decimals: 6, remaining: '2500000', end: 5, worthUsd: 50, listable: true, reason: 'listable', reasonText: 'ready to list' }, 200))
      .toEqual({ contract: 'C', mint: 'M', symbol: 'M', tokens: 2.5, unlockAt: 5, worth: { usd: 50, lamports: String(SOL / 4) }, listable: true, reason: undefined });
    expect(toWalletBid({ address: 'B', listing: 'L', asset: null, kind: null, name: null, symbol: null, amount: { lamports: '9', usd: null }, shareBps: 7000, createdAt: 1, updatedAt: 2, status: 'listing_gone' }))
      .toEqual({ listing: 'L', asset: null, kind: null, symbol: null, amount: { usd: null, lamports: '9' }, createdAt: 1, updatedAt: 2, status: 'listing_gone' });
  });
});
