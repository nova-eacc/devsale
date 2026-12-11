import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import {
  ATA,
  PUMP,
  PUMP_AMM,
  SYSTEM,
  TOKEN,
  TOKEN_2022,
  WSOL,
  ammCreatorVaultAuthority,
  ammEventAuthority,
  ammFeeConfig,
  ammGlobalConfig,
  ata,
  bondingCurve,
  creatorVault,
  PUMP_FEES,
  pumpEventAuthority,
  pumpGlobal,
  sharingConfig,
} from '../scripts/pump.ts';
import { disc, u64 } from './harness.ts';

type Meta = { pubkey: PublicKey; isSigner: boolean; isWritable: boolean };
const r = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: false });
const w = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: false, isWritable: true });
const sw = (pubkey: PublicKey): Meta => ({ pubkey, isSigner: true, isWritable: true });

const pda = (seeds: Buffer[], program: PublicKey) => PublicKey.findProgramAddressSync(seeds, program)[0];
export const poolAuthority = (mint: PublicKey) => pda([Buffer.from('pool-authority'), mint.toBuffer()], PUMP);
export const canonicalPool = (mint: PublicKey) =>
  pda([Buffer.from('pool'), Buffer.from([0, 0]), poolAuthority(mint).toBuffer(), mint.toBuffer(), WSOL.toBuffer()], PUMP_AMM);
export const lpMint = (pool: PublicKey) => pda([Buffer.from('pool_lp_mint'), pool.toBuffer()], PUMP_AMM);
export const poolV2 = (mint: PublicKey) => pda([Buffer.from('pool-v2'), mint.toBuffer()], PUMP_AMM);
export const boostVaultAuthority = (pool: PublicKey) => pda([Buffer.from('boost_vault'), pool.toBuffer()], PUMP_AMM);
export const ammGlobalVolumeAccumulator = pda([Buffer.from('global_volume_accumulator')], PUMP_AMM);
export const ammUserVolumeAccumulator = (user: PublicKey) =>
  pda([Buffer.from('user_volume_accumulator'), user.toBuffer()], PUMP_AMM);

export function migrateV2(mint: PublicKey, user: PublicKey, withdrawAuthority: PublicKey) {
  const bc = bondingCurve(mint);
  const pool = canonicalPool(mint);
  const pa = poolAuthority(mint);
  const lp = lpMint(pool);
  return new TransactionInstruction({
    programId: PUMP,
    data: disc('migrate_v2'),
    keys: [
      r(pumpGlobal),
      w(withdrawAuthority),
      r(mint),
      r(WSOL),
      w(bc),
      w(ata(bc, mint, TOKEN_2022)),
      w(ata(bc, WSOL, TOKEN)),
      sw(user),
      r(SYSTEM),
      r(PUMP_AMM),
      w(pool),
      w(pa),
      w(ata(pa, mint, TOKEN_2022)),
      w(ata(pa, WSOL, TOKEN)),
      r(ammGlobalConfig),
      w(lp),
      w(ata(pa, lp, TOKEN_2022)),
      w(ata(pool, mint, TOKEN_2022)),
      w(ata(pool, WSOL, TOKEN)),
      r(TOKEN_2022),
      r(TOKEN),
      r(TOKEN_2022),
      r(ATA),
      r(ammEventAuthority),
      r(new PublicKey('SysvarRent111111111111111111111111111111111')),
      r(pumpEventAuthority),
      r(PUMP),
      r(boostVaultAuthority(pool)),
      w(ata(boostVaultAuthority(pool), WSOL, TOKEN)),
    ],
  });
}

export function wrapSol(owner: PublicKey, lamports: bigint): TransactionInstruction[] {
  return [
    new TransactionInstruction({
      programId: ATA,
      data: Buffer.from([1]),
      keys: [sw(owner), w(ata(owner, WSOL, TOKEN)), r(owner), r(WSOL), r(SYSTEM), r(TOKEN)],
    }),
    SystemProgram.transfer({ fromPubkey: owner, toPubkey: ata(owner, WSOL, TOKEN), lamports }),
    new TransactionInstruction({ programId: TOKEN, data: Buffer.from([17]), keys: [w(ata(owner, WSOL, TOKEN))] }),
  ];
}

export function ammBuy(opts: {
  mint: PublicKey;
  user: PublicKey;
  coinCreator: PublicKey;
  protocolFeeRecipient: PublicKey;
  buybackFeeRecipient: PublicKey;
  baseOut: bigint;
  maxQuoteIn: bigint;
}) {
  const pool = canonicalPool(opts.mint);
  const cva = ammCreatorVaultAuthority(opts.coinCreator);
  return new TransactionInstruction({
    programId: PUMP_AMM,
    data: Buffer.concat([disc('buy'), u64(opts.baseOut), u64(opts.maxQuoteIn), Buffer.from([1, 1])]),
    keys: [
      w(pool),
      sw(opts.user),
      r(ammGlobalConfig),
      r(opts.mint),
      r(WSOL),
      w(ata(opts.user, opts.mint, TOKEN_2022)),
      w(ata(opts.user, WSOL, TOKEN)),
      w(ata(pool, opts.mint, TOKEN_2022)),
      w(ata(pool, WSOL, TOKEN)),
      r(opts.protocolFeeRecipient),
      w(ata(opts.protocolFeeRecipient, WSOL, TOKEN)),
      r(TOKEN_2022),
      r(TOKEN),
      r(SYSTEM),
      r(ATA),
      r(ammEventAuthority),
      r(PUMP_AMM),
      w(ata(cva, WSOL, TOKEN)),
      r(cva),
      r(ammGlobalVolumeAccumulator),
      w(ammUserVolumeAccumulator(opts.user)),
      r(ammFeeConfig),
      r(PUMP_FEES),
      r(poolV2(opts.mint)),
      r(opts.buybackFeeRecipient),
      w(ata(opts.buybackFeeRecipient, WSOL, TOKEN)),
    ],
  });
}

export function transferCreatorFeesToPump(coinCreator: PublicKey) {
  const cva = ammCreatorVaultAuthority(coinCreator);
  return new TransactionInstruction({
    programId: PUMP_AMM,
    data: disc('transfer_creator_fees_to_pump'),
    keys: [
      r(WSOL),
      r(TOKEN),
      r(SYSTEM),
      r(ATA),
      r(coinCreator),
      w(cva),
      w(ata(cva, WSOL, TOKEN)),
      w(creatorVault(coinCreator)),
      r(ammEventAuthority),
      r(PUMP_AMM),
    ],
  });
}

export function migratePoolCoinCreator(mint: PublicKey) {
  return new TransactionInstruction({
    programId: PUMP_AMM,
    data: disc('migrate_pool_coin_creator'),
    keys: [w(canonicalPool(mint)), r(sharingConfig(mint)), r(ammEventAuthority), r(PUMP_AMM)],
  });
}

export function setCoinCreatorFeeBps(coinCreator: PublicKey, mint: PublicKey, bps: bigint, sharingConfigAccount?: PublicKey) {
  return new TransactionInstruction({
    programId: PUMP_AMM,
    data: Buffer.concat([disc('set_coin_creator_fee_bps'), u64(bps)]),
    keys: [
      { pubkey: coinCreator, isSigner: true, isWritable: false },
      r(ammGlobalConfig),
      w(canonicalPool(mint)),
      r(ammEventAuthority),
      r(PUMP_AMM),
      ...(sharingConfigAccount ? [r(sharingConfigAccount)] : []),
    ],
  });
}

export function adminSetCoinCreatorFeeEditable(admin: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: PUMP_AMM,
    data: disc('admin_set_coin_creator_fee_editable'),
    keys: [sw(admin), r(ammGlobalConfig), w(canonicalPool(mint)), r(SYSTEM), r(ammEventAuthority), r(PUMP_AMM)],
  });
}

export function adminCto(opts: {
  admin: PublicKey;
  mint: PublicKey;
  currentCreator: PublicKey;
  holderRewardsPda: PublicKey;
  isHolderReward?: boolean;
  creatorFeeBps?: bigint;
  newCreator?: PublicKey;
}) {
  const opt = (b: Buffer | null) => (b ? Buffer.concat([Buffer.from([1]), b]) : Buffer.from([0]));
  const data = Buffer.concat([
    disc('admin_cto'),
    opt(opts.isHolderReward === undefined ? null : Buffer.from([opts.isHolderReward ? 1 : 0])),
    opt(opts.creatorFeeBps === undefined ? null : u64(opts.creatorFeeBps)),
    opt(opts.newCreator ? opts.newCreator.toBuffer() : null),
  ]);
  const cv = creatorVault(opts.currentCreator);
  const hcv = creatorVault(opts.holderRewardsPda);
  const cva = ammCreatorVaultAuthority(opts.currentCreator);
  return new TransactionInstruction({
    programId: PUMP,
    data,
    keys: [
      sw(opts.admin),
      r(pumpGlobal),
      r(opts.mint),
      r(WSOL),
      r(TOKEN),
      r(ATA),
      r(SYSTEM),
      w(bondingCurve(opts.mint)),
      w(opts.currentCreator),
      w(ata(opts.currentCreator, WSOL, TOKEN)),
      w(cv),
      w(ata(cv, WSOL, TOKEN)),
      w(hcv),
      w(ata(hcv, WSOL, TOKEN)),
      r(PUMP_AMM),
      r(ammGlobalConfig),
      r(poolAuthority(opts.mint)),
      w(canonicalPool(opts.mint)),
      r(ammEventAuthority),
      w(cva),
      w(ata(cva, WSOL, TOKEN)),
      w(sharingConfig(opts.mint)),
      r(PUMP_FEES),
      r(PublicKey.findProgramAddressSync([Buffer.from('__event_authority')], PUMP_FEES)[0]),
      r(pumpEventAuthority),
      r(PUMP),
    ],
  });
}
