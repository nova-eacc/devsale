import { describe, expect, it } from 'vitest';
import { BN, BorshInstructionCoder } from '@anchor-lang/core';
import { Keypair, PublicKey } from '@solana/web3.js';
import devsaleIdl from '../../idl/devsale.json';
import { decodeInstruction, encodeInstruction, type IdlLike } from '@/lib/chain/coder';
import { parseShareholders } from '@/lib/chain/actions';
import {
  MissingAccountError,
  acceptFeeBid,
  acceptLockBid,
  buildIx,
  delist,
  instructionDef,
  listFee,
  listLock,
  placeBid,
  resolveAccounts,
  updateBid,
  withdrawBid,
} from '@/lib/chain/instructions';
import { PROGRAM_ID, bidPda, eventAuthorityPda, idl, listingPda } from '@/lib/chain/idl';
import { PUMP, PUMP_AMM, PUMP_FEES, bondingCurve, canonicalPool, sharingConfig } from '@/lib/chain/programs';

const k = () => Keypair.generate().publicKey;
const seller = k();
const bidder = k();
const mint = k();
const contract = k();
const lockMint = k();

type IdlAcc = { name: string; writable?: boolean; signer?: boolean; address?: string };
const idlAccounts = (name: string) => (instructionDef(name).accounts as IdlAcc[]).map((a) => ({ name: a.name, writable: !!a.writable, signer: !!a.signer, address: a.address }));

function expectMetasMatchIdl(name: string, ix: { keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] }, extra = 0) {
  const spec = idlAccounts(name);
  expect(ix.keys.length).toBe(spec.length + extra);
  spec.forEach((a, i) => {
    expect(ix.keys[i].isSigner, `${name}.${a.name} signer`).toBe(a.signer);
    expect(ix.keys[i].isWritable, `${name}.${a.name} writable`).toBe(a.writable);
    if (a.address) expect(ix.keys[i].pubkey.toBase58(), `${name}.${a.name} address`).toBe(a.address);
  });
}

describe('instruction data matches the Anchor coder', () => {
  const anchor = new BorshInstructionCoder(devsaleIdl as never);
  it('encodes u64 and u16 args the way Anchor does', () => {
    expect(Buffer.from(encodeInstruction(idl as IdlLike, 'place_bid', { amount: 12_345_678_901n, min_lock_remaining: 7n }))).toEqual(
      anchor.encode('place_bid', { amount: new BN('12345678901'), min_lock_remaining: new BN(7) }),
    );
    expect(Buffer.from(encodeInstruction(idl as IdlLike, 'update_bid', { new_amount: 10_000_000n, min_lock_remaining: 0n }))).toEqual(
      anchor.encode('update_bid', { new_amount: new BN(10_000_000), min_lock_remaining: new BN(0) }),
    );
    expect(Buffer.from(encodeInstruction(idl as IdlLike, 'list_fee', { share_bps: 7000 }))).toEqual(anchor.encode('list_fee', { share_bps: 7000 }));
    expect(Buffer.from(encodeInstruction(idl as IdlLike, 'accept_fee_bid', { min_amount: 5n }))).toEqual(anchor.encode('accept_fee_bid', { min_amount: new BN(5) }));
    for (const n of ['withdraw_bid', 'delist', 'list_lock']) expect(Buffer.from(encodeInstruction(idl as IdlLike, n, {}))).toEqual(anchor.encode(n, {}));
  });
  it('round-trips through decode', () => {
    const d = decodeInstruction(idl as IdlLike, encodeInstruction(idl as IdlLike, 'place_bid', { amount: 99n, min_lock_remaining: 5n }));
    expect(d).toEqual({ name: 'place_bid', data: { amount: 99n, min_lock_remaining: 5n } });
    expect(decodeInstruction(idl as IdlLike, new Uint8Array(8))).toBeNull();
  });
  it('rejects values that do not fit', () => {
    expect(() => encodeInstruction(idl as IdlLike, 'list_fee', { share_bps: 70_000 })).toThrow(RangeError);
    expect(() => encodeInstruction(idl as IdlLike, 'place_bid', { amount: -1n, min_lock_remaining: 0n })).toThrow(RangeError);
  });
});

describe('transaction builders follow the IDL account list', () => {
  it('place_bid, update_bid, withdraw_bid', () => {
    const asset = mint;
    const listing = listingPda(asset);
    const p = placeBid({ bidder, asset, lamports: 1_000_000_000n }).instructions[0];
    expectMetasMatchIdl('place_bid', p);
    expect(p.keys[0].pubkey.equals(bidder)).toBe(true);
    expect(p.keys[1].pubkey.equals(listing)).toBe(true);
    expect(p.keys[2].pubkey.equals(bidPda(listing, bidder))).toBe(true);
    expect(p.programId.equals(PROGRAM_ID)).toBe(true);
    expect(p.keys[3].pubkey.equals(PROGRAM_ID)).toBe(true);
    expect(decodeInstruction(idl as IdlLike, p.data)).toEqual({ name: 'place_bid', data: { amount: 1_000_000_000n, min_lock_remaining: 0n } });
    expectMetasMatchIdl('update_bid', updateBid({ bidder, asset, lamports: 2_000_000_000n }).instructions[0]);
    expectMetasMatchIdl('withdraw_bid', withdrawBid({ bidder, asset }).instructions[0]);
  });
  it('a lock bid passes the contract and the remaining tokens the bidder saw', () => {
    const lock = { minRemaining: 5_000_000_000_000n };
    for (const ix of [placeBid({ bidder, asset: contract, lamports: 20_000_000n, lock }).instructions[0], updateBid({ bidder, asset: contract, lamports: 30_000_000n, lock }).instructions[0]]) {
      expect(ix.keys[3].pubkey.equals(contract)).toBe(true);
      expect(ix.keys[3].isWritable || ix.keys[3].isSigner).toBe(false);
      expect(decodeInstruction(idl as IdlLike, ix.data)?.data.min_lock_remaining).toBe(lock.minRemaining);
    }
  });
  it('list_fee derives curve, config and the canonical pool', () => {
    const ix = listFee({ seller, mint, shareBps: 7000 }).instructions[0];
    expectMetasMatchIdl('list_fee', ix);
    const keys = ix.keys.map((x) => x.pubkey.toBase58());
    expect(keys).toContain(bondingCurve(mint).toBase58());
    expect(keys).toContain(sharingConfig(mint).toBase58());
    expect(keys).toContain(canonicalPool(mint).toBase58());
    expect(keys).toContain(listingPda(mint).toBase58());
    expect(keys).toContain(PublicKey.findProgramAddressSync([Buffer.from('counter'), mint.toBuffer()], PROGRAM_ID)[0].toBase58());
    expect(decodeInstruction(idl as IdlLike, ix.data)).toEqual({ name: 'list_fee', data: { share_bps: 7000 } });
  });
  it('list_lock and delist', () => {
    const ll = listLock({ seller, contract, mint: lockMint }).instructions[0];
    expectMetasMatchIdl('list_lock', ll);
    expect(ll.keys.map((x) => x.pubkey.toBase58())).toContain(PublicKey.findProgramAddressSync([Buffer.from('counter'), contract.toBuffer()], PROGRAM_ID)[0].toBase58());
    expectMetasMatchIdl('delist', delist({ seller, asset: contract }).instructions[0]);
  });
  it('accept_fee_bid passes current shareholders as writable remaining accounts', () => {
    const holders = [k(), k()];
    const ix = acceptFeeBid({ seller, bidder, mint, minAmount: 7n, shareholders: holders }).instructions[0];
    expectMetasMatchIdl('accept_fee_bid', ix, 2);
    const tail = ix.keys.slice(-2);
    expect(tail.map((t) => t.pubkey.toBase58())).toEqual(holders.map((h) => h.toBase58()));
    expect(tail.every((t) => t.isWritable && !t.isSigner)).toBe(true);
    const byName = Object.fromEntries(resolveAccounts('accept_fee_bid', {
      seller, bidder, mint, listing: listingPda(mint), bid: bidPda(listingPda(mint), bidder), pool: canonicalPool(mint), event_authority: eventAuthorityPda(), program: PROGRAM_ID,
    }).map((r) => [r.def.name, r.pubkey.toBase58()]));
    expect(byName.bonding_curve).toBe(bondingCurve(mint).toBase58());
    expect(byName.sharing_config).toBe(sharingConfig(mint).toBase58());
    expect(byName.pump_program).toBe(PUMP.toBase58());
    expect(byName.pump_fees_program).toBe(PUMP_FEES.toBase58());
    expect(byName.pump_amm_program).toBe(PUMP_AMM.toBase58());
  });
  it('accept_lock_bid derives the buyer token account', () => {
    const ix = acceptLockBid({ seller, bidder, contract, mint: lockMint, minAmount: 9n }).instructions[0];
    expectMetasMatchIdl('accept_lock_bid', ix);
    const spec = idlAccounts('accept_lock_bid').map((a) => a.name);
    expect(spec).toContain('bidder_tokens');
  });
  it('throws when an account cannot be derived', () => {
    expect(() => buildIx('accept_fee_bid', {}, {})).toThrow(MissingAccountError);
  });
  it('the signer set is exactly the seller or the bidder', () => {
    const signers = (ix: { keys: { isSigner: boolean; pubkey: PublicKey }[] }) => ix.keys.filter((x) => x.isSigner).map((x) => x.pubkey.toBase58());
    expect(signers(placeBid({ bidder, asset: mint, lamports: 1n }).instructions[0])).toEqual([bidder.toBase58()]);
    expect(signers(acceptFeeBid({ seller, bidder, mint, minAmount: 1n, shareholders: [seller] }).instructions[0])).toEqual([seller.toBase58()]);
  });
});

describe('parseShareholders', () => {
  it('reads the vec after the admin_revoked flag', () => {
    const a = k();
    const b = k();
    const data = new Uint8Array(8 + 3 + 32 + 32 + 1 + 4 + 68);
    const view = new DataView(data.buffer);
    const o = 8 + 3 + 32 + 32 + 1;
    view.setUint32(o, 2, true);
    data.set(a.toBytes(), o + 4);
    view.setUint16(o + 4 + 32, 7000, true);
    data.set(b.toBytes(), o + 4 + 34);
    view.setUint16(o + 4 + 34 + 32, 3000, true);
    const out = parseShareholders(data);
    expect(out.map((x) => [x.address.toBase58(), x.bps])).toEqual([[a.toBase58(), 7000], [b.toBase58(), 3000]]);
  });
});
