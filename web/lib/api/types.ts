/** Every figure in USD carries its lamport value (lamports travel as decimal strings). `usd` is null only while no SOL price was ever available. */
export type Money = { usd: number | null; lamports: string };

export type Kind = 'fee' | 'lock';
export type Stage = 'curve' | 'grad';

export type Listing = {
  asset: string;
  kind: Kind;
  seller: string;
  symbol: string;
  name: string;
  /** Fee listings only. */
  stage?: Stage;
  /** Basis points of the creator fees for sale (fees) or 10000 (locks). */
  shareBps: number;
  /** Fee listings: what the share for sale paid in the last 30 days. */
  earned30d?: Money;
  /** Fee listings: the buyer's cut of every trade, in basis points of trade volume (e.g. 67 = 0.67%). */
  ratePerTradeBps?: number;
  /** Lock listings. */
  tokens?: number;
  worth?: Money;
  unlockAt?: number;
  highestBid: Money | null;
  bidCount: number;
  createdAt: number;
  /** A sample listing shown while the market is empty: not on chain, takes no bids. */
  demo?: boolean;
};

export type Bid = {
  bidder: string;
  amount: Money;
  createdAt: number;
  updatedAt: number;
};

/** One bid of a wallet, whatever state its listing is in; `open` bids can be accepted, the others only withdrawn (or, for `lock_dropped`, updated). */
export type WalletBid = {
  /** The listing PDA the bid was placed on; it outlives the listing account. */
  listing: string;
  asset: string | null;
  kind: Kind | null;
  symbol: string | null;
  amount: Money;
  createdAt: number;
  updatedAt: number;
  status: 'open' | 'stale_terms' | 'lock_dropped' | 'listing_gone';
};

export type LockDetail = {
  contract: string;
  mint: string;
  symbol: string;
  tokens: number;
  worth: Money;
  startAt: number;
  unlockAt: number;
  schedule: 'cliff' | 'linear';
  releasedSoFar: number;
  cancelableBySender: boolean;
  transferableByRecipient: boolean;
  /** Raw token units left in the lock (deposited minus withdrawn): a lock bid's `min_lock_remaining`. */
  remaining: string;
};

export type ListingDetail = {
  listing: Listing;
  bids: Bid[];
  /** Fee listings: 30 daily figures, oldest first, for the share on sale. */
  history?: Money[];
  kpis?: { d1: Money; d30: Money; all: Money };
  lock?: LockDetail;
};

export type ListingsResponse = {
  items: Listing[];
  total: number;
  facets?: { type?: Record<string, number>; stage?: Record<string, number> };
};

export type Sold = {
  asset: string;
  kind: Kind;
  symbol: string;
  name: string;
  shareBps: number;
  price: Money;
  seller: string;
  buyer: string;
  soldAt: number;
};

export type SoldResponse = { items: Sold[]; total: number };

export type Stats = { listings: number; waitingInBids: Money; soldThisWeek: number; paidOutThisWeek: Money };

export type WalletCoin = {
  mint: string;
  symbol: string;
  name: string;
  stage: Stage;
  /** Null while the coin's fees are not indexed (they are indexed once it is listed). */
  earned30d: Money | null;
  /** Buyer-side fee per trade for the whole creator share, in bps of volume. */
  rateBps: number | null;
  listable: boolean;
  reason?: string;
};

export type WalletLock = {
  contract: string;
  mint: string;
  symbol: string;
  tokens: number;
  unlockAt: number;
  worth: Money;
  listable: boolean;
  reason?: string;
};

export type PriceResponse = { usd: number };

/** The $devsale token page. Before the token exists, `address` and the buyback figures are null. */
export type TokenInfo = {
  address: string | null;
  boughtBack: Money | null;
  salesCount: number;
  burnedTokens: number | null;
  burnedPct: number | null;
  supply: number | null;
  lastBuyback: { amount: Money; at: number } | null;
  lastSale: Money | null;
  recent: { at: number; symbol: string; spent: Money; burned: number; tx: string }[];
};

export type ListingsQuery = {
  type?: '' | Kind;
  stage?: '' | Stage;
  emin?: number | null;
  emax?: number | null;
  q?: string;
  sort?: string;
  page?: number;
};

export const PAGE_SIZE = 12;
