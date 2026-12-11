import { PublicKey, type VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { env } from '../env';
import type { WalletSession } from './types';

type AppKitLike = {
  open: () => Promise<unknown>;
  disconnect: () => Promise<void>;
  subscribeAccount: (cb: (a: { address?: string; isConnected: boolean }) => void) => () => void;
  getWalletProvider: () => unknown;
};

type SolProvider = {
  signAndSendTransaction?: (tx: VersionedTransaction, options?: object) => Promise<string>;
  signTransaction?: <T>(tx: T) => Promise<T>;
};

let instance: Promise<AppKitLike> | null = null;

/** Creates the Reown AppKit modal (Solana adapter), themed to the site. Client only. */
export function getAppKit(): Promise<AppKitLike> {
  if (instance) return instance;
  instance = (async () => {
    const [{ createAppKit }, { SolanaAdapter }, networks] = await Promise.all([
      import('@reown/appkit/react'),
      import('@reown/appkit-adapter-solana/react'),
      import('@reown/appkit/networks'),
    ]);
    const kit = createAppKit({
      adapters: [new SolanaAdapter()],
      networks: [networks.solana] as never,
      defaultNetwork: networks.solana as never,
      projectId: env.reownProjectId!,
      metadata: {
        name: 'devsale',
        description: 'buy and sell pump.fun creator fees and token locks',
        url: typeof location !== 'undefined' ? location.origin : 'https://devsale.fun',
        icons: [typeof location !== 'undefined' ? `${location.origin}/icon.png` : 'https://devsale.fun/icon.png'],
      },
      themeMode: 'dark',
      themeVariables: {
        '--w3m-accent': '#22e08a',
        '--w3m-color-mix': '#07090f',
        '--w3m-color-mix-strength': 18,
        '--w3m-font-family': '"IBM Plex Mono", ui-monospace, monospace',
        '--w3m-border-radius-master': '1px',
        '--w3m-z-index': 100,
      },
      features: { analytics: false, email: false, socials: false, swaps: false, onramp: false },
    });
    return kit as unknown as AppKitLike;
  })();
  return instance;
}

export function sessionFromAppKit(kit: AppKitLike, address: string): WalletSession {
  const provider = () => kit.getWalletProvider() as SolProvider | undefined;
  return {
    address,
    publicKey: new PublicKey(address),
    signAndSend: (tx) => {
      const p = provider();
      if (!p?.signAndSendTransaction) return Promise.reject(new Error('signAndSendTransaction is not supported'));
      return p.signAndSendTransaction(tx).then((r) => (typeof r === 'string' ? r : bs58.encode(r as never)));
    },
    signTransaction: (tx) => {
      const p = provider();
      if (!p?.signTransaction) return Promise.reject(new Error('signTransaction is not supported'));
      return p.signTransaction(tx);
    },
  };
}
