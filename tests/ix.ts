import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import {
  ATA,
  MAYHEM,
  PUMP,
  PUMP_AMM,
  PUMP_FEES,
  SYSTEM,
  TOKEN,
  TOKEN_2022,
  WSOL,
  ammCreatorVaultAuthority,
  ammEventAuthority,
  ata,
  bondingCurve,
  creatorVault,
  feesEventAuthority,
  globalVolumeAccumulator,
  mayhemGlobalParams,
  mayhemSolVault,
  mayhemState,
  mintAuthority,
  pumpEventAuthority,
  pumpFeeConfig,
  pumpGlobal,
  sharingConfig,
  userVolumeAccumulator,
} from '../scripts/pump.ts';
import { PROBE, disc, str, u16, u32, u64 } from './harness.ts';

type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const r = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const w = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
const sw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: true, isWritable: true });
const sr = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: true, isWritable: false });

export const probeAuthority = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('fee-auth'), mint.toBuffer()], PROBE)[0];

export function createV2(
  mint: PublicKey,
  user: PublicKey,
  creator: PublicKey,
  opts: { creatorFeeBps?: bigint; isHolderReward?: boolean } = {},
): TransactionInstruction {
  const bc = bondingCurve(mint);
  const data = Buffer.concat([
    disc('create_v2'),
    str('DevSale Probe'),
    str('DSP'),
    str('https://example.invalid/m.json'),
    creator.toBuffer(),
    Buffer.from([0]),
    Buffer.from([0]),
    u64(opts.creatorFeeBps ?? 0n),
    Buffer.from([opts.isHolderReward ? 1 : 0]),
  ]);
  return new TransactionInstruction({
    programId: PUMP,
    data,
    keys: [
      sw(mint),
      r(mintAuthority),
      w(bc),
      w(ata(bc, mint, TOKEN_2022)),
      r(pumpGlobal),
      sw(user),
      r(SYSTEM),
      r(TOKEN_2022),
      r(ATA),
      w(MAYHEM),
      r(mayhemGlobalParams),
      w(mayhemSolVault),
      w(mayhemState(mint)),
      w(ata(mayhemSolVault, mint, TOKEN_2022)),
      r(pumpEventAuthority),
      r(PUMP),
    ],
  });
}

export function createAta(payer: PublicKey, owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey) {
  return new TransactionInstruction({
    programId: ATA,
    data: Buffer.from([1]),
    keys: [sw(payer), w(ata(owner, mint, tokenProgram)), r(owner), r(mint), r(SYSTEM), r(tokenProgram)],
  });
}

export function buy(opts: {
  mint: PublicKey;
  user: PublicKey;
  feeRecipient: PublicKey;
  curveCreator: PublicKey;
  buybackFeeRecipient: PublicKey;
  amount: bigint;
  maxSol: bigint;
}): TransactionInstruction {
  const bc = bondingCurve(opts.mint);
  return new TransactionInstruction({
    programId: PUMP,
    data: Buffer.concat([disc('buy'), u64(opts.amount), u64(opts.maxSol), Buffer.from([0]), Buffer.from([0])]),
    keys: [
      r(pumpGlobal),
      w(opts.feeRecipient),
      r(opts.mint),
      w(bc),
      w(ata(bc, opts.mint, TOKEN_2022)),
      w(ata(opts.user, opts.mint, TOKEN_2022)),
      sw(opts.user),
      r(SYSTEM),
      r(TOKEN_2022),
      w(creatorVault(opts.curveCreator)),
      r(pumpEventAuthority),
      r(PUMP),
      r(globalVolumeAccumulator),
      w(userVolumeAccumulator(opts.user)),
      r(pumpFeeConfig),
      r(PUMP_FEES),
      r(bondingCurveV2(opts.mint)),
      w(opts.buybackFeeRecipient),
    ],
  });
}

export function createFeeSharingConfig(payer: PublicKey, mint: PublicKey, payerSigner = true): TransactionInstruction {
  return new TransactionInstruction({
    programId: PUMP_FEES,
    data: disc('create_fee_sharing_config'),
    keys: [
      r(feesEventAuthority),
      r(PUMP_FEES),
      { pubkey: payer, isSigner: payerSigner, isWritable: true },
      r(pumpGlobal),
      r(mint),
      w(sharingConfig(mint)),
      r(SYSTEM),
      w(bondingCurve(mint)),
      r(PUMP),
      r(pumpEventAuthority),
      r(PUMP_FEES),
      r(PUMP_FEES),
      r(PUMP_FEES),
    ],
  });
}

export function updateFeeSharesKeys(authority: PublicKey, mint: PublicKey, currentShareholders: PublicKey[]): Meta[] {
  const sc = sharingConfig(mint);
  const cva = ammCreatorVaultAuthority(sc);
  return [
    r(feesEventAuthority),
    r(PUMP_FEES),
    { pubkey: authority, isSigner: true, isWritable: false },
    r(pumpGlobal),
    r(mint),
    w(sc),
    r(bondingCurve(mint)),
    w(creatorVault(sc)),
    r(SYSTEM),
    r(PUMP),
    r(pumpEventAuthority),
    r(PUMP_AMM),
    r(ammEventAuthority),
    r(WSOL),
    r(TOKEN),
    r(ATA),
    w(cva),
    w(ata(cva, WSOL, TOKEN)),
    ...currentShareholders.map(w),
  ];
}

export function updateFeeSharesV2Keys(authority: PublicKey, mint: PublicKey, currentShareholders: PublicKey[]): Meta[] {
  const sc = sharingConfig(mint);
  const cva = ammCreatorVaultAuthority(sc);
  const pcv = creatorVault(sc);
  return [
    r(feesEventAuthority),
    r(PUMP_FEES),
    { pubkey: authority, isSigner: true, isWritable: true },
    r(pumpGlobal),
    r(mint),
    w(sc),
    r(bondingCurve(mint)),
    w(pcv),
    w(ata(pcv, WSOL, TOKEN)),
    r(SYSTEM),
    r(PUMP),
    r(pumpEventAuthority),
    r(PUMP_AMM),
    r(ammEventAuthority),
    r(WSOL),
    r(TOKEN),
    r(ATA),
    w(cva),
    w(ata(cva, WSOL, TOKEN)),
    ...currentShareholders.map(w),
  ];
}

export const shareholdersData = (holders: { address: PublicKey; bps: number }[]) =>
  Buffer.concat([u32(holders.length), ...holders.flatMap((h) => [h.address.toBuffer(), u16(h.bps)])]);

export function updateFeeShares(
  version: 1 | 2,
  authority: PublicKey,
  mint: PublicKey,
  current: PublicKey[],
  holders: { address: PublicKey; bps: number }[],
) {
  return new TransactionInstruction({
    programId: PUMP_FEES,
    data: Buffer.concat([disc(version === 1 ? 'update_fee_shares' : 'update_fee_shares_v2'), shareholdersData(holders)]),
    keys: version === 1 ? updateFeeSharesKeys(authority, mint, current) : updateFeeSharesV2Keys(authority, mint, current),
  });
}

export function distributeCreatorFees(mint: PublicKey, shareholders: PublicKey[]) {
  const sc = sharingConfig(mint);
  return new TransactionInstruction({
    programId: PUMP,
    data: disc('distribute_creator_fees'),
    keys: [
      r(mint),
      r(bondingCurve(mint)),
      r(sc),
      w(creatorVault(sc)),
      r(SYSTEM),
      r(pumpEventAuthority),
      r(PUMP),
      ...shareholders.map(w),
    ],
  });
}

export function probe(opts: {
  tag: 0 | 1 | 2;
  buyer: PublicKey;
  buyerSigns: boolean;
  seller: PublicKey;
  lamports: bigint;
  mint: PublicKey;
  target: PublicKey;
  payload: Buffer;
  cpiKeys: Meta[];
}) {
  const pda = probeAuthority(opts.mint);
  return new TransactionInstruction({
    programId: PROBE,
    data: Buffer.concat([Buffer.from([opts.tag]), u64(opts.lamports), opts.mint.toBuffer(), opts.payload]),
    keys: [
      { pubkey: opts.buyer, isSigner: opts.buyerSigns, isWritable: true },
      w(opts.seller),
      r(SYSTEM),
      { pubkey: pda, isSigner: false, isWritable: true },
      r(opts.target),
      ...opts.cpiKeys.map((k) => (k.pubkey.equals(pda) ? { ...k, isSigner: false } : k)),
    ],
  });
}

export function decodeSharingConfig(data: Buffer) {
  let o = 8;
  const bump = data[o++]!;
  const version = data[o++]!;
  const status = data[o++]!;
  const mint = new PublicKey(data.subarray(o, o + 32));
  o += 32;
  const admin = new PublicKey(data.subarray(o, o + 32));
  o += 32;
  const adminRevoked = data[o++] === 1;
  const n = data.readUInt32LE(o);
  o += 4;
  const shareholders: { address: PublicKey; bps: number }[] = [];
  for (let i = 0; i < n; i++) {
    shareholders.push({ address: new PublicKey(data.subarray(o, o + 32)), bps: data.readUInt16LE(o + 32) });
    o += 34;
  }
  return { bump, version, status, mint, admin, adminRevoked, shareholders, tail: data.subarray(o).toString('hex') };
}

export const curveCreator = (data: Buffer) => new PublicKey(data.subarray(8 + 41, 8 + 73));
export const globalFeeRecipient = (data: Buffer) => new PublicKey(data.subarray(41, 73));
export const globalBuybackFeeRecipient = (data: Buffer) => new PublicKey(data.subarray(741, 773));
export const bondingCurveV2 = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('bonding-curve-v2'), mint.toBuffer()], PUMP)[0];
