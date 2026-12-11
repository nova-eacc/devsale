import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { decodeIx } from '../chain/instructions';
import { PROGRAM_ID, bidPda, listingPda } from '../chain/idl';
import type { ChainRpc, SigStatus, Simulation } from '../chain/rpc';
import { getStore } from './store';

const dataBytes = (tx: VersionedTransaction) => tx.message.compiledInstructions;

function keysOf(tx: VersionedTransaction): PublicKey[] {
  return tx.message.staticAccountKeys;
}

type Parsed = { name: string; args: Record<string, unknown>; accounts: string[] };

function parse(tx: VersionedTransaction): Parsed | null {
  const keys = keysOf(tx);
  for (const ix of dataBytes(tx)) {
    if (!keys[ix.programIdIndex].equals(PROGRAM_ID)) continue;
    const d = decodeIx(ix.data);
    if (d) return { name: d.name, args: d.data, accounts: ix.accountKeyIndexes.map((i) => keys[i].toBase58()) };
  }
  return null;
}

/** Applies a devsale instruction to the in-memory store. The asset is found by matching the listing PDA among the accounts. */
function apply(p: Parsed, signer: string) {
  const store = getStore();
  const accountSet = new Set(p.accounts);
  const assetFromListing = (): string => {
    const hit = store.assets().find((a) => accountSet.has(listingPda(new PublicKey(a)).toBase58()));
    if (hit) return hit;
    throw new Error('listing not found');
  };
  const lamports = (k: string) => BigInt(String(p.args[k]));
  switch (p.name) {
    case 'place_bid':
      return store.placeBid(assetFromListing(), signer, lamports('amount'));
    case 'update_bid':
      return store.updateBid(assetFromListing(), signer, lamports('new_amount'));
    case 'withdraw_bid': {
      const asset = store.assets().find((a) => accountSet.has(bidPda(listingPda(new PublicKey(a)), new PublicKey(signer)).toBase58()));
      return store.withdrawBid(asset ?? '', signer);
    }
    case 'delist':
      return store.delist(assetFromListing());
    case 'list_fee': {
      const mint = store.walletCoins(signer).find((c) => accountSet.has(c.mint));
      if (!mint) throw new Error('coin not found');
      return store.listFee(signer, mint.mint, Number(p.args.share_bps));
    }
    case 'list_lock': {
      const lock = store.walletLocks(signer).find((c) => accountSet.has(c.contract));
      if (!lock) throw new Error('lock not found');
      return store.listLock(signer, lock.contract);
    }
    case 'accept_fee_bid':
    case 'accept_lock_bid': {
      const asset = assetFromListing();
      const bid = store.detail(asset)?.bids.find((b) => accountSet.has(b.bidder));
      if (!bid) throw new Error('bid not found');
      return store.accept(asset, bid.bidder);
    }
  }
}

export class MockRpc implements ChainRpc {
  private height = 1_000;
  private sent = new Map<string, string | null>();

  async getLatestBlockhash() {
    this.height += 1;
    return { blockhash: bs58.encode(crypto.getRandomValues(new Uint8Array(32))), lastValidBlockHeight: this.height + 150 };
  }
  async getBlockHeight() {
    return this.height;
  }
  async simulate(tx: VersionedTransaction): Promise<Simulation> {
    const payer = keysOf(tx)[0].toBase58();
    const p = parse(tx);
    if (p && (p.name === 'place_bid' || p.name === 'update_bid')) {
      const need = BigInt(String(p.args.amount ?? p.args.new_amount)) + 2_000_000n;
      if (getStore().balance(payer) < need) return { err: { InstructionError: [0, { Custom: 1 }] }, logs: ['Transfer: insufficient lamports'] };
    }
    return { err: null, logs: [], unitsConsumed: 60_000 };
  }
  async sendRaw(raw: Uint8Array) {
    const tx = VersionedTransaction.deserialize(raw);
    const sig = bs58.encode(tx.signatures[0]);
    const p = parse(tx);
    let error: string | null = null;
    try {
      if (p) apply(p, keysOf(tx)[0].toBase58());
    } catch (e) {
      error = (e as Error).message;
    }
    this.sent.set(sig, error);
    return sig;
  }
  async getSignatureStatus(signature: string): Promise<SigStatus> {
    if (!this.sent.has(signature)) return null;
    const err = this.sent.get(signature);
    return { confirmed: true, err: err ? { InstructionError: [0, err] } : null };
  }
  async getBalance(pubkey: PublicKey) {
    return getStore().balance(pubkey.toBase58());
  }
  async getAccountData(): Promise<Uint8Array | null> {
    return null;
  }
}
