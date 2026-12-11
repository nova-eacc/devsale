import { PublicKey } from '@solana/web3.js';
import type { ChainRpc } from './rpc';
import { acceptFeeBid, acceptLockBid, type Built } from './instructions';
import { sharingConfig } from './programs';

/** Shareholders of a pump_fees SharingConfig account, in config order. Layout: 8 disc, bump, version, status, mint, admin, admin_revoked, then a vec of (address, bps u16). */
export function parseShareholders(data: Uint8Array): { address: PublicKey; bps: number }[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8 + 1 + 1 + 1 + 32 + 32 + 1;
  const n = view.getUint32(o, true);
  o += 4;
  const out: { address: PublicKey; bps: number }[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ address: new PublicKey(data.slice(o, o + 32)), bps: view.getUint16(o + 32, true) });
    o += 34;
  }
  return out;
}

/** Reads the coin's fee config before the tap; with no config yet the creator (the seller) is the only holder. */
export async function buildAcceptFee(rpc: ChainRpc, p: { seller: PublicKey; bidder: PublicKey; mint: PublicKey; minAmount: bigint }): Promise<Built> {
  const data = await rpc.getAccountData(sharingConfig(p.mint));
  const shareholders = data ? parseShareholders(data).map((h) => h.address) : [p.seller];
  return acceptFeeBid({ ...p, shareholders });
}

export function buildAcceptLock(p: { seller: PublicKey; bidder: PublicKey; contract: PublicKey; mint: PublicKey; minAmount: bigint }): Built {
  return acceptLockBid(p);
}
