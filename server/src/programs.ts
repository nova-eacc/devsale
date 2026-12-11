import { PublicKey } from '@solana/web3.js';
import pumpIdl from './idl/pump.json' with { type: 'json' };
import ammIdl from './idl/pump_amm.json' with { type: 'json' };
import feesIdl from './idl/pump_fees.json' with { type: 'json' };
import {
  EVENT_CPI_TAG,
  decodeAccount,
  decodeEventBody,
  idlDiscriminator,
  type Decoded,
  type Idl,
} from './idl.js';
import { b58decode } from './base58.js';
import type { RpcTx } from './rpc.js';

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_AMM = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const PUMP_FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
export const STREAMFLOW = 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const SYSTEM = '11111111111111111111111111111111';
export const METAPLEX = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';

export const pump = pumpIdl as Idl;
export const pumpAmm = ammIdl as Idl;
export const pumpFees = feesIdl as Idl;

const pk = (s: string) => new PublicKey(s);
const seed = (s: string) => Buffer.from(s);
const pda = (seeds: Buffer[], program: string) => PublicKey.findProgramAddressSync(seeds, pk(program))[0].toBase58();

export const bondingCurveAddress = (mint: string) => pda([seed('bonding-curve'), pk(mint).toBuffer()], PUMP);
export const sharingConfigAddress = (mint: string) => pda([seed('sharing-config'), pk(mint).toBuffer()], PUMP_FEES);
export const pumpFeeConfigAddress = pda([seed('fee_config'), pk(PUMP).toBuffer()], PUMP_FEES);
export const ammFeeConfigAddress = pda([seed('fee_config'), pk(PUMP_AMM).toBuffer()], PUMP_FEES);
export const metadataAddress = (mint: string) =>
  pda([seed('metadata'), pk(METAPLEX).toBuffer(), pk(mint).toBuffer()], METAPLEX);

export function canonicalPoolAddress(mint: string): string {
  const poolAuthority = pda([seed('pool-authority'), pk(mint).toBuffer()], PUMP);
  const index = Buffer.alloc(2);
  return pda([seed('pool'), index, pk(poolAuthority).toBuffer(), pk(mint).toBuffer(), pk(WSOL).toBuffer()], PUMP_AMM);
}

export interface BondingCurve {
  virtualTokenReserves: bigint;
  virtualQuoteReserves: bigint;
  realTokenReserves: bigint;
  realQuoteReserves: bigint;
  tokenTotalSupply: bigint;
  complete: boolean;
  creator: string;
  isHolderReward: boolean;
  isCashbackCoin: boolean;
  canEditCreatorFee: boolean;
  quoteMint: string | null;
  createdAtSlot: bigint;
  taxExemptCreator: string | null;
}

export const BONDING_CURVE_DISC = idlDiscriminator(pump, 'accounts', 'BondingCurve');
export const BONDING_CURVE_CREATOR_OFFSET = 49;
export const BONDING_CURVE_TAX_EXEMPT_OFFSET = 174;

export function decodeBondingCurve(data: Buffer): BondingCurve | null {
  const d = decodeAccount(pump, 'BondingCurve', data, { tolerant: true });
  if (!d || d.creator === undefined) return null;
  const quote = d.quote_mint as string | undefined;
  return {
    virtualTokenReserves: d.virtual_token_reserves,
    virtualQuoteReserves: d.virtual_quote_reserves,
    realTokenReserves: d.real_token_reserves,
    realQuoteReserves: d.real_quote_reserves,
    tokenTotalSupply: d.token_total_supply,
    complete: d.complete,
    creator: d.creator,
    isHolderReward: d.is_holder_reward === true,
    isCashbackCoin: d.is_cashback_coin === true,
    canEditCreatorFee: d.can_edit_creator_fee === true,
    quoteMint: quote && quote !== SYSTEM && quote !== WSOL ? quote : null,
    createdAtSlot: d.created_at_slot ?? 0n,
    taxExemptCreator: d.tax_exempt_creator && d.tax_exempt_creator !== SYSTEM ? d.tax_exempt_creator : null,
  };
}

export interface Pool {
  creator: string;
  baseMint: string;
  quoteMint: string;
  poolBaseTokenAccount: string;
  poolQuoteTokenAccount: string;
  coinCreator: string;
  virtualQuoteReserves: bigint;
  isCashbackCoin: boolean;
  canEditCreatorFee: boolean;
}

export function decodePool(data: Buffer): Pool | null {
  const d = decodeAccount(pumpAmm, 'Pool', data, { tolerant: true });
  if (!d || d.coin_creator === undefined) return null;
  return {
    creator: d.creator,
    baseMint: d.base_mint,
    quoteMint: d.quote_mint,
    poolBaseTokenAccount: d.pool_base_token_account,
    poolQuoteTokenAccount: d.pool_quote_token_account,
    coinCreator: d.coin_creator,
    virtualQuoteReserves: d.virtual_quote_reserves ?? 0n,
    isCashbackCoin: d.is_cashback_coin === true,
    canEditCreatorFee: d.can_edit_creator_fee === true,
  };
}

export const SHARING_CONFIG_DISC = idlDiscriminator(pumpFees, 'accounts', 'SharingConfig');
/** 8 discriminator, bump, version, status, mint (32), then admin. */
export const SHARING_CONFIG_ADMIN_OFFSET = 8 + 1 + 1 + 1 + 32;

export interface SharingConfig {
  active: boolean;
  mint: string;
  admin: string;
  adminRevoked: boolean;
  shareholders: { address: string; shareBps: number }[];
}

export function decodeSharingConfig(data: Buffer): SharingConfig | null {
  const d = decodeAccount(pumpFees, 'SharingConfig', data);
  if (!d) return null;
  return {
    active: d.status === 'Active',
    mint: d.mint,
    admin: d.admin,
    adminRevoked: d.admin_revoked,
    shareholders: (d.shareholders as { address: string; share_bps: number }[]).map((s) => ({
      address: s.address,
      shareBps: s.share_bps,
    })),
  };
}

export interface FeeTier {
  marketCapLamportsThreshold: bigint;
  creatorFeeBps: bigint;
  lpFeeBps: bigint;
  protocolFeeBps: bigint;
}

export interface FeeConfig {
  flatCreatorFeeBps: bigint;
  tiers: FeeTier[];
}

export function decodeFeeConfig(data: Buffer): FeeConfig | null {
  const d = decodeAccount(pumpFees, 'FeeConfig', data);
  if (!d) return null;
  const tier = (t: Decoded): FeeTier => ({
    marketCapLamportsThreshold: t.market_cap_lamports_threshold,
    creatorFeeBps: t.fees.creator_fee_bps,
    lpFeeBps: t.fees.lp_fee_bps,
    protocolFeeBps: t.fees.protocol_fee_bps,
  });
  return {
    flatCreatorFeeBps: d.flat_fees.creator_fee_bps,
    tiers: (d.fee_tiers as Decoded[]).map(tier),
  };
}

export interface ProgramEvent {
  program: string;
  name: string;
  data: Decoded;
}

export interface EventSource {
  program: string;
  idl: Idl;
  events: string[];
}

export function eventSource(program: string, idl: Idl, events?: string[]): EventSource {
  return { program, idl, events: events ?? (idl.events ?? []).map((e) => e.name) };
}

export const PUMP_EVENTS = eventSource(PUMP, pump, ['TradeEvent']);
export const AMM_EVENTS = eventSource(PUMP_AMM, pumpAmm, ['BuyEvent', 'SellEvent']);

export function accountKeys(tx: RpcTx): string[] {
  const loaded = tx.meta?.loadedAddresses;
  return [...tx.transaction.message.accountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
}

export function extractEvents(tx: RpcTx, sources: EventSource[]): ProgramEvent[] {
  if (!tx.meta || tx.meta.err) return [];
  const keys = accountKeys(tx);
  const bySource = new Map<string, { source: EventSource; discs: Map<string, string> }>();
  for (const s of sources) {
    const discs = new Map<string, string>();
    for (const e of s.events) discs.set(idlDiscriminator(s.idl, 'events', e).toString('hex'), e);
    bySource.set(s.program, { source: s, discs });
  }
  const out: ProgramEvent[] = [];
  for (const inner of tx.meta.innerInstructions ?? []) {
    for (const ix of inner.instructions) {
      const entry = bySource.get(keys[ix.programIdIndex] ?? '');
      if (!entry) continue;
      let raw: Buffer;
      try {
        raw = b58decode(ix.data);
      } catch {
        continue;
      }
      if (raw.length < 16 || !raw.subarray(0, 8).equals(EVENT_CPI_TAG)) continue;
      const name = entry.discs.get(raw.subarray(8, 16).toString('hex'));
      if (!name) continue;
      out.push({ program: entry.source.program, name, data: decodeEventBody(entry.source.idl, name, raw.subarray(16)) });
    }
  }
  if (out.length > 0) return out;
  const allDiscs = new Map<string, { source: EventSource; name: string }>();
  for (const { source, discs } of bySource.values()) for (const [h, n] of discs) allDiscs.set(h, { source, name: n });
  for (const line of tx.meta.logMessages ?? []) {
    if (!line.startsWith('Program data: ')) continue;
    const raw = Buffer.from(line.slice(14), 'base64');
    const hit = raw.length >= 8 ? allDiscs.get(raw.subarray(0, 8).toString('hex')) : undefined;
    if (hit) out.push({ program: hit.source.program, name: hit.name, data: decodeEventBody(hit.source.idl, hit.name, raw.subarray(8)) });
  }
  return out;
}
