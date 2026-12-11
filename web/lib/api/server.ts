import type { Bid, Kind, Listing, ListingDetail, ListingsResponse, LockDetail, Money, Sold, SoldResponse, Stage, TokenInfo, WalletBid, WalletCoin, WalletLock } from './types';

/**
 * The read API's own response shapes (server/README.md) and their mapping to the view types the
 * pages use. This file is the one place the two meet: a server shape change breaks the mapper's
 * types and its test, not a page.
 */

export type SMoney = { lamports: string; usd: number | null };

export type SLock = {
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
};

export type SListing = {
  kind: Kind;
  asset: string;
  listing: string;
  seller: string;
  shareBps: number;
  createdAt: number;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  stage: Stage | null;
  earned30d: SMoney | null;
  earned30dComplete: boolean | null;
  creatorFeeBps: number | null;
  ratePerTradeBps: number | null;
  lock: SLock | null;
  bids: { count: number; highest: SMoney | null };
  demo?: true;
};

export type SBid = { address: string; bidder: string; amount: SMoney; shareBps: number; lockRemaining: string; createdAt: number; updatedAt: number };

export type SListingDetail = {
  listing: SListing;
  bids: SBid[];
  solUsd: number | null;
  history?: { day: string; ts: number; lamports: string; usd: number | null; total: SMoney }[];
  kpis?: { d1: SMoney; d30: SMoney; all: SMoney };
  lock?: SLock;
};

export type SListings = { items: SListing[]; total: number; page: number; pageSize: number; facets?: ListingsResponse['facets'] };

export type SSold = {
  listing: string;
  kind: Kind;
  asset: string;
  name: string | null;
  symbol: string | null;
  seller: string;
  buyer: string;
  shareBps: number;
  price: SMoney;
  fee: SMoney;
  sellerReceived: SMoney;
  earned30d: SMoney | null;
  signature: string;
  soldAt: number;
};

export type SWalletCoin = {
  mint: string;
  name: string | null;
  symbol: string | null;
  stage: Stage;
  earned30d: SMoney | null;
  rateBps: number | null;
  listable: boolean;
  reason: string;
  reasonText: string;
};

export type SWalletLock = {
  contract: string;
  mint: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  remaining: string;
  end: number;
  worthUsd: number | null;
  listable: boolean;
  reason: string;
  reasonText: string;
};

export type SWalletBid = {
  address: string;
  listing: string;
  asset: string | null;
  kind: Kind | null;
  name: string | null;
  symbol: string | null;
  amount: SMoney;
  shareBps: number;
  createdAt: number;
  updatedAt: number;
  status: WalletBid['status'];
};

export type SPrice = { solUsd: number; at: number; source: string; stale: boolean };

export type SToken = TokenInfo;

const money = (m: SMoney): Money => ({ usd: m.usd, lamports: m.lamports });

/** A token worth has no lamport side; it is expressed in SOL at the current price when one is known. */
const worth = (usd: number | null, solUsd: number | null): Money => ({
  usd,
  lamports: usd !== null && solUsd ? String(Math.round((usd / solUsd) * 1e9)) : '0',
});

/** A coin or token without readable metadata still needs a label: the start of its address. */
export const labelOf = (symbol: string | null, address: string) => symbol?.trim() || address.slice(0, 4).toUpperCase();

const tokensOf = (raw: string, decimals: number | null) => (decimals === null ? Number(raw) : Number(raw) / 10 ** decimals);

export function toListing(l: SListing, solUsd: number | null): Listing {
  const symbol = labelOf(l.symbol, l.lock?.mint ?? l.asset);
  const base: Listing = {
    asset: l.asset,
    kind: l.kind,
    seller: l.seller,
    symbol,
    name: l.name?.trim() || symbol,
    shareBps: l.shareBps,
    highestBid: l.bids.highest ? money(l.bids.highest) : null,
    bidCount: l.bids.count,
    createdAt: l.createdAt,
    ...(l.demo ? { demo: true } : {}),
  };
  if (l.kind === 'lock') {
    return {
      ...base,
      tokens: l.lock ? (l.lock.amount ?? tokensOf(l.lock.remaining, l.lock.decimals)) : undefined,
      worth: l.lock ? worth(l.lock.worthUsd, solUsd) : undefined,
      unlockAt: l.lock?.end,
    };
  }
  return {
    ...base,
    stage: l.stage ?? undefined,
    earned30d: l.earned30d ? money(l.earned30d) : undefined,
    ratePerTradeBps: l.ratePerTradeBps ?? undefined,
  };
}

export function toLockDetail(asset: string, symbol: string, k: SLock, solUsd: number | null, now = Math.floor(Date.now() / 1000)): LockDetail {
  const deposited = BigInt(k.deposited);
  const cliffAll = BigInt(k.cliffAmount) >= deposited;
  let released = 0n;
  if (now >= k.cliff) released += BigInt(k.cliffAmount);
  if (!cliffAll && k.period > 0 && now > k.start) {
    released += (BigInt(Math.floor((now - Math.max(k.start, k.cliff)) / k.period)) * BigInt(k.amountPerPeriod));
  }
  if (released > deposited) released = deposited;
  return {
    contract: asset,
    mint: k.mint,
    symbol,
    tokens: k.amount ?? tokensOf(k.remaining, k.decimals),
    worth: worth(k.worthUsd, solUsd),
    startAt: k.start,
    unlockAt: k.end,
    schedule: cliffAll ? 'cliff' : 'linear',
    releasedSoFar: tokensOf(released.toString(), k.decimals),
    cancelableBySender: k.flags.cancelableBySender,
    transferableByRecipient: k.flags.transferableByRecipient,
    remaining: k.remaining,
  };
}

const toBid = (b: SBid): Bid => ({ bidder: b.bidder, amount: money(b.amount), createdAt: b.createdAt, updatedAt: b.updatedAt });

export function toDetail(d: SListingDetail): ListingDetail {
  const listing = toListing(d.listing, d.solUsd);
  const out: ListingDetail = { listing, bids: d.bids.map(toBid) };
  if (d.listing.kind === 'fee') {
    if (d.history) out.history = d.history.map((h) => ({ usd: h.usd, lamports: h.lamports }));
    if (d.kpis) out.kpis = { d1: money(d.kpis.d1), d30: money(d.kpis.d30), all: money(d.kpis.all) };
  } else {
    const k = d.lock ?? d.listing.lock;
    if (k) out.lock = toLockDetail(d.listing.asset, listing.symbol, k, d.solUsd);
  }
  return out;
}

export const toListings = (r: SListings, solUsd: number | null): ListingsResponse => ({ items: r.items.map((l) => toListing(l, solUsd)), total: r.total, facets: r.facets });

export const toSold = (s: SSold): Sold => {
  const symbol = labelOf(s.symbol, s.asset);
  return { asset: s.asset, kind: s.kind, symbol, name: s.name?.trim() || symbol, shareBps: s.shareBps, price: money(s.price), seller: s.seller, buyer: s.buyer, soldAt: s.soldAt };
};

export const toSoldResponse = (r: { items: SSold[]; total: number }): SoldResponse => ({ items: r.items.map(toSold), total: r.total });

export const toWalletCoin = (c: SWalletCoin): WalletCoin => {
  const symbol = labelOf(c.symbol, c.mint);
  return {
    mint: c.mint,
    symbol,
    name: c.name?.trim() || symbol,
    stage: c.stage,
    earned30d: c.earned30d ? money(c.earned30d) : null,
    rateBps: c.rateBps,
    listable: c.listable,
    reason: c.listable ? undefined : c.reasonText,
  };
};

export const toWalletLock = (c: SWalletLock, solUsd: number | null): WalletLock => ({
  contract: c.contract,
  mint: c.mint,
  symbol: labelOf(c.symbol, c.mint),
  tokens: tokensOf(c.remaining, c.decimals),
  unlockAt: c.end,
  worth: worth(c.worthUsd, solUsd),
  listable: c.listable,
  reason: c.listable ? undefined : c.reasonText,
});

export const toWalletBid = (b: SWalletBid): WalletBid => ({
  listing: b.listing,
  asset: b.asset,
  kind: b.kind,
  symbol: b.symbol,
  amount: money(b.amount),
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
  status: b.status,
});
