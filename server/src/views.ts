import type { BidRow, ListingRow, Store } from './db.js';
import type { CoinState, LockState } from './coinstate.js';
import { buyerRateBps, lamportsToUsd, shareOf } from './fees.js';
import { feeWindows, syncInfo } from './feeview.js';
import type { ListingView, Money } from './query.js';

export type AssetState = CoinState | LockState | { invalid: true; updatedAt: number };
export const isCoin = (a: AssetState | undefined): a is CoinState => !!a && 'mint' in a;
export const isLock = (a: AssetState | undefined): a is LockState => !!a && 'contract' in a;

export const money = (lamports: bigint, solUsd: number | null): Money => ({
  lamports: lamports.toString(),
  usd: solUsd === null ? null : lamportsToUsd(lamports, solUsd),
});

export type BidStatus = 'open' | 'stale_terms' | 'lock_dropped';

export function bidStatus(b: BidRow, l: ListingRow, asset?: AssetState): BidStatus {
  if (b.listing !== l.address || b.listingNonce !== l.nonce || b.shareBps !== l.shareBps) return 'stale_terms';
  if (l.kind === 'lock' && isLock(asset) && asset.remaining < b.lockRemaining) return 'lock_dropped';
  return 'open';
}

export const bidIsValid = (b: BidRow, l: ListingRow, asset?: AssetState) => bidStatus(b, l, asset) === 'open';

export interface ListingContext {
  listing: ListingRow;
  asset: AssetState | undefined;
  bids: BidRow[];
}

export function contexts(store: Store): ListingContext[] {
  const bids = store.bids();
  return store.listings().map((listing) => {
    const asset = store.asset<AssetState>(listing.asset)?.value;
    return {
      listing,
      asset,
      bids: bids
        .filter((b) => bidIsValid(b, listing, asset))
        .sort((a, b) => (a.amount === b.amount ? a.createdAt - b.createdAt : a.amount > b.amount ? -1 : 1)),
    };
  });
}

export interface PublicListing {
  kind: 'fee' | 'lock';
  asset: string;
  listing: string;
  seller: string;
  shareBps: number;
  createdAt: number;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  stage: 'curve' | 'grad' | null;
  earned30d: Money | null;
  earned30dComplete: boolean | null;
  creatorFeeBps: number | null;
  ratePerTradeBps: number | null;
  lock: PublicLock | null;
  bids: { count: number; highest: Money | null };
  /** Present only on sample listings (demo.ts). */
  demo?: true;
}

export interface PublicLock {
  mint: string;
  decimals: number | null;
  remaining: string;
  amount: number | null;
  start: number;
  end: number;
  cliff: number;
  cliffAmount: string;
  period: number;
  amountPerPeriod: string;
  deposited: string;
  withdrawn: string;
  sender: string;
  streamName: string;
  worthUsd: number | null;
  flags: { cancelableBySender: boolean; transferableByRecipient: boolean; transferableBySender: boolean; pausable: boolean; canUpdateRate: boolean };
}

export function publicLock(a: LockState, priceUsd: number | undefined): PublicLock {
  const amount = a.decimals === null ? null : Number(a.remaining) / 10 ** a.decimals;
  return {
    mint: a.lock.mint,
    decimals: a.decimals,
    remaining: a.remaining.toString(),
    amount,
    start: a.lock.start,
    end: a.lock.end,
    cliff: a.lock.cliff,
    cliffAmount: a.lock.cliffAmount.toString(),
    period: a.lock.period,
    amountPerPeriod: a.lock.amountPerPeriod.toString(),
    deposited: a.lock.deposited.toString(),
    withdrawn: a.lock.withdrawn.toString(),
    sender: a.lock.sender,
    streamName: a.lock.name,
    worthUsd: amount !== null && priceUsd ? Math.round(amount * priceUsd * 100) / 100 : null,
    flags: {
      cancelableBySender: a.lock.cancelableBySender,
      transferableByRecipient: a.lock.transferableByRecipient,
      transferableBySender: a.lock.transferableBySender,
      pausable: a.lock.pausable,
      canUpdateRate: a.lock.canUpdateRate,
    },
  };
}

export function buildListing(store: Store, c: ListingContext, solUsd: number | null, tokenUsd: Map<string, number>, now: number): { pub: PublicListing; view: ListingView } {
  const { listing: l, asset, bids } = c;
  const coin = isCoin(asset) ? asset : null;
  const lockState = isLock(asset) ? asset : null;
  let earned: bigint | null = null;
  let complete: boolean | null = null;
  if (l.kind === 'fee') {
    const w = feeWindows(store, l.asset, now);
    earned = shareOf(w.d30, l.shareBps);
    complete = syncInfo(store, l.asset, now).window30dComplete;
  }
  const lock = lockState ? publicLock(lockState, tokenUsd.get(lockState.lock.mint)) : null;
  const highest = bids[0]?.amount ?? null;
  const pub: PublicListing = {
    kind: l.kind,
    asset: l.asset,
    listing: l.address,
    seller: l.seller,
    shareBps: l.shareBps,
    createdAt: l.createdAt,
    name: coin?.name ?? lockState?.name ?? null,
    symbol: coin?.symbol ?? lockState?.symbol ?? null,
    uri: coin?.uri ?? lockState?.uri ?? null,
    stage: coin ? (coin.complete ? 'grad' : 'curve') : null,
    earned30d: earned === null ? null : money(earned, solUsd),
    earned30dComplete: complete,
    creatorFeeBps: coin ? coin.rate.creatorFeeBps : null,
    ratePerTradeBps: coin ? buyerRateBps(coin.rate.creatorFeeBps, l.shareBps) : null,
    lock,
    bids: { count: bids.length, highest: highest === null ? null : money(highest, solUsd) },
  };
  const view: ListingView = {
    kind: l.kind,
    asset: l.asset,
    name: pub.name,
    symbol: pub.symbol,
    stage: pub.stage,
    createdAt: l.createdAt,
    earned,
    earnedUsd: pub.earned30d?.usd ?? null,
    highestBid: highest,
    bidCount: bids.length,
    unlockAt: lock ? lock.end : null,
    worthUsd: lock?.worthUsd ?? null,
  };
  return { pub, view };
}
