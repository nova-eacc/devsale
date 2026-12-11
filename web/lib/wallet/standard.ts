import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/core';
import type { WalletSession } from './types';

type Feature<T> = { [k: string]: unknown } & T;
const feature = <T,>(w: Wallet, name: string): Feature<T> | undefined => (w.features as Record<string, unknown>)[name] as Feature<T> | undefined;

export function findWallet(name: string): Wallet | undefined {
  return getWallets().get().find((w) => w.name === name);
}

/** Builds a session from any Wallet Standard wallet. Missing send support leaves signAndSend undefined, so the app signs and sends through its own RPC. */
export async function sessionFromStandard(wallet: Wallet, chain = 'solana:mainnet'): Promise<WalletSession> {
  const connect = feature<{ connect: () => Promise<{ accounts: readonly WalletAccount[] }> }>(wallet, 'standard:connect');
  if (!connect) throw new Error('wallet cannot connect');
  const { accounts } = await connect.connect();
  const account = accounts[0] ?? wallet.accounts[0];
  if (!account) throw new Error('wallet returned no account');
  const sendF = feature<{ signAndSendTransaction: (i: { account: WalletAccount; chain: string; transaction: Uint8Array }) => Promise<{ signature: Uint8Array }[]> }>(wallet, 'solana:signAndSendTransaction');
  const signF = feature<{ signTransaction: (i: { account: WalletAccount; chain: string; transaction: Uint8Array }) => Promise<{ signedTransaction: Uint8Array }[]> }>(wallet, 'solana:signTransaction');
  return {
    address: account.address,
    publicKey: new PublicKey(account.address),
    signAndSend: sendF
      ? async (tx) => {
          const [r] = await sendF.signAndSendTransaction({ account, chain, transaction: tx.serialize() });
          return bs58.encode(r.signature);
        }
      : undefined,
    signTransaction: signF
      ? async (tx) => {
          const [r] = await signF.signTransaction({ account, chain, transaction: tx.serialize() });
          return VersionedTransaction.deserialize(r.signedTransaction);
        }
      : undefined,
  };
}
