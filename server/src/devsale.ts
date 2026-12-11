import devsaleIdl from './idl/devsale.json' with { type: 'json' };
import { b58encode } from './base58.js';
import { decodeAccount, idlDiscriminator, type Decoded, type Idl } from './idl.js';
import type { BidRow, ListingRow } from './db.js';
import { eventSource, extractEvents, type EventSource } from './programs.js';
import type { RpcTx } from './rpc.js';

export const devsale = devsaleIdl as unknown as Idl & { metadata?: { address?: string } };

export const EVENT_NAMES = ['Listed', 'Delisted', 'BidPlaced', 'BidUpdated', 'BidWithdrawn', 'Sold'] as const;

export function programIdFrom(env: string | null): string | null {
  return env ?? devsale.address ?? devsale.metadata?.address ?? null;
}

export const devsaleEvents = (program: string): EventSource => eventSource(program, devsale, [...EVENT_NAMES]);

const kindOf = (v: unknown): 'fee' | 'lock' => (v === 1 || v === 'Lock' || (typeof v === 'object' && v !== null && 'Lock' in v) ? 'lock' : 'fee');
const big = (v: unknown) => (typeof v === 'bigint' ? v : BigInt(Number(v ?? 0)));

export const discBase58 = (name: 'Listing' | 'Bid'): string => b58encode(idlDiscriminator(devsale, 'accounts', name));

export function decodeListing(address: string, data: Buffer): ListingRow | null {
  const d = decodeAccount(devsale, 'Listing', data, { tolerant: true });
  if (!d || d.asset === undefined) return null;
  return {
    address,
    kind: kindOf(d.kind),
    seller: d.seller,
    asset: d.asset,
    shareBps: Number(d.share_bps),
    nonce: big(d.nonce),
    createdAt: Number(d.created_at),
  };
}

export function decodeBid(address: string, data: Buffer): BidRow | null {
  const d = decodeAccount(devsale, 'Bid', data, { tolerant: true });
  if (!d || d.bidder === undefined) return null;
  return {
    address,
    listing: d.listing,
    bidder: d.bidder,
    amount: big(d.amount),
    listingNonce: big(d.listing_nonce),
    shareBps: Number(d.share_bps),
    lockRemaining: big(d.lock_remaining),
    createdAt: Number(d.created_at),
    updatedAt: Number(d.updated_at),
  };
}

export interface SoldEvent {
  listing: string;
  kind: 'fee' | 'lock';
  asset: string;
  seller: string;
  buyer: string;
  price: bigint;
  fee: bigint;
  shareBps: number;
}

export function soldEvents(tx: RpcTx, program: string): SoldEvent[] {
  return extractEvents(tx, [devsaleEvents(program)])
    .filter((e) => e.name === 'Sold')
    .map((e: { data: Decoded }) => ({
      listing: e.data.listing,
      kind: kindOf(e.data.kind),
      asset: e.data.asset,
      seller: e.data.seller,
      buyer: e.data.buyer,
      price: big(e.data.price),
      fee: big(e.data.fee),
      shareBps: Number(e.data.share_bps),
    }));
}
