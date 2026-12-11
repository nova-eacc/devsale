import type { VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import type { ChainRpc } from '../chain/rpc';
import type { WalletSession } from '../wallet/types';
import { SendError, classifyError } from './errors';

/**
 * Calls the wallet. This function is invoked directly from the click handler and its first
 * statement is the wallet call: no await, no fetch, no state read that waits. Losing the user
 * gesture between the tap and the wallet request is what made some wallets (iOS) fail to send.
 * Returns the signature once the transaction was handed to the network.
 */
export function tapToSend(wallet: WalletSession, rpc: ChainRpc, tx: VersionedTransaction): Promise<string> {
  const signThenSend = (sign: NonNullable<WalletSession['signTransaction']>) =>
    sign(tx).then(
      (signed) => rpc.sendRaw(signed.serialize()).catch((e) => Promise.reject(classifyError(e))),
      (e) => Promise.reject(classifyError(e)),
    );
  if (wallet.signAndSend) {
    return wallet.signAndSend(tx).catch((e) => {
      const err = classifyError(e);
      const unsupported = err.kind !== 'rejected' && /not supported|unsupported|not implemented/i.test(String(e?.message ?? e));
      if (unsupported && wallet.signTransaction) return signThenSend(wallet.signTransaction);
      throw err;
    });
  }
  if (wallet.signTransaction) return signThenSend(wallet.signTransaction);
  return Promise.reject(new SendError('wallet', 'this wallet cannot sign transactions. try another wallet.'));
}

export const signatureOf = (tx: VersionedTransaction): string => bs58.encode(tx.signatures[0]);
