import { describe, expect, it } from 'vitest';
import { b58decode, b58encode } from '../src/base58.js';
import { decodeBid, decodeListing, devsale, discBase58, soldEvents } from '../src/devsale.js';
import { EVENT_CPI_TAG, idlDiscriminator } from '../src/idl.js';
import type { RpcTx } from '../src/rpc.js';

const PROGRAM = 'DSALE1111111111111111111111111111111111111'.replace(/1/g, 'A').slice(0, 43);
const key = (n: number) => b58encode(Buffer.alloc(32, n));
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const i64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n)); return b; };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pk = (n: number) => Buffer.alloc(32, n);

const listingData = (kind: number, shareBps: number, createdAt: number, nonce = 4n) =>
  Buffer.concat([idlDiscriminator(devsale, 'accounts', 'Listing'), Buffer.from([kind]), pk(1), pk(2), u16(shareBps), u64(nonce), i64(createdAt), Buffer.from([254])]);
const bidData = (amount: bigint, shareBps: number, listingNonce: bigint) =>
  Buffer.concat([idlDiscriminator(devsale, 'accounts', 'Bid'), pk(3), pk(4), u64(amount), u64(listingNonce), u16(shareBps), u64(500n), i64(11), i64(12), Buffer.from([255])]);

describe('devsale accounts (SPEC.md shapes)', () => {
  it('decodes a fee listing and a lock listing', () => {
    expect(decodeListing('L', listingData(0, 7000, 1_700_000_000))).toEqual({
      address: 'L', kind: 'fee', seller: key(1), asset: key(2), shareBps: 7000, nonce: 4n, createdAt: 1_700_000_000,
    });
    expect(decodeListing('L', listingData(1, 10_000, 5))!.kind).toBe('lock');
  });

  it('decodes a bid', () => {
    expect(decodeBid('B', bidData(25_000_000n, 7000, 99n))).toEqual({
      address: 'B', listing: key(3), bidder: key(4), amount: 25_000_000n, listingNonce: 99n, shareBps: 7000, lockRemaining: 500n, createdAt: 11, updatedAt: 12,
    });
  });

  it('ignores foreign accounts', () => {
    expect(decodeListing('x', Buffer.alloc(80))).toBeNull();
    expect(decodeBid('x', listingData(0, 1, 1))).toBeNull();
  });

  it('exposes base58 discriminators for memcmp filters', () => {
    expect(b58decode(discBase58('Listing')).equals(idlDiscriminator(devsale, 'accounts', 'Listing'))).toBe(true);
    expect(b58decode(discBase58('Bid')).equals(idlDiscriminator(devsale, 'accounts', 'Bid'))).toBe(true);
  });
});

describe('Sold event from an emit_cpi inner instruction', () => {
  const sold = Buffer.concat([pk(1), Buffer.from([0]), pk(2), pk(3), pk(4), u64(2_000_000_000n), u64(200_000_000n), u16(7000)]);
  const data = b58encode(Buffer.concat([EVENT_CPI_TAG, idlDiscriminator(devsale, 'events', 'Sold'), sold]));
  const tx = (err: unknown = null): RpcTx => ({
    slot: 1,
    blockTime: 1_700_000_100,
    meta: { err, innerInstructions: [{ index: 0, instructions: [{ programIdIndex: 1, accounts: [], data }] }], loadedAddresses: { writable: [], readonly: [] } },
    transaction: { signatures: ['sig'], message: { accountKeys: [key(9), PROGRAM], instructions: [] } },
  });

  it('decodes price, fee and the parties', () => {
    expect(soldEvents(tx(), PROGRAM)).toEqual([
      { listing: key(1), kind: 'fee', asset: key(2), seller: key(3), buyer: key(4), price: 2_000_000_000n, fee: 200_000_000n, shareBps: 7000 },
    ]);
  });

  it('ignores events from other programs and failed transactions', () => {
    expect(soldEvents(tx(), key(7))).toEqual([]);
    expect(soldEvents(tx({ InstructionError: [0, 'x'] }), PROGRAM)).toEqual([]);
  });
});
