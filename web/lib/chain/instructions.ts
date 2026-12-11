import './polyfill';
import { PublicKey, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { decodeInstruction, encodeInstruction, type IdlAccountDef, type IdlInstruction, type IdlLike } from './coder';
import { FEE_RECIPIENT_OVERRIDE, PROGRAM_ID, bidPda, eventAuthorityPda, idl as defaultIdl, listingPda } from './idl';
import { canonicalPool } from './programs';

export class MissingAccountError extends Error {
  constructor(
    public readonly instruction: string,
    public readonly account: string,
  ) {
    super(`instruction ${instruction} needs account "${account}" that the client cannot derive`);
  }
}

const flatten = (accounts: IdlAccountDef[]): IdlAccountDef[] => accounts.flatMap((a) => (a.accounts ? flatten(a.accounts) : [a]));

export function instructionDef(name: string, i: IdlLike = defaultIdl): IdlInstruction {
  const def = i.instructions.find((x) => x.name === name);
  if (!def) throw new Error(`IDL has no instruction ${name}`);
  return def;
}

/**
 * Resolves every account of an instruction from the IDL: values the caller knows win, then the
 * IDL's fixed addresses, then its PDA seeds. Anything left over throws, so a changed IDL
 * fails loudly instead of building a transaction with the wrong accounts.
 */
export function resolveAccounts(name: string, known: Record<string, PublicKey>, i: IdlLike = defaultIdl): { def: IdlAccountDef; pubkey: PublicKey }[] {
  const defs = flatten(instructionDef(name, i).accounts);
  const resolved = new Map<string, PublicKey>(Object.entries(known));
  const programId = new PublicKey(PROGRAM_ID);
  const tryResolve = (a: IdlAccountDef): PublicKey | undefined => {
    if (resolved.has(a.name)) return resolved.get(a.name);
    if (a.address) return new PublicKey(a.address);
    if (!a.pda) return undefined;
    const seeds: Uint8Array[] = [];
    for (const s of a.pda.seeds) {
      if (s.kind === 'const') seeds.push(Uint8Array.from(s.value));
      else if (s.kind === 'account' && !s.account && !s.path.includes('.')) {
        const dep = defs.find((d) => d.name === s.path);
        const key = dep ? tryResolve(dep) : undefined;
        if (!key) return undefined;
        seeds.push(key.toBytes());
      } else return undefined;
    }
    const program = a.pda.program?.kind === 'const' ? new PublicKey(Uint8Array.from(a.pda.program.value)) : programId;
    return PublicKey.findProgramAddressSync(seeds, program)[0];
  };
  return defs.map((def) => {
    const pubkey = tryResolve(def);
    if (!pubkey) throw new MissingAccountError(name, def.name);
    resolved.set(def.name, pubkey);
    return { def, pubkey };
  });
}

export function buildIx(name: string, args: Record<string, unknown>, known: Record<string, PublicKey>, remaining: AccountMeta[] = [], i: IdlLike = defaultIdl): TransactionInstruction {
  const keys: AccountMeta[] = resolveAccounts(name, known, i).map(({ def, pubkey }) => ({ pubkey, isSigner: !!def.signer, isWritable: !!def.writable }));
  return new TransactionInstruction({ programId: PROGRAM_ID, keys: [...keys, ...remaining], data: Buffer.from(encodeInstruction(i, name, args)) });
}

const base = (extra: Record<string, PublicKey>): Record<string, PublicKey> => ({
  event_authority: eventAuthorityPda(),
  program: PROGRAM_ID,
  ...(FEE_RECIPIENT_OVERRIDE ? { fee_recipient: FEE_RECIPIENT_OVERRIDE } : {}),
  ...extra,
});

export type TxMeta =
  | { action: 'place_bid' | 'update_bid' | 'withdraw_bid'; asset: string; bidder: string; lamports?: bigint }
  | { action: 'list_fee' | 'list_lock' | 'delist'; asset: string; seller: string; shareBps?: number }
  | { action: 'accept_fee_bid' | 'accept_lock_bid'; asset: string; seller: string; bidder: string; lamports: bigint };

export type Built = { instructions: TransactionInstruction[]; meta: TxMeta };

const bidKnown = (bidder: PublicKey, asset: PublicKey) => {
  const listing = listingPda(asset);
  return base({ bidder, listing, bid: bidPda(listing, bidder) });
};

/**
 * A lock bid carries the lock's remaining tokens as the bidder saw them: the program refuses the
 * bid if the lock holds less, and refuses the sale later if it drops below that snapshot. A fee
 * bid passes no lock, and its optional `contract` account goes as the program id (Anchor's None).
 */
export type BidLock = { minRemaining: bigint };

const bidArgs = (lock?: BidLock) => ({ min_lock_remaining: lock ? lock.minRemaining : 0n });
const bidAccounts = (bidder: PublicKey, asset: PublicKey, lock?: BidLock) => ({ ...bidKnown(bidder, asset), contract: lock ? asset : PROGRAM_ID });

export function placeBid(p: { bidder: PublicKey; asset: PublicKey; lamports: bigint; lock?: BidLock }): Built {
  return {
    instructions: [buildIx('place_bid', { amount: p.lamports, ...bidArgs(p.lock) }, bidAccounts(p.bidder, p.asset, p.lock))],
    meta: { action: 'place_bid', asset: p.asset.toBase58(), bidder: p.bidder.toBase58(), lamports: p.lamports },
  };
}

export function updateBid(p: { bidder: PublicKey; asset: PublicKey; lamports: bigint; lock?: BidLock }): Built {
  return {
    instructions: [buildIx('update_bid', { new_amount: p.lamports, ...bidArgs(p.lock) }, bidAccounts(p.bidder, p.asset, p.lock))],
    meta: { action: 'update_bid', asset: p.asset.toBase58(), bidder: p.bidder.toBase58(), lamports: p.lamports },
  };
}

export function withdrawBid(p: { bidder: PublicKey; asset: PublicKey }): Built {
  return {
    instructions: [buildIx('withdraw_bid', {}, bidKnown(p.bidder, p.asset))],
    meta: { action: 'withdraw_bid', asset: p.asset.toBase58(), bidder: p.bidder.toBase58() },
  };
}

export function listFee(p: { seller: PublicKey; mint: PublicKey; shareBps: number }): Built {
  const known = base({ seller: p.seller, mint: p.mint, pool: canonicalPool(p.mint) });
  return {
    instructions: [buildIx('list_fee', { share_bps: p.shareBps }, known)],
    meta: { action: 'list_fee', asset: p.mint.toBase58(), seller: p.seller.toBase58(), shareBps: p.shareBps },
  };
}

export function listLock(p: { seller: PublicKey; contract: PublicKey; mint: PublicKey }): Built {
  const known = base({ seller: p.seller, contract: p.contract, mint: p.mint, listing: listingPda(p.contract) });
  return {
    instructions: [buildIx('list_lock', {}, known)],
    meta: { action: 'list_lock', asset: p.contract.toBase58(), seller: p.seller.toBase58() },
  };
}

export function delist(p: { seller: PublicKey; asset: PublicKey }): Built {
  return {
    instructions: [buildIx('delist', {}, base({ seller: p.seller, listing: listingPda(p.asset) }))],
    meta: { action: 'delist', asset: p.asset.toBase58(), seller: p.seller.toBase58() },
  };
}

export function acceptFeeBid(p: {
  seller: PublicKey;
  bidder: PublicKey;
  mint: PublicKey;
  minAmount: bigint;
  /** The fee config's current shareholders in config order: the creator alone while no config exists. */
  shareholders: PublicKey[];
}): Built {
  const listing = listingPda(p.mint);
  const known = base({ seller: p.seller, bidder: p.bidder, mint: p.mint, listing, bid: bidPda(listing, p.bidder), pool: canonicalPool(p.mint) });
  const remaining = p.shareholders.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true }));
  return {
    instructions: [buildIx('accept_fee_bid', { min_amount: p.minAmount }, known, remaining)],
    meta: { action: 'accept_fee_bid', asset: p.mint.toBase58(), seller: p.seller.toBase58(), bidder: p.bidder.toBase58(), lamports: p.minAmount },
  };
}

export function acceptLockBid(p: { seller: PublicKey; bidder: PublicKey; contract: PublicKey; mint: PublicKey; minAmount: bigint }): Built {
  const listing = listingPda(p.contract);
  const known = base({ seller: p.seller, bidder: p.bidder, contract: p.contract, mint: p.mint, listing, bid: bidPda(listing, p.bidder) });
  return {
    instructions: [buildIx('accept_lock_bid', { min_amount: p.minAmount }, known)],
    meta: { action: 'accept_lock_bid', asset: p.contract.toBase58(), seller: p.seller.toBase58(), bidder: p.bidder.toBase58(), lamports: p.minAmount },
  };
}

export type Decoded = { name: string; data: Record<string, unknown> };

export function decodeIx(data: Uint8Array): Decoded | null {
  return decodeInstruction(defaultIdl, data);
}
