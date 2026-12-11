import './polyfill';
import { Connection, PublicKey, type VersionedTransaction } from '@solana/web3.js';
import { env, PUBLIC_RPC } from '../env';

export type Simulation = { err: unknown; logs: string[]; unitsConsumed?: number };
export type SigStatus = { confirmed: boolean; err: unknown } | null;

/** The only surface the app uses from a chain node, so a mock can stand in for it. */
export interface ChainRpc {
  getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  getBlockHeight(): Promise<number>;
  simulate(tx: VersionedTransaction): Promise<Simulation>;
  sendRaw(raw: Uint8Array): Promise<string>;
  getSignatureStatus(signature: string): Promise<SigStatus>;
  getBalance(pubkey: PublicKey): Promise<bigint>;
  getAccountData(pubkey: PublicKey): Promise<Uint8Array | null>;
}

export class RealRpc implements ChainRpc {
  private readonly c: Connection;
  constructor(url: string) {
    this.c = new Connection(url, 'confirmed');
  }
  getLatestBlockhash() {
    return this.c.getLatestBlockhash('confirmed');
  }
  getBlockHeight() {
    return this.c.getBlockHeight('confirmed');
  }
  async simulate(tx: VersionedTransaction): Promise<Simulation> {
    const r = await this.c.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    return { err: r.value.err, logs: r.value.logs ?? [], unitsConsumed: r.value.unitsConsumed };
  }
  sendRaw(raw: Uint8Array) {
    return this.c.sendRawTransaction(raw, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 });
  }
  async getSignatureStatus(signature: string): Promise<SigStatus> {
    const r = await this.c.getSignatureStatuses([signature], { searchTransactionHistory: false });
    const v = r.value[0];
    if (!v) return null;
    return { confirmed: v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized', err: v.err };
  }
  async getBalance(pubkey: PublicKey) {
    return BigInt(await this.c.getBalance(pubkey, 'confirmed'));
  }
  async getAccountData(pubkey: PublicKey) {
    const info = await this.c.getAccountInfo(pubkey, 'confirmed');
    return info ? new Uint8Array(info.data) : null;
  }
}

let cached: ChainRpc | null = null;

export async function getRpc(): Promise<ChainRpc> {
  if (cached) return cached;
  if (env.mock && !env.rpcUrl) {
    const { MockRpc } = await import('../mock/rpc');
    cached = new MockRpc();
  } else {
    cached = new RealRpc(env.rpcUrl ?? PUBLIC_RPC);
  }
  return cached;
}

export function setRpcForTests(rpc: ChainRpc | null) {
  cached = rpc;
}
