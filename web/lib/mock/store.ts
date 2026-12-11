import type { Bid, Listing, ListingDetail, ListingsQuery, ListingsResponse, Sold, SoldResponse, Stats, TokenInfo, WalletBid, WalletCoin, WalletLock } from '../api/types';
import { PublicKey } from '@solana/web3.js';
import { listingPda } from '../chain/idl';
import { PAGE_SIZE } from '../api/types';
import { invalidate } from '../api/query';
import { env } from '../env';
import { queryListings } from '../listings-query';
import { MOCK_SOL_USD, addressFor, buildListings, buildSold, buildToken, makeRng, money, walletCoinsFor, walletLocksFor } from './data';

const lamportsToUsd = (l: bigint) => (Number(l) / 1e9) * MOCK_SOL_USD;
const nowS = () => Math.floor(Date.now() / 1000);

export class MockStore {
  private details = new Map<string, ListingDetail>();
  private soldList: Sold[];
  private token: TokenInfo;
  price = MOCK_SOL_USD;
  /** Lamports an address holds in the mock chain; the e2e wallet starts funded. */
  balances = new Map<string, bigint>();

  constructor() {
    const seed = buildListings();
    // The last two act as demo listings, so the demo label and page are exercised in development and e2e.
    for (const e of seed.slice(-2)) {
      e.listing.demo = true;
      e.listing.symbol = `DEMO${e.listing.symbol}`;
      e.detail.listing = e.listing;
    }
    seed.forEach((e) => this.details.set(e.listing.asset, e.detail));
    this.soldList = buildSold(seed.filter((e) => !e.listing.demo));
    this.token = buildToken();
  }

  private all(): Listing[] {
    return [...this.details.values()].map((d) => d.listing);
  }

  assets(): string[] {
    return [...this.details.keys()];
  }

  stats(): Stats {
    const waiting = [...this.details.values()].reduce((a, d) => a + d.bids.reduce((s, b) => s + (b.amount.usd ?? 0), 0), 0);
    const paid = this.soldList.reduce((a, s) => a + (s.price.usd ?? 0), 0) * 0.9 * 3;
    return { listings: this.all().filter((l) => !l.demo).length, waitingInBids: money(Math.round(waiting)), soldThisWeek: 63, paidOutThisWeek: money(Math.round(paid)) };
  }

  listings(q: ListingsQuery): ListingsResponse {
    return queryListings(this.all(), q);
  }

  detail(asset: string): ListingDetail | null {
    return this.details.get(asset) ?? null;
  }

  sold(page = 1): SoldResponse {
    const p = Math.max(1, page);
    return { items: this.soldList.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE), total: this.soldList.length };
  }

  walletCoins(pubkey: string): WalletCoin[] {
    return walletCoinsFor(pubkey).filter((c) => !this.details.has(c.mint) && !this.soldList.some((s) => s.asset === c.mint));
  }

  walletLocks(pubkey: string): WalletLock[] {
    return walletLocksFor(pubkey).filter((c) => !this.details.has(c.contract));
  }

  /** The mock chain closes bids with their listing, so every bid it still holds is open. */
  walletBids(pubkey: string): WalletBid[] {
    return [...this.details.values()].flatMap((d) =>
      d.bids
        .filter((b) => b.bidder === pubkey)
        .map((b) => ({
          listing: listingPda(new PublicKey(d.listing.asset)).toBase58(),
          asset: d.listing.asset,
          kind: d.listing.kind,
          symbol: d.listing.symbol,
          amount: b.amount,
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
          status: 'open' as const,
        })),
    );
  }

  tokenInfo(): TokenInfo {
    return this.token;
  }

  balance(address: string): bigint {
    return this.balances.get(address) ?? 25_000_000_000n;
  }

  private refreshListing(d: ListingDetail) {
    d.bids.sort((a, b) => Number(BigInt(b.amount.lamports) - BigInt(a.amount.lamports)));
    d.listing = { ...d.listing, highestBid: d.bids[0]?.amount ?? null, bidCount: d.bids.length };
  }

  placeBid(asset: string, bidder: string, lamports: bigint, at = nowS()) {
    const d = this.details.get(asset);
    if (!d) throw new Error('listing not found');
    if (d.bids.some((b) => b.bidder === bidder)) throw new Error('bid already exists');
    const amount = { usd: Math.round(lamportsToUsd(lamports) * 100) / 100, lamports: lamports.toString() };
    d.bids.push({ bidder, amount, createdAt: at, updatedAt: at });
    this.refreshListing(d);
  }

  updateBid(asset: string, bidder: string, lamports: bigint, at = nowS()) {
    const b = this.bid(asset, bidder);
    b.amount = { usd: Math.round(lamportsToUsd(lamports) * 100) / 100, lamports: lamports.toString() };
    b.updatedAt = at;
    this.refreshListing(this.details.get(asset)!);
  }

  withdrawBid(asset: string, bidder: string) {
    const d = this.details.get(asset);
    if (!d) return;
    d.bids = d.bids.filter((b) => b.bidder !== bidder);
    this.refreshListing(d);
  }

  private bid(asset: string, bidder: string): Bid {
    const b = this.details.get(asset)?.bids.find((x) => x.bidder === bidder);
    if (!b) throw new Error('bid not found');
    return b;
  }

  listFee(seller: string, mint: string, shareBps: number, at = nowS()) {
    const coin = this.walletCoins(seller).find((c) => c.mint === mint && c.listable);
    if (!coin) throw new Error('coin cannot be listed');
    const share = shareBps / 10000;
    const earned = Math.max(1, Math.round((coin.earned30d?.usd ?? 0) * share));
    const rnd = makeRng(mint.length * 31 + shareBps);
    const raw = Array.from({ length: 30 }, (_, d) => 1 + Math.sin(d * 0.6 + rnd()) * 0.3);
    const sum = raw.reduce((a, b) => a + b, 0);
    const history = raw.map((v) => money(Math.round(((v / sum) * earned) * 100) / 100));
    const listing: Listing = {
      asset: mint, kind: 'fee', seller, symbol: coin.symbol, name: coin.name, stage: coin.stage, shareBps,
      earned30d: money(earned), ratePerTradeBps: (coin.rateBps ?? 0) * share, highestBid: null, bidCount: 0, createdAt: at,
    };
    this.details.set(mint, { listing, bids: [], history, kpis: { d1: history[29], d30: money(earned), all: money(earned * 3) } });
  }

  listLock(seller: string, contract: string, at = nowS()) {
    const lock = this.walletLocks(seller).find((c) => c.contract === contract && c.listable);
    if (!lock) throw new Error('lock cannot be listed');
    const listing: Listing = {
      asset: contract, kind: 'lock', seller, symbol: lock.symbol, name: lock.symbol, shareBps: 10000, tokens: lock.tokens,
      worth: lock.worth, unlockAt: lock.unlockAt, highestBid: null, bidCount: 0, createdAt: at,
    };
    this.details.set(contract, {
      listing, bids: [],
      lock: {
        contract, mint: lock.mint, symbol: lock.symbol, tokens: lock.tokens, worth: lock.worth, startAt: at - 86400,
        unlockAt: lock.unlockAt, schedule: 'cliff', releasedSoFar: 0, cancelableBySender: false, transferableByRecipient: true,
        remaining: String(lock.tokens * 1_000_000),
      },
    });
  }

  delist(asset: string) {
    this.details.delete(asset);
  }

  accept(asset: string, bidder: string, at = nowS()) {
    const d = this.details.get(asset);
    if (!d) throw new Error('listing not found');
    const b = this.bid(asset, bidder);
    this.soldList.unshift({
      asset, kind: d.listing.kind, symbol: d.listing.symbol, name: d.listing.name, shareBps: d.listing.shareBps,
      price: b.amount, seller: d.listing.seller, buyer: bidder, soldAt: at,
    });
    this.details.delete(asset);
  }

  /** Test hook: a bid from another wallet. */
  addBidFrom(asset: string, label: string, usd: number) {
    this.placeBid(asset, addressFor(`hook:${label}`), BigInt(Math.round((usd / this.price) * 1e9)));
  }
}

let store: MockStore | null = null;
export const getStore = (): MockStore => {
  if (!store) {
    store = new MockStore();
    if (env.e2e && typeof window !== 'undefined') {
      const s = store;
      (window as unknown as { __devsaleMock: unknown }).__devsaleMock = {
        addBid: (asset: string, label: string, usd: number) => {
          s.addBidFrom(asset, label, usd);
          invalidate('');
        },
        assets: () => s.assets(),
      };
    }
  }
  return store;
};
