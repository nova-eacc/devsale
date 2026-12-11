import type { BidRow, ListingRow, Store } from './db.js';
import { decodeBid, decodeListing, devsale, soldEvents } from './devsale.js';
import { idlDiscriminator } from './idl.js';
import { feeWindows } from './feeview.js';
import { shareOf } from './fees.js';
import { mapPool } from './feesync.js';
import type { CoinState, LockState } from './coinstate.js';
import type { Rpc, SigInfo } from './rpc.js';

export async function syncProgramState(rpc: Rpc, store: Store, program: string): Promise<{ listings: number; bids: number }> {
  const accounts = await rpc.getProgramAccounts(program, []);
  const listingDisc = idlDiscriminator(devsale, 'accounts', 'Listing');
  const bidDisc = idlDiscriminator(devsale, 'accounts', 'Bid');
  const listings: ListingRow[] = [];
  const bids: BidRow[] = [];
  for (const { pubkey, account } of accounts) {
    const head = account.data.subarray(0, 8);
    if (head.equals(listingDisc)) {
      const l = decodeListing(pubkey, account.data);
      if (l) listings.push(l);
    } else if (head.equals(bidDisc)) {
      const b = decodeBid(pubkey, account.data);
      if (b) bids.push(b);
    }
  }
  store.replaceProgramState(listings, bids);
  return { listings: listings.length, bids: bids.length };
}

const CHUNK = 100;
const CURSOR = 'program:last_sig';

export async function scanProgramEvents(rpc: Rpc, store: Store, program: string, concurrency = 8, now = () => Math.floor(Date.now() / 1000)): Promise<number> {
  const last = store.getKv(CURSOR);
  const all: SigInfo[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await rpc.getSignatures(program, { until: last ?? undefined, before, limit: 1000, commitment: 'confirmed' });
    all.push(...page);
    if (page.length < 1000) break;
    before = page[page.length - 1]!.signature;
  }
  let found = 0;
  for (let end = all.length; end > 0; end -= CHUNK) {
    const part = all.slice(Math.max(0, end - CHUNK), end);
    const live = part.filter((s) => !s.err);
    const txs = await mapPool(live, concurrency, (s) => rpc.getTransaction(s.signature, 'confirmed'));
    store.tx(() => {
      txs.forEach((tx, i) => {
        if (!tx) return;
        for (const ev of soldEvents(tx, program)) {
          const meta = store.asset<CoinState | LockState>(ev.asset)?.value;
          const nowTs = tx.blockTime ?? now();
          let earned: bigint | null = null;
          if (ev.kind === 'fee') earned = shareOf(feeWindows(store, ev.asset, nowTs).d30, ev.shareBps);
          store.insertSold({
            ...ev,
            signature: live[i]!.signature,
            ts: nowTs,
            earned30d: earned,
            name: meta?.name ?? null,
            symbol: meta?.symbol ?? null,
          });
          found++;
        }
      });
      store.setKv(CURSOR, part[0]!.signature);
    });
  }
  return found;
}

