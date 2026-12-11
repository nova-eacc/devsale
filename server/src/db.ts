import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import type { HourRow } from './fees.js';

export interface ListingRow {
  address: string;
  kind: 'fee' | 'lock';
  seller: string;
  asset: string;
  shareBps: number;
  nonce: bigint;
  createdAt: number;
}

export interface BidRow {
  address: string;
  listing: string;
  bidder: string;
  amount: bigint;
  listingNonce: bigint;
  shareBps: number;
  lockRemaining: bigint;
  createdAt: number;
  updatedAt: number;
}

export interface SoldRow {
  listing: string;
  kind: 'fee' | 'lock';
  asset: string;
  seller: string;
  buyer: string;
  price: bigint;
  fee: bigint;
  shareBps: number;
  signature: string;
  ts: number;
  earned30d: bigint | null;
  name: string | null;
  symbol: string | null;
}

export interface FeeCursor {
  mint: string;
  addr: string;
  source: 'curve' | 'amm';
  newestSig: string | null;
  oldestSig: string | null;
  done: boolean;
  partialSince: number | null;
  oldestTs: number | null;
  processed: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS listings (
  address TEXT PRIMARY KEY, kind TEXT NOT NULL, seller TEXT NOT NULL, asset TEXT NOT NULL,
  share_bps INTEGER NOT NULL, nonce TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS listings_seller ON listings(seller);
CREATE TABLE IF NOT EXISTS bids (
  address TEXT PRIMARY KEY, listing TEXT NOT NULL, bidder TEXT NOT NULL, amount TEXT NOT NULL,
  listing_nonce TEXT NOT NULL, share_bps INTEGER NOT NULL, lock_remaining TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bids_listing ON bids(listing);
CREATE INDEX IF NOT EXISTS bids_bidder ON bids(bidder);
CREATE TABLE IF NOT EXISTS assets (asset TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sold (
  listing TEXT NOT NULL, signature TEXT NOT NULL, kind TEXT NOT NULL, asset TEXT NOT NULL, seller TEXT NOT NULL,
  buyer TEXT NOT NULL, price TEXT NOT NULL, fee TEXT NOT NULL, share_bps INTEGER NOT NULL, ts INTEGER NOT NULL,
  earned30d TEXT, name TEXT, symbol TEXT, PRIMARY KEY (signature, listing)
);
CREATE INDEX IF NOT EXISTS sold_ts ON sold(ts);
CREATE TABLE IF NOT EXISTS fee_hour (
  mint TEXT NOT NULL, hour INTEGER NOT NULL, fee INTEGER NOT NULL, trades INTEGER NOT NULL, volume INTEGER NOT NULL,
  PRIMARY KEY (mint, hour)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS fee_cursor (
  mint TEXT NOT NULL, addr TEXT NOT NULL, source TEXT NOT NULL, newest_sig TEXT, oldest_sig TEXT,
  done INTEGER NOT NULL DEFAULT 0, partial_since INTEGER, oldest_ts INTEGER, processed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (mint, addr)
);
CREATE TABLE IF NOT EXISTS curve_mint (curve TEXT PRIMARY KEY, mint TEXT NOT NULL);
`;

export const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? { $big: x.toString() } : x));
export const unjson = <T>(s: string): T =>
  JSON.parse(s, (_k, x) => (x && typeof x === 'object' && '$big' in x ? BigInt((x as { $big: string }).$big) : x)) as T;

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.db.exec(SCHEMA);
  }

  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  getKv(k: string): string | null {
    const r = this.db.prepare('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | undefined;
    return r?.v ?? null;
  }

  setKv(k: string, v: string) {
    this.db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v);
  }

  replaceProgramState(listings: ListingRow[], bids: BidRow[]) {
    this.tx(() => {
      this.db.exec('DELETE FROM listings; DELETE FROM bids;');
      const il = this.db.prepare('INSERT INTO listings VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const l of listings) il.run(l.address, l.kind, l.seller, l.asset, l.shareBps, l.nonce.toString(), l.createdAt);
      const ib = this.db.prepare('INSERT INTO bids VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const b of bids) ib.run(b.address, b.listing, b.bidder, b.amount.toString(), b.listingNonce.toString(), b.shareBps, b.lockRemaining.toString(), b.createdAt, b.updatedAt);
    });
  }

  listings(): ListingRow[] {
    return (this.db.prepare('SELECT * FROM listings').all() as Record<string, any>[]).map(toListing);
  }

  listing(asset: string): ListingRow | null {
    const r = this.db.prepare('SELECT * FROM listings WHERE asset = ?').get(asset) as Record<string, any> | undefined;
    return r ? toListing(r) : null;
  }

  bids(): BidRow[] {
    return (this.db.prepare('SELECT * FROM bids').all() as Record<string, any>[]).map(toBid);
  }

  bidsByBidder(bidder: string): BidRow[] {
    return (this.db.prepare('SELECT * FROM bids WHERE bidder = ?').all(bidder) as Record<string, any>[]).map(toBid);
  }

  putAsset(asset: string, value: unknown, now: number) {
    this.db
      .prepare('INSERT INTO assets (asset, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(asset) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at')
      .run(asset, json(value), now);
  }

  asset<T>(asset: string): { value: T; updatedAt: number } | null {
    const r = this.db.prepare('SELECT json, updated_at FROM assets WHERE asset = ?').get(asset) as { json: string; updated_at: number } | undefined;
    return r ? { value: unjson<T>(r.json), updatedAt: r.updated_at } : null;
  }

  insertSold(s: SoldRow) {
    this.db
      .prepare('INSERT OR IGNORE INTO sold VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(s.listing, s.signature, s.kind, s.asset, s.seller, s.buyer, s.price.toString(), s.fee.toString(), s.shareBps, s.ts, s.earned30d?.toString() ?? null, s.name, s.symbol);
  }

  sold(): SoldRow[] {
    return (this.db.prepare('SELECT * FROM sold ORDER BY ts DESC, signature').all() as Record<string, any>[]).map((r) => ({
      listing: r.listing,
      kind: r.kind,
      asset: r.asset,
      seller: r.seller,
      buyer: r.buyer,
      price: BigInt(r.price),
      fee: BigInt(r.fee),
      shareBps: r.share_bps,
      signature: r.signature,
      ts: r.ts,
      earned30d: r.earned30d === null ? null : BigInt(r.earned30d),
      name: r.name,
      symbol: r.symbol,
    }));
  }

  feeCursor(mint: string, addr: string): FeeCursor | null {
    const r = this.db.prepare('SELECT * FROM fee_cursor WHERE mint = ? AND addr = ?').get(mint, addr) as Record<string, any> | undefined;
    return r ? toCursor(r) : null;
  }

  feeCursors(mint: string): FeeCursor[] {
    return (this.db.prepare('SELECT * FROM fee_cursor WHERE mint = ?').all(mint) as Record<string, any>[]).map(toCursor);
  }

  saveCursor(c: FeeCursor) {
    this.db
      .prepare(
        `INSERT INTO fee_cursor (mint, addr, source, newest_sig, oldest_sig, done, partial_since, oldest_ts, processed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(mint, addr) DO UPDATE SET newest_sig = excluded.newest_sig, oldest_sig = excluded.oldest_sig,
         done = excluded.done, partial_since = excluded.partial_since, oldest_ts = excluded.oldest_ts, processed = excluded.processed`,
      )
      .run(c.mint, c.addr, c.source, c.newestSig, c.oldestSig, c.done ? 1 : 0, c.partialSince, c.oldestTs, c.processed);
  }

  addFees(mint: string, rows: Map<number, { fee: bigint; trades: number; volume: bigint }>) {
    const st = this.db.prepare(
      `INSERT INTO fee_hour (mint, hour, fee, trades, volume) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(mint, hour) DO UPDATE SET fee = fee + excluded.fee, trades = trades + excluded.trades, volume = volume + excluded.volume`,
    );
    for (const [hour, v] of rows) st.run(mint, hour, Number(v.fee), v.trades, Number(v.volume));
  }

  feeHours(mint: string, sinceHour: number): HourRow[] {
    return (this.db.prepare('SELECT hour, fee FROM fee_hour WHERE mint = ? AND hour >= ? ORDER BY hour').all(mint, sinceHour) as { hour: number; fee: number }[]).map(
      (r) => ({ hour: r.hour, fee: BigInt(r.fee) }),
    );
  }

  feeTotals(mint: string): { fee: bigint; trades: number } {
    const r = this.db.prepare('SELECT COALESCE(SUM(fee), 0) AS fee, COALESCE(SUM(trades), 0) AS trades FROM fee_hour WHERE mint = ?').get(mint) as { fee: number; trades: number };
    return { fee: BigInt(r.fee), trades: r.trades };
  }

  putCurveMint(curve: string, mint: string) {
    this.db.prepare('INSERT OR REPLACE INTO curve_mint VALUES (?, ?)').run(curve, mint);
  }

  curveMint(curve: string): string | null {
    const r = this.db.prepare('SELECT mint FROM curve_mint WHERE curve = ?').get(curve) as { mint: string } | undefined;
    return r?.mint ?? null;
  }

  close() {
    this.db.close();
  }
}

const toListing = (r: Record<string, any>): ListingRow => ({
  address: r.address,
  kind: r.kind,
  seller: r.seller,
  asset: r.asset,
  shareBps: r.share_bps,
  nonce: BigInt(r.nonce),
  createdAt: r.created_at,
});

const toBid = (r: Record<string, any>): BidRow => ({
  address: r.address,
  listing: r.listing,
  bidder: r.bidder,
  amount: BigInt(r.amount),
  listingNonce: BigInt(r.listing_nonce),
  shareBps: r.share_bps,
  lockRemaining: BigInt(r.lock_remaining),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toCursor = (r: Record<string, any>): FeeCursor => ({
  mint: r.mint,
  addr: r.addr,
  source: r.source,
  newestSig: r.newest_sig,
  oldestSig: r.oldest_sig,
  done: r.done === 1,
  partialSince: r.partial_since,
  oldestTs: r.oldest_ts,
  processed: r.processed,
});
