import { Keypair, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/core';
import { getRpc } from '../chain/rpc';

/**
 * A Wallet Standard wallet for tests. It signs with a keypair generated in memory (or from a
 * seed a test passes through localStorage) and is registered only when the app runs on
 * localhost with NEXT_PUBLIC_E2E=1. It never holds a real key.
 */
export const E2E_WALLET_NAME = 'devsale test wallet';
const CHAIN = 'solana:mainnet';

const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiPjxyZWN0IHdpZHRoPSIxIiBoZWlnaHQ9IjEiIGZpbGw9IiMyMmUwOGEiLz48L3N2Zz4=' as const;

export function isLocalhost(): boolean {
  if (typeof location === 'undefined') return false;
  return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
}

function keypair() {
  const seedB64 = typeof localStorage !== 'undefined' ? localStorage.getItem('devsale:e2e-seed') : null;
  if (seedB64) {
    const seed = Uint8Array.from(atob(seedB64), (c) => c.charCodeAt(0));
    if (seed.length === 32) return nacl.sign.keyPair.fromSeed(seed);
  }
  return nacl.sign.keyPair();
}

export function registerE2eWallet(): Wallet {
  const kp = keypair();
  const address = bs58.encode(kp.publicKey);
  const signer = Keypair.fromSecretKey(kp.secretKey);
  const account: WalletAccount = {
    address,
    publicKey: kp.publicKey,
    chains: [CHAIN],
    features: ['solana:signTransaction', 'solana:signAndSendTransaction'],
  };
  const noSend = typeof localStorage !== 'undefined' && localStorage.getItem('devsale:e2e-nosend') === '1';
  const sign = (raw: Uint8Array) => {
    const tx = VersionedTransaction.deserialize(raw);
    tx.sign([signer]);
    return tx;
  };
  const features: Record<string, unknown> = {
    'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account] }) },
    'standard:disconnect': { version: '1.0.0', disconnect: async () => {} },
    'standard:events': { version: '1.0.0', on: () => () => {} },
    'solana:signTransaction': {
      version: '1.0.0',
      supportedTransactionVersions: ['legacy', 0],
      signTransaction: async (...inputs: { transaction: Uint8Array }[]) => inputs.map((i) => ({ signedTransaction: sign(i.transaction).serialize() })),
    },
  };
  if (!noSend) {
    features['solana:signAndSendTransaction'] = {
      version: '1.0.0',
      supportedTransactionVersions: ['legacy', 0],
      signAndSendTransaction: async (...inputs: { transaction: Uint8Array }[]) => {
        const rpc = await getRpc();
        const out = [];
        for (const i of inputs) {
          const signed = sign(i.transaction);
          const sig = await rpc.sendRaw(signed.serialize());
          out.push({ signature: bs58.decode(sig) });
        }
        return out;
      },
    };
  }
  const wallet = { version: '1.0.0', name: E2E_WALLET_NAME, icon: ICON, chains: [CHAIN], accounts: [account], features } as unknown as Wallet;
  getWallets().register(wallet);
  return wallet;
}
