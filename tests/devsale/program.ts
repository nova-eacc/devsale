import { readFileSync } from 'node:fs';
import { PublicKey, SYSVAR_RENT_PUBKEY, TransactionInstruction } from '@solana/web3.js';
import {
  TOKEN,
  WSOL,
  ammCreatorVaultAuthority,
  ata,
  bondingCurve,
  creatorVault,
  sharingConfig,
} from '../../scripts/pump.ts';
import { STREAMFLOW } from '../../scripts/streamflow.ts';
import { type Vm, u16, u64 } from '../harness.ts';
import { decode, findEvents } from '../idl.ts';
import { canonicalPool } from '../amm.ts';
import { sfFixtures } from '../streamflow.ts';

type IdlAccount = { name: string; writable?: boolean; signer?: boolean; address?: string; optional?: boolean };
type IdlInstruction = { name: string; discriminator: number[]; accounts: IdlAccount[] };

export const idl = JSON.parse(readFileSync(process.env.DEVSALE_IDL ?? 'idl/devsale.json', 'utf8')) as {
  address: string;
  instructions: IdlInstruction[];
  constants: { name: string; value: string }[];
  errors: { code: number; name: string }[];
  types: Parameters<typeof decode>[0]['types'];
};

export const DEVSALE = new PublicKey(idl.address);
export const FEE_RECIPIENT = new PublicKey(idl.constants.find((c) => c.name === 'FEE_RECIPIENT')!.value);
export const MIN_BID = BigInt(idl.constants.find((c) => c.name === 'MIN_BID')!.value);
export const KIND_FEE = 0;
export const KIND_LOCK = 1;

type Addr = Parameters<Vm['svm']['getAccount']>[0];
const addr = (k: PublicKey) => k.toBase58() as Addr;

export function errorCode(name: string): number {
  const e = idl.errors.find((x) => x.name === name);
  if (!e && process.env.DEVSALE_IDL) return -1;
  if (!e) throw new Error(`no error ${name}`);
  return e.code;
}

export const ANCHOR = {
  ConstraintHasOne: 2001,
  ConstraintSeeds: 2006,
  ConstraintAddress: 2012,
  AccountNotInitialized: 3012,
} as const;

const pda = (seeds: Buffer[], program = DEVSALE) => PublicKey.findProgramAddressSync(seeds, program)[0];
export const eventAuthority = pda([Buffer.from('__event_authority')]);
export const listingPda = (asset: PublicKey) => pda([Buffer.from('listing'), asset.toBuffer()]);
export const counterPda = (asset: PublicKey) => pda([Buffer.from('counter'), asset.toBuffer()]);
export const bidPda = (listing: PublicKey, bidder: PublicKey) =>
  pda([Buffer.from('bid'), listing.toBuffer(), bidder.toBuffer()]);

export function addDevsale(vm: Vm) {
  vm.svm.addProgramFromFile(addr(DEVSALE), process.env.DEVSALE_SO ?? 'target/deploy/devsale.so');
}

export function addStreamflow(vm: Vm) {
  vm.svm.addProgramFromFile(addr(STREAMFLOW), 'fixtures/programs/streamflow.so');
  for (const a of Object.values(sfFixtures.accounts)) {
    vm.setAccount(new PublicKey(a.address), {
      lamports: BigInt(a.lamports),
      owner: new PublicKey(a.owner),
      data: Buffer.from(a.data, 'base64'),
      executable: a.executable,
    });
  }
}

type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };

export function instruction(
  name: string,
  args: Buffer,
  accounts: Record<string, PublicKey>,
  remaining: Meta[] = [],
): TransactionInstruction {
  const def = idl.instructions.find((i) => i.name === name);
  if (!def) throw new Error(`no instruction ${name}`);
  const fixed: Record<string, PublicKey> = { event_authority: eventAuthority, program: DEVSALE };
  const keys = def.accounts.map((a) => {
    const key =
      accounts[a.name] ?? fixed[a.name] ?? (a.address ? new PublicKey(a.address) : undefined) ?? (a.optional ? DEVSALE : undefined);
    if (!key) throw new Error(`${name}: missing account ${a.name}`);
    return { pubkey: key, isSigner: Boolean(a.signer), isWritable: Boolean(a.writable) };
  });
  return new TransactionInstruction({
    programId: DEVSALE,
    keys: [...keys, ...remaining],
    data: Buffer.concat([Buffer.from(def.discriminator), args]),
  });
}

export const listFee = (seller: PublicKey, mint: PublicKey, shareBps: number) =>
  instruction('list_fee', u16(shareBps), {
    seller,
    mint,
    bonding_curve: bondingCurve(mint),
    sharing_config: sharingConfig(mint),
    pool: canonicalPool(mint),
    listing: listingPda(mint),
    counter: counterPda(mint),
  });

export const listLock = (seller: PublicKey, contract: PublicKey, mint: PublicKey) =>
  instruction('list_lock', Buffer.alloc(0), {
    seller,
    contract,
    mint,
    listing: listingPda(contract),
    counter: counterPda(contract),
  });

export const delist = (seller: PublicKey, asset: PublicKey) =>
  instruction('delist', Buffer.alloc(0), { seller, listing: listingPda(asset) });

export interface BidOpts {
  contract?: PublicKey;
  minLockRemaining?: bigint;
}

const bidAccounts = (bidder: PublicKey, asset: PublicKey, o: BidOpts) => ({
  bidder,
  listing: listingPda(asset),
  bid: bidPda(listingPda(asset), bidder),
  ...(o.contract ? { contract: o.contract } : {}),
});

export const placeBid = (bidder: PublicKey, asset: PublicKey, amount: bigint, o: BidOpts = {}) =>
  instruction('place_bid', Buffer.concat([u64(amount), u64(o.minLockRemaining ?? 0n)]), bidAccounts(bidder, asset, o));

export const updateBid = (bidder: PublicKey, asset: PublicKey, amount: bigint, o: BidOpts = {}) =>
  instruction('update_bid', Buffer.concat([u64(amount), u64(o.minLockRemaining ?? 0n)]), bidAccounts(bidder, asset, o));

export const withdrawBid = (bidder: PublicKey, asset: PublicKey, bid = bidPda(listingPda(asset), bidder)) =>
  instruction('withdraw_bid', Buffer.alloc(0), { bidder, bid });

export function acceptFeeBid(p: {
  seller: PublicKey;
  bidder: PublicKey;
  mint: PublicKey;
  minAmount: bigint;
  currentShareholders: PublicKey[];
  feeRecipient?: PublicKey;
}) {
  const sc = sharingConfig(p.mint);
  const cva = ammCreatorVaultAuthority(sc);
  const listing = listingPda(p.mint);
  return instruction(
    'accept_fee_bid',
    u64(p.minAmount),
    {
      seller: p.seller,
      bidder: p.bidder,
      listing,
      bid: bidPda(listing, p.bidder),
      fee_recipient: p.feeRecipient ?? FEE_RECIPIENT,
      mint: p.mint,
      bonding_curve: bondingCurve(p.mint),
      sharing_config: sc,
      pool: canonicalPool(p.mint),
      pump_creator_vault: creatorVault(sc),
      coin_creator_vault_authority: cva,
      coin_creator_vault_ata: ata(cva, WSOL, TOKEN),
    },
    p.currentShareholders.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })),
  );
}

export function acceptLockBid(p: { seller: PublicKey; bidder: PublicKey; contract: PublicKey; mint: PublicKey; minAmount: bigint }) {
  const listing = listingPda(p.contract);
  return instruction('accept_lock_bid', u64(p.minAmount), {
    seller: p.seller,
    bidder: p.bidder,
    listing,
    bid: bidPda(listing, p.bidder),
    fee_recipient: FEE_RECIPIENT,
    contract: p.contract,
    mint: p.mint,
    bidder_tokens: ata(p.bidder, p.mint, TOKEN),
    rent: SYSVAR_RENT_PUBKEY,
  });
}

export function listingOf(vm: Vm, asset: PublicKey) {
  const a = vm.account(listingPda(asset));
  return a ? (decode(idl, 'Listing', a.data) as Record<string, any>) : null;
}

export function bidOf(vm: Vm, asset: PublicKey, bidder: PublicKey) {
  const a = vm.account(bidPda(listingPda(asset), bidder));
  return a ? (decode(idl, 'Bid', a.data) as Record<string, any>) : null;
}

export const events = (name: string, payloads: Buffer[]) => findEvents(idl, name, payloads) as Record<string, any>[];
