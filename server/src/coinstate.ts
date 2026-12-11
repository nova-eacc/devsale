import { ammMarketCap, curveRate, gradRate, type CreatorRate } from './fees.js';
import { parseMint, tokenAmount } from './mint.js';
import {
  ammFeeConfigAddress,
  bondingCurveAddress,
  canonicalPoolAddress,
  decodeBondingCurve,
  decodeFeeConfig,
  decodePool,
  decodeSharingConfig,
  metadataAddress,
  pumpFeeConfigAddress,
  sharingConfigAddress,
  type FeeConfig,
  type SharingConfig,
} from './programs.js';
import type { Rpc, RpcAccount } from './rpc.js';
import { decodeLock, lockRemaining, type Lock } from './streamflow.js';

export interface CoinState {
  mint: string;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  decimals: number;
  supply: bigint;
  curve: string;
  pool: string;
  complete: boolean;
  creator: string;
  isHolderReward: boolean;
  quoteMint: string | null;
  sharing: { exists: boolean; admin: string | null; adminRevoked: boolean | null; shareholders: SharingConfig['shareholders'] };
  rate: CreatorRate;
  updatedAt: number;
}

export interface FeeConfigs {
  pump: FeeConfig;
  amm: FeeConfig;
}

export class FeeConfigCache {
  private cached: { at: number; value: FeeConfigs } | null = null;
  constructor(private readonly ttlMs = 600_000, private readonly now: () => number = Date.now) {}

  async get(rpc: Rpc): Promise<FeeConfigs> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) return this.cached.value;
    const [p, a] = await rpc.getMultipleAccounts([pumpFeeConfigAddress, ammFeeConfigAddress]);
    const pump = p && decodeFeeConfig(p.data);
    const amm = a && decodeFeeConfig(a.data);
    if (!pump || !amm) {
      if (this.cached) return this.cached.value;
      throw new Error('fee config accounts unreadable');
    }
    this.cached = { at: this.now(), value: { pump, amm } };
    return this.cached.value;
  }
}

export const curveFeeBps = (c: FeeConfig): FeeConfig => (c.flatCreatorFeeBps > 0n || c.tiers.length === 0 ? c : { ...c, flatCreatorFeeBps: c.tiers[0]!.creatorFeeBps });

export function buildCoinState(
  mint: string,
  accounts: { curve: RpcAccount | null; sharing: RpcAccount | null; mint: RpcAccount | null; metadata: RpcAccount | null; pool: RpcAccount | null; poolBase: RpcAccount | null; poolQuote: RpcAccount | null },
  configs: FeeConfigs,
  now: number,
): CoinState | null {
  const curve = accounts.curve && decodeBondingCurve(accounts.curve.data);
  if (!curve) return null;
  const info = accounts.mint && parseMint(accounts.mint.owner, accounts.mint.data, accounts.metadata?.data);
  const sharing = accounts.sharing && decodeSharingConfig(accounts.sharing.data);
  const pool = accounts.pool && decodePool(accounts.pool.data);
  const supply = info ? info.supply : curve.tokenTotalSupply;
  let rate: CreatorRate = curveRate(curveFeeBps(configs.pump));
  if (curve.complete && pool && accounts.poolBase && accounts.poolQuote) {
    const mcap = ammMarketCap(tokenAmount(accounts.poolBase.data), tokenAmount(accounts.poolQuote.data), pool.virtualQuoteReserves, supply);
    rate = gradRate(configs.amm, mcap);
  } else if (curve.complete) {
    rate = { stage: 'grad', creatorFeeBps: 0, marketCapLamports: null, tierIndex: null };
  }
  return {
    mint,
    name: info?.name ?? null,
    symbol: info?.symbol ?? null,
    uri: info?.uri ?? null,
    decimals: info?.decimals ?? 6,
    supply,
    curve: bondingCurveAddress(mint),
    pool: canonicalPoolAddress(mint),
    complete: curve.complete,
    creator: curve.creator,
    isHolderReward: curve.isHolderReward,
    quoteMint: curve.quoteMint,
    sharing: sharing
      ? { exists: true, admin: sharing.admin, adminRevoked: sharing.adminRevoked, shareholders: sharing.shareholders }
      : { exists: false, admin: null, adminRevoked: null, shareholders: [] },
    rate,
    updatedAt: now,
  };
}

export async function fetchCoinState(rpc: Rpc, mint: string, configs: FeeConfigs, now = Math.floor(Date.now() / 1000)): Promise<CoinState | null> {
  const poolKey = canonicalPoolAddress(mint);
  const accs = await rpc.getMultipleAccounts([
    bondingCurveAddress(mint),
    sharingConfigAddress(mint),
    mint,
    metadataAddress(mint),
    poolKey,
  ]);
  const at = (i: number) => accs[i] ?? null;
  const [curve, sharing, mintAcc, metadata, pool] = [at(0), at(1), at(2), at(3), at(4)];
  let poolBase: RpcAccount | null = null;
  let poolQuote: RpcAccount | null = null;
  const decodedPool = pool && decodePool(pool.data);
  if (decodedPool && curve) {
    const t = await rpc.getMultipleAccounts([decodedPool.poolBaseTokenAccount, decodedPool.poolQuoteTokenAccount]);
    poolBase = t[0] ?? null;
    poolQuote = t[1] ?? null;
  }
  return buildCoinState(mint, { curve, sharing, mint: mintAcc, metadata, pool, poolBase, poolQuote }, configs, now);
}

export interface LockState {
  contract: string;
  lock: Lock;
  mintProgram: string | null;
  decimals: number | null;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  remaining: bigint;
  updatedAt: number;
}

export async function fetchLockState(rpc: Rpc, contract: string, now = Math.floor(Date.now() / 1000)): Promise<LockState | null> {
  const acc = await rpc.getAccount(contract);
  const lock = acc && decodeLock(acc.data);
  if (!lock) return null;
  const ms = await rpc.getMultipleAccounts([lock.mint, metadataAddress(lock.mint)]);
  const mintAcc = ms[0] ?? null;
  const meta = ms[1] ?? null;
  const info = mintAcc && parseMint(mintAcc.owner, mintAcc.data, meta?.data);
  return {
    contract,
    lock,
    mintProgram: mintAcc?.owner ?? null,
    decimals: info?.decimals ?? null,
    name: info?.name ?? null,
    symbol: info?.symbol ?? null,
    uri: info?.uri ?? null,
    remaining: lockRemaining(lock),
    updatedAt: now,
  };
}
