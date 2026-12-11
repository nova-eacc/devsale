import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Keypair, PublicKey, SYSVAR_RENT_PUBKEY, TransactionInstruction } from '@solana/web3.js';
import { ATA, SYSTEM, TOKEN, ata } from '../scripts/pump.ts';
import {
  STREAMFLOW,
  STREAMFLOW_FEE_ORACLE,
  STREAMFLOW_TREASURY,
  STREAMFLOW_WITHDRAWOR,
  decodeContract,
  escrowTokens,
} from '../scripts/streamflow.ts';
import { Vm, disc, u64 } from './harness.ts';

export const LOCK_SALE = Keypair.fromSeed(createHash('sha256').update('devsale-lock-sale').digest()).publicKey;

export interface StreamflowFixtures {
  fetchedAt: string;
  slot: number;
  program: { lastDeploySlot: number; sha256: string; sha256TrimmedTrailingZeros: string; programDataSlot: number };
  accounts: Record<string, { address: string; lamports: number; owner: string; executable: boolean; data: string }>;
}

export const sfFixtures: StreamflowFixtures = JSON.parse(readFileSync('fixtures/streamflow.json', 'utf8'));

type Addr = Parameters<Vm['svm']['getAccount']>[0];

export function streamflowVm(): Vm {
  const vm = new Vm();
  vm.svm.addProgramFromFile(STREAMFLOW.toBase58() as Addr, 'fixtures/programs/streamflow.so');
  vm.svm.addProgramFromFile(LOCK_SALE.toBase58() as Addr, 'target/deploy/lock_sale.so');
  for (const a of Object.values(sfFixtures.accounts)) {
    vm.setAccount(new PublicKey(a.address), {
      lamports: BigInt(a.lamports),
      owner: new PublicKey(a.owner),
      data: Buffer.from(a.data, 'base64'),
      executable: a.executable,
    });
  }
  return vm;
}

const coption = (k: PublicKey | null) =>
  k ? Buffer.concat([Buffer.from([1, 0, 0, 0]), k.toBuffer()]) : Buffer.alloc(36);

export function putMint(vm: Vm, mint: PublicKey, authority: PublicKey, supply: bigint) {
  const data = Buffer.concat([coption(authority), u64(supply), Buffer.from([6, 1]), coption(null)]);
  vm.setAccount(mint, { lamports: vm.svm.minimumBalanceForRentExemption(82n), owner: TOKEN, data });
}

export function putTokenAccount(vm: Vm, owner: PublicKey, mint: PublicKey, amount: bigint): PublicKey {
  const key = ata(owner, mint, TOKEN);
  const data = Buffer.concat([
    mint.toBuffer(),
    owner.toBuffer(),
    u64(amount),
    coption(null),
    Buffer.from([1]),
    Buffer.alloc(12),
    u64(0),
    coption(null),
  ]);
  vm.setAccount(key, { lamports: vm.svm.minimumBalanceForRentExemption(165n), owner: TOKEN, data });
  return key;
}

export function tokenBalance(vm: Vm, key: PublicKey): bigint | null {
  const a = vm.account(key);
  if (!a || a.data.length < 72) return null;
  return a.data.readBigUInt64LE(64);
}

export interface LockFlags {
  cancelableBySender: number;
  cancelableByRecipient: number;
  automaticWithdrawal: number;
  transferableBySender: number;
  transferableByRecipient: number;
  canTopup: number;
}

export const NO_FLAGS: LockFlags = {
  cancelableBySender: 0,
  cancelableByRecipient: 0,
  automaticWithdrawal: 0,
  transferableBySender: 0,
  transferableByRecipient: 0,
  canTopup: 0,
};

export function createLockIx(p: {
  sender: PublicKey;
  recipient: PublicKey;
  metadata: PublicKey;
  mint: PublicKey;
  amount: bigint;
  unlockAt: bigint;
  flags: LockFlags;
  name?: string;
}): TransactionInstruction {
  const f = p.flags;
  const name = Buffer.alloc(64);
  name.write(p.name ?? 'devsale probe lock');
  const data = Buffer.concat([
    disc('create'),
    u64(p.unlockAt),
    u64(p.amount),
    u64(1),
    u64(1),
    u64(p.unlockAt),
    u64(p.amount),
    Buffer.from([
      f.cancelableBySender,
      f.cancelableByRecipient,
      f.automaticWithdrawal,
      f.transferableBySender,
      f.transferableByRecipient,
      f.canTopup,
    ]),
    name,
    u64(1),
    Buffer.from([1, 0, 1, 0]),
    Buffer.alloc(10),
  ]);
  const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  return new TransactionInstruction({
    programId: STREAMFLOW,
    data,
    keys: [
      w(p.sender, true),
      w(ata(p.sender, p.mint, TOKEN)),
      w(p.recipient),
      w(p.metadata, true),
      w(escrowTokens(p.metadata)),
      w(ata(p.recipient, p.mint, TOKEN)),
      w(STREAMFLOW_TREASURY),
      w(ata(STREAMFLOW_TREASURY, p.mint, TOKEN)),
      w(STREAMFLOW_WITHDRAWOR),
      w(p.sender),
      w(ata(p.sender, p.mint, TOKEN)),
      r(p.mint),
      r(STREAMFLOW_FEE_ORACLE),
      r(SYSVAR_RENT_PUBKEY),
      r(STREAMFLOW),
      r(TOKEN),
      r(ATA),
      r(SYSTEM),
    ],
  });
}

export function transferRecipientIx(authority: PublicKey, newRecipient: PublicKey, metadata: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: STREAMFLOW,
    data: Buffer.concat([disc('transfer_recipient'), Buffer.alloc(10)]),
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: newRecipient, isSigner: false, isWritable: true },
      { pubkey: ata(newRecipient, mint, TOKEN), isSigner: false, isWritable: true },
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: TOKEN, isSigner: false, isWritable: false },
      { pubkey: ATA, isSigner: false, isWritable: false },
      { pubkey: SYSTEM, isSigner: false, isWritable: false },
    ],
  });
}

function contractAccounts(vm: Vm, metadata: PublicKey) {
  const c = decodeContract(vm.account(metadata)!.data);
  return { c, treasuryTokens: ata(c.treasury, c.mint, TOKEN), partnerTokens: ata(c.partner, c.mint, TOKEN) };
}

export function withdrawIx(vm: Vm, authority: PublicKey, metadata: PublicKey, recipientOverride?: PublicKey) {
  const { c, treasuryTokens, partnerTokens } = contractAccounts(vm, metadata);
  const recipient = recipientOverride ?? c.recipient;
  const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
  return new TransactionInstruction({
    programId: STREAMFLOW,
    data: Buffer.concat([disc('withdraw'), u64(0xffffffffffffffffn), Buffer.alloc(10)]),
    keys: [
      w(authority, true),
      w(recipient),
      w(ata(recipient, c.mint, TOKEN)),
      w(metadata),
      w(c.escrowTokens),
      w(c.treasury),
      w(treasuryTokens),
      w(c.partner),
      w(partnerTokens),
      w(c.mint),
      { pubkey: TOKEN, isSigner: false, isWritable: false },
    ],
  });
}

export function cancelIx(vm: Vm, authority: PublicKey, metadata: PublicKey) {
  const { c, treasuryTokens, partnerTokens } = contractAccounts(vm, metadata);
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  return new TransactionInstruction({
    programId: STREAMFLOW,
    data: Buffer.concat([disc('cancel'), Buffer.alloc(10)]),
    keys: [
      { pubkey: authority, isSigner: true, isWritable: false },
      w(c.sender),
      w(ata(c.sender, c.mint, TOKEN)),
      w(c.recipient),
      w(ata(c.recipient, c.mint, TOKEN)),
      w(metadata),
      w(c.escrowTokens),
      w(c.treasury),
      w(treasuryTokens),
      w(c.partner),
      w(partnerTokens),
      w(c.mint),
      { pubkey: TOKEN, isSigner: false, isWritable: false },
    ],
  });
}

export const bidEscrow = (contract: PublicKey, buyer: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('bid'), contract.toBuffer(), buyer.toBuffer()], LOCK_SALE)[0];

export function bidIx(buyer: PublicKey, contract: PublicKey, lamports: bigint) {
  return new TransactionInstruction({
    programId: LOCK_SALE,
    data: Buffer.concat([Buffer.from([0]), u64(lamports)]),
    keys: [
      { pubkey: buyer, isSigner: true, isWritable: true },
      { pubkey: bidEscrow(contract, buyer), isSigner: false, isWritable: true },
      { pubkey: contract, isSigner: false, isWritable: false },
      { pubkey: SYSTEM, isSigner: false, isWritable: false },
    ],
  });
}

export function acceptIx(p: {
  seller: PublicKey;
  buyer: PublicKey;
  fee: PublicKey;
  contract: PublicKey;
  mint: PublicKey;
  minPrice: bigint;
  guard: boolean;
}) {
  const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  return new TransactionInstruction({
    programId: LOCK_SALE,
    data: Buffer.concat([Buffer.from([1]), u64(p.minPrice), Buffer.from([p.guard ? 1 : 0])]),
    keys: [
      w(p.seller, true),
      w(p.buyer),
      w(bidEscrow(p.contract, p.buyer)),
      w(p.fee),
      w(p.contract),
      w(ata(p.buyer, p.mint, TOKEN)),
      r(p.mint),
      r(SYSVAR_RENT_PUBKEY),
      r(TOKEN),
      r(ATA),
      r(SYSTEM),
      r(STREAMFLOW),
    ],
  });
}

export function updateIx(
  authority: PublicKey,
  metadata: PublicKey,
  f: { transferableBySender?: number; transferableByRecipient?: number; cancelableBySender?: number },
) {
  const opt = (v: number | undefined) => (v === undefined ? [0] : [1, v]);
  const data = Buffer.concat([
    disc('update'),
    Buffer.from([0, 0, 0, ...opt(f.transferableBySender), ...opt(f.transferableByRecipient), ...opt(f.cancelableBySender), 0]),
    Buffer.alloc(20),
  ]);
  return new TransactionInstruction({
    programId: STREAMFLOW,
    data,
    keys: [
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: STREAMFLOW_WITHDRAWOR, isSigner: false, isWritable: true },
      { pubkey: SYSTEM, isSigner: false, isWritable: false },
    ],
  });
}
