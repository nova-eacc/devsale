import type { PublicKey, VersionedTransaction } from '@solana/web3.js';

/** What the app needs from a connected wallet, whatever connects it (Reown AppKit or the e2e wallet). */
export interface WalletSession {
  address: string;
  publicKey: PublicKey;
  /** Preferred: the wallet signs and sends. Absent on wallets that only sign. */
  signAndSend?: (tx: VersionedTransaction) => Promise<string>;
  signTransaction?: (tx: VersionedTransaction) => Promise<VersionedTransaction>;
}
