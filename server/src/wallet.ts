import { b58encode } from './base58.js';
import { mapPool } from './feesync.js';
import { parseMint } from './mint.js';
import type { Store } from './db.js';
import type { PriceFeed } from './price.js';
import { FeeConfigCache, curveFeeBps, type FeeConfigs } from './coinstate.js';
import { ammMarketCap, curveRate, gradRate } from './fees.js';
import { feeWindows, syncInfo } from './feeview.js';
import { tokenAmount } from './mint.js';
import {
  BONDING_CURVE_CREATOR_OFFSET,
  BONDING_CURVE_DISC,
  BONDING_CURVE_TAX_EXEMPT_OFFSET,
  PUMP,
  PUMP_FEES,
  SHARING_CONFIG_ADMIN_OFFSET,
  SHARING_CONFIG_DISC,
  STREAMFLOW,
  TOKEN,
  TOKEN_2022,
  bondingCurveAddress,
  canonicalPoolAddress,
  decodeBondingCurve,
  decodePool,
  decodeSharingConfig,
  metadataAddress,
  sharingConfigAddress,
  type BondingCurve,
  type Pool,
} from './programs.js';
import type { Money } from './query.js';
import { money } from './views.js';
import type { Rpc, RpcAccount } from './rpc.js';
import {
  CONTRACT_SIZE,
  LOCK_REASON_TEXT,
  RECIPIENT_OFFSET,
  decodeLock,
  lockReason,
  lockRemaining,
  type LockReason,
} from './streamflow.js';

export const MAX_WALLET_COINS = 150;
export const MAX_WALLET_LOCKS = 200;

export type CoinReason =
  | 'listable'
  | 'already_listed'
  | 'holder_reward'
  | 'cashback_coin'
  | 'creator_fee_editable'
  | 'quote_not_sol'
  | 'fee_split_set'
  | 'not_sharing_admin'
  | 'fee_sharing_paused'
  | 'not_creator'
  | 'pool_missing'
  | 'pool_creator_mismatch';

export const COIN_REASON_TEXT: Record<CoinReason, string> = {
  listable: 'ready to list',
  already_listed: 'already listed on devsale',
  holder_reward: 'holder-reward coins cannot split their creator fees',
  cashback_coin: 'cashback coins pay their creator fee to traders',
  creator_fee_editable: 'this coin\'s creator fee rate can still change',
  quote_not_sol: 'this coin does not trade against SOL',
  fee_split_set: 'the fee split is already set and cannot change',
  not_sharing_admin: 'another wallet controls this coin\'s fee split',
  fee_sharing_paused: 'pump.fun has paused this coin\'s fee sharing',
  not_creator: 'this wallet is not the coin\'s creator',
  pool_missing: 'the coin\'s pumpswap pool could not be read',
  pool_creator_mismatch: 'the coin\'s pumpswap pool pays its creator fee elsewhere',
};

export interface CoinFacts {
  curve: BondingCurve;
  wallet: string;
  listed: boolean;
  /** The coin's SharingConfig address; with a config, the curve's creator is that address. */
  configAddress: string;
  sharing: { admin: string; adminRevoked: boolean; active: boolean } | null;
  pool: Pool | null;
}

/** Mirrors the program's `check_fee_right`, so a coin shown as listable is one `list_fee` accepts. */
export function coinReason(f: CoinFacts): CoinReason {
  if (f.curve.isHolderReward) return 'holder_reward';
  if (f.curve.isCashbackCoin) return 'cashback_coin';
  if (f.curve.canEditCreatorFee) return 'creator_fee_editable';
  if (f.curve.quoteMint) return 'quote_not_sol';
  if (f.listed) return 'already_listed';
  let feeCreator = f.wallet;
  if (f.sharing) {
    if (f.sharing.adminRevoked) return 'fee_split_set';
    if (f.sharing.admin !== f.wallet) return 'not_sharing_admin';
    if (!f.sharing.active) return 'fee_sharing_paused';
    if (f.curve.creator !== f.configAddress) return 'not_creator';
    feeCreator = f.configAddress;
  } else if (f.curve.creator !== f.wallet) return 'not_creator';
  if (f.curve.complete) {
    if (!f.pool) return 'pool_missing';
    if (f.pool.isCashbackCoin) return 'cashback_coin';
    if (f.pool.canEditCreatorFee) return 'creator_fee_editable';
    if (f.pool.coinCreator !== feeCreator) return 'pool_creator_mismatch';
  }
  return 'listable';
}

export interface WalletCoin {
  mint: string;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  stage: 'curve' | 'grad';
  /** The whole creator fee, in bps of trade volume, at the coin's current stage. */
  rateBps: number | null;
  /** Creator fees of the last 30 days; null unless the indexer follows the coin (it does once it is listed). */
  earned30d: Money | null;
  listable: boolean;
  reason: CoinReason;
  reasonText: string;
}

const feeConfigs = new FeeConfigCache();

export async function walletCoins(
  rpc: Rpc,
  store: Store,
  wallet: string,
  solUsd: number | null = null,
  now = Math.floor(Date.now() / 1000),
): Promise<{ wallet: string; items: WalletCoin[]; truncated: boolean; unresolved: number }> {
  const disc = { memcmp: { offset: 0, bytes: b58encode(BONDING_CURVE_DISC) } };
  const [asCreator, asTaxExempt, asAdmin] = await Promise.all([
    rpc.getProgramAccounts(PUMP, [disc, { memcmp: { offset: BONDING_CURVE_CREATOR_OFFSET, bytes: wallet } }]),
    rpc.getProgramAccounts(PUMP, [disc, { memcmp: { offset: BONDING_CURVE_TAX_EXEMPT_OFFSET, bytes: wallet } }]),
    rpc.getProgramAccounts(PUMP_FEES, [
      { memcmp: { offset: 0, bytes: b58encode(SHARING_CONFIG_DISC) } },
      { memcmp: { offset: SHARING_CONFIG_ADMIN_OFFSET, bytes: wallet } },
    ]),
  ]);
  const byCurve = new Map<string, BondingCurve>();
  for (const hit of [...asCreator, ...asTaxExempt]) {
    const c = decodeBondingCurve(hit.account.data);
    if (c) byCurve.set(hit.pubkey, c);
  }
  const adminMints = asAdmin.flatMap((h) => {
    const sc = decodeSharingConfig(h.account.data);
    return sc && !sc.adminRevoked ? [sc.mint] : [];
  });
  const knownMints = new Map<string, string>();
  if (adminMints.length) {
    const curves = await rpc.getMultipleAccounts(adminMints.map(bondingCurveAddress));
    adminMints.forEach((m, i) => {
      const c = curves[i] && decodeBondingCurve(curves[i]!.data);
      if (c) {
        byCurve.set(bondingCurveAddress(m), c);
        knownMints.set(bondingCurveAddress(m), m);
      }
    });
  }
  const ordered = [...byCurve.entries()].sort((a, b) => (a[1].createdAtSlot === b[1].createdAtSlot ? 0 : a[1].createdAtSlot < b[1].createdAtSlot ? 1 : -1));
  const truncated = ordered.length > MAX_WALLET_COINS;
  const picked = ordered.slice(0, MAX_WALLET_COINS);

  let unresolved = 0;
  const resolved = await mapPool(picked, 4, async ([curveAddr, curve]) => {
    try {
      let mint = knownMints.get(curveAddr) ?? store.curveMint(curveAddr);
      if (!mint) {
        for (const program of [TOKEN_2022, TOKEN]) {
          const mints = (await rpc.getTokenAccountMints(curveAddr, program)).filter((m) => bondingCurveAddress(m) === curveAddr);
          if (mints[0]) {
            mint = mints[0];
            break;
          }
        }
      }
      if (mint) store.putCurveMint(curveAddr, mint);
      else unresolved++;
      return mint ? { mint, curve } : null;
    } catch {
      unresolved++;
      return null;
    }
  });
  const coins = resolved.filter((x): x is { mint: string; curve: BondingCurve } => x !== null);
  const keys = coins.flatMap((c) => [sharingConfigAddress(c.mint), c.mint, metadataAddress(c.mint), canonicalPoolAddress(c.mint)]);
  const accs = await rpc.getMultipleAccounts(keys);
  const at = (i: number): RpcAccount | null => accs[i] ?? null;
  const pools = coins.map((c, i) => (c.curve.complete ? decodePool(at(i * 4 + 3)?.data ?? Buffer.alloc(0)) : null));
  const reserveKeys = pools.flatMap((p) => (p ? [p.poolBaseTokenAccount, p.poolQuoteTokenAccount] : []));
  const reserves = reserveKeys.length ? await rpc.getMultipleAccounts(reserveKeys) : [];
  let configs: FeeConfigs | null = null;
  try {
    configs = await feeConfigs.get(rpc);
  } catch {
    configs = null;
  }

  let r = 0;
  const items = coins.map((c, i): WalletCoin => {
    const sharingAcc = at(i * 4);
    const mintAcc = at(i * 4 + 1);
    const info = mintAcc && parseMint(mintAcc.owner, mintAcc.data, at(i * 4 + 2)?.data);
    const sc = sharingAcc && decodeSharingConfig(sharingAcc.data);
    const pool = pools[i] ?? null;
    let rateBps: number | null = null;
    if (configs) {
      if (!c.curve.complete) rateBps = curveRate(curveFeeBps(configs.pump)).creatorFeeBps;
      else if (pool) {
        const base = reserves[r] ?? null;
        const quote = reserves[r + 1] ?? null;
        const supply = info ? info.supply : c.curve.tokenTotalSupply;
        if (base && quote) rateBps = gradRate(configs.amm, ammMarketCap(tokenAmount(base.data), tokenAmount(quote.data), pool.virtualQuoteReserves, supply)).creatorFeeBps;
      }
    }
    if (pool) r += 2;
    const reason = coinReason({
      curve: c.curve,
      wallet,
      listed: store.listing(c.mint) !== null,
      configAddress: sharingConfigAddress(c.mint),
      sharing: sc ? { admin: sc.admin, adminRevoked: sc.adminRevoked, active: sc.active } : null,
      pool,
    });
    const followed = syncInfo(store, c.mint, now).state !== 'pending';
    return {
      mint: c.mint,
      name: info?.name ?? null,
      symbol: info?.symbol ?? null,
      uri: info?.uri ?? null,
      stage: c.curve.complete ? 'grad' : 'curve',
      rateBps,
      earned30d: followed ? money(feeWindows(store, c.mint, now).d30, solUsd) : null,
      listable: reason === 'listable',
      reason,
      reasonText: COIN_REASON_TEXT[reason],
    };
  });
  items.sort((a, b) => Number(b.listable) - Number(a.listable));
  return { wallet, items, truncated, unresolved };
}

export interface WalletLock {
  contract: string;
  mint: string;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  decimals: number | null;
  remaining: string;
  deposited: string;
  withdrawn: string;
  start: number;
  end: number;
  cliff: number;
  streamName: string;
  sender: string;
  worthUsd: number | null;
  listable: boolean;
  reason: LockReason;
  reasonText: string;
}

export async function walletLocks(rpc: Rpc, store: Store, price: PriceFeed, wallet: string): Promise<{ wallet: string; items: WalletLock[]; truncated: boolean }> {
  const hits = await rpc.getProgramAccounts(STREAMFLOW, [{ dataSize: CONTRACT_SIZE }, { memcmp: { offset: RECIPIENT_OFFSET, bytes: wallet } }]);
  const locks = hits.flatMap((h) => {
    const l = decodeLock(h.account.data);
    return l ? [{ contract: h.pubkey, lock: l }] : [];
  });
  const live = locks.filter((l) => !l.lock.closed);
  live.sort((a, b) => b.lock.end - a.lock.end);
  const truncated = live.length > MAX_WALLET_LOCKS;
  const picked = live.slice(0, MAX_WALLET_LOCKS);
  const mints = [...new Set(picked.map((l) => l.lock.mint))];
  const accs = await rpc.getMultipleAccounts(mints.flatMap((m) => [m, metadataAddress(m)]));
  const info = new Map<string, { owner: string; parsed: ReturnType<typeof parseMint> }>();
  mints.forEach((m, i) => {
    const a = accs[i * 2] ?? null;
    if (a) info.set(m, { owner: a.owner, parsed: parseMint(a.owner, a.data, accs[i * 2 + 1]?.data) });
  });
  const prices = await price.tokenUsd(mints);
  const items = picked.map(({ contract, lock }): WalletLock => {
    const m = info.get(lock.mint);
    const reason = lockReason(lock, m?.owner ?? null, new Set(store.listing(contract) ? [contract] : []), contract);
    const remaining = lockRemaining(lock);
    const decimals = m?.parsed?.decimals ?? null;
    const px = prices.get(lock.mint);
    return {
      contract,
      mint: lock.mint,
      name: m?.parsed?.name ?? null,
      symbol: m?.parsed?.symbol ?? null,
      uri: m?.parsed?.uri ?? null,
      decimals,
      remaining: remaining.toString(),
      deposited: lock.deposited.toString(),
      withdrawn: lock.withdrawn.toString(),
      start: lock.start,
      end: lock.end,
      cliff: lock.cliff,
      streamName: lock.name,
      sender: lock.sender,
      worthUsd: px && decimals !== null ? Math.round((Number(remaining) / 10 ** decimals) * px * 100) / 100 : null,
      listable: reason === 'listable',
      reason,
      reasonText: LOCK_REASON_TEXT[reason],
    };
  });
  items.sort((a, b) => Number(b.listable) - Number(a.listable) || (b.worthUsd ?? 0) - (a.worthUsd ?? 0));
  return { wallet, items, truncated };
}
