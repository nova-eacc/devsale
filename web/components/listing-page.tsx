'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import { Addr } from './addr';
import { Amt } from './amount';
import { Avatar } from './avatar';
import { BidPanel } from './bid-panel';
import { DemoChip } from './listing-card';
import { FeeChart } from './fee-chart';
import { SendButton, SendStatus } from './send-button';
import { Steps } from './steps';
import { useWallet } from './wallet-provider';
import { useListing, usePrice, useWalletBids } from '@/lib/api/hooks';
import { invalidateSoon } from '@/lib/api/query';
import type { Bid, ListingDetail, WalletBid } from '@/lib/api/types';
import { buildAcceptFee, buildAcceptLock } from '@/lib/chain/actions';
import { listingPda } from '@/lib/chain/idl';
import { delist, withdrawBid } from '@/lib/chain/instructions';
import { getRpc } from '@/lib/chain/rpc';
import { dateLabel, shortAddr, sol, tokens, timeAgo } from '@/lib/format';
import { useSend } from '@/lib/send/use-send';
import { useNow } from '@/lib/use-now';
import { split } from '@/lib/units';

/** `initial` is the server's read of the listing (undefined when the API did not answer), so the first HTML is the real page. */
export function ListingPage({ asset, initial }: { asset: string; initial?: ListingDetail | null }) {
  const { data, loading } = useListing(asset, initial);
  const price = usePrice().data?.usd;
  if (loading) return <ListingSkeleton />;
  if (!data) {
    return (
      <div className="wrap">
        <div className="crumb">
          <Link href="/">market</Link> / <span style={{ color: 'var(--t)' }} className="addr">{shortAddr(asset)}</span>
        </div>
        <div className="empty" style={{ marginTop: 24 }}>
          <b>this listing is closed.</b>it was sold or delisted by the seller. open bids can still be withdrawn straight from your wallet.
          <HeldBid asset={asset} />
          <div style={{ marginTop: 16 }}>
            <Link className="btn g" href="/">
              back to the market
            </Link>
          </div>
        </div>
      </div>
    );
  }
  return <ListingView d={data} price={price} />;
}

/** A bid that outlived its listing: the bidder withdraws it here, whatever happened to the listing. */
function HeldBid({ asset }: { asset: string }) {
  const { session } = useWallet();
  const bids = useWalletBids(session?.address ?? null).data;
  const [done, setDone] = useState(false);
  const listing = listingPda(new PublicKey(asset)).toBase58();
  const held: WalletBid | null = bids?.find((b) => b.listing === listing) ?? null;
  const send = useSend({
    wallet: session,
    key: `held:${asset}:${held ? 1 : 0}`,
    build: session && held ? () => withdrawBid({ bidder: session.publicKey, asset: new PublicKey(asset) }).instructions : null,
    onDone: () => {
      setDone(true);
      invalidateSoon('bids:', 'stats');
    },
  });
  if (done)
    return (
      <p className="okmsg" style={{ margin: '14px 0 0' }} data-testid="send-done">
        bid withdrawn. your sol is back in your wallet.
      </p>
    );
  if (!held) return null;
  return (
    <div className="mybid" style={{ marginTop: 16, maxWidth: 420, marginInline: 'auto', textAlign: 'left' }} data-testid="my-bid">
      <div>
        <span className="lbl">your bid</span>
        <Amt m={held.amount} />
      </div>
      <div style={{ display: 'grid', gap: 4, justifyItems: 'end' }}>
        <SendButton send={send} label="withdraw" variant="ghost" testId="withdraw-bid" />
        <SendStatus send={send} />
      </div>
    </div>
  );
}

function ListingView({ d, price }: { d: ListingDetail; price: number | undefined }) {
  const { session } = useWallet();
  const l = d.listing;
  const isLock = l.kind === 'lock';
  const demo = l.demo === true;
  const isSeller = !demo && session?.address === l.seller;
  const label = isLock ? `${l.symbol} lock` : l.symbol;
  const sub = isLock ? (
    <>
      streamflow lock · <Addr address={l.asset} fit explorer={!demo} />
    </>
  ) : (
    <>
      {l.name} · <Addr address={l.asset} type="token" fit explorer={!demo} /> · {l.stage === 'grad' ? 'graduated' : 'bonding curve'}
    </>
  );
  return (
    <div className="wrap">
      <div className="crumb">
        <Link href="/">market</Link> / <span style={{ color: 'var(--t)' }}>{label}</span>
      </div>
      {demo ? (
        <div className="demonote" data-testid="demo-note">
          <b>demo listing</b>
          <span>
            a sample that shows how a listing works. try the bid panel: nothing is signed or sent. demos leave the market once real
            listings arrive.
          </span>
        </div>
      ) : null}
      <div className="dhead">
        <Avatar symbol={l.symbol} size={56} />
        <div>
          <h2>${label}</h2>
          <small>{sub}</small>
        </div>
        {isSeller ? (
          <Delist d={d} />
        ) : (
          <span className={isLock ? 'chip lk' : 'chip'}>
            {isLock ? 'streamflow lock' : `${+(l.shareBps / 100).toFixed(2)}% creator fees`}
          </span>
        )}
        {demo ? <DemoChip /> : null}
        {isSeller ? null : (
          // On a phone the bid panel sits below the stats and bids; this takes the bidder straight to it.
          <a
            className="btn g jump-bid"
            href="#bid-panel"
            data-testid="jump-bid"
            onClick={(e) => {
              e.preventDefault();
              document.getElementById('bid-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            bid ↓
          </a>
        )}
      </div>
      <div className="dgrid">
        <div className="col">
          {isLock && d.lock ? <LockPanel d={d} /> : <FeePanel d={d} />}
          <BidsTable d={d} isSeller={isSeller} demo={demo} />
        </div>
        <div className="col">
          {isSeller ? null : <BidPanel d={d} price={price} />}
          <div className="panel">
            <h3>how it works</h3>
            <Steps items={isLock ? LOCK_STEPS : FEE_STEPS} />
          </div>
        </div>
      </div>
    </div>
  );
}

const FEE_STEPS = [
  'Place a bid. Your SOL stays escrowed in the devsale program until the dev accepts it or you withdraw.',
  'The dev picks one bid. A single transaction pays the dev and writes the fee split straight to your wallet.',
  "From then on, pump.fun sends your share directly to your wallet. devsale never custodies fees, and the split can't be changed again.",
];
const LOCK_STEPS = [
  'Place a bid. Your SOL stays escrowed in the devsale program until the seller accepts it or you withdraw.',
  "The seller picks one bid. A single transaction pays the seller and transfers the lock's recipient to your wallet.",
  'As tokens unlock, withdraw them on Streamflow. devsale never custodies tokens.',
];

function FeePanel({ d }: { d: ListingDetail }) {
  const pct = d.listing.shareBps / 100;
  const k = d.kpis;
  return (
    <div className="panel">
      <h3>
        fees this share earned{' '}
        <span>
          {+pct.toFixed(2)}% of the creator fees · sol per day · last 30 days
        </span>
      </h3>
      <div className="kpis">
        <div>
          <span className="lbl">last 24 hours</span>
          <Amt m={k?.d1} />
        </div>
        <div>
          <span className="lbl">last 30 days</span>
          <Amt m={k?.d30} />
        </div>
        <div>
          <span className="lbl">all time</span>
          <Amt m={k?.all} />
        </div>
      </div>
      {d.history ? <FeeChart history={d.history} /> : null}
    </div>
  );
}

function LockPanel({ d }: { d: ListingDetail }) {
  const k = d.lock!;
  const now = useNow(60_000);
  const days = Math.max(0, Math.round((k.unlockAt - now / 1000) / 86400));
  return (
    <div className="panel">
      <h3>the lock</h3>
      <div className="kpis">
        <div>
          <span className="lbl">tokens locked</span>
          <b>{tokens(k.tokens)}</b>
        </div>
        <div>
          <span className="lbl">worth now</span>
          <Amt m={k.worth} />
        </div>
        <div>
          <span className="lbl">unlocks in</span>
          <b>{days} days</b>
        </div>
      </div>
      <div className="flowline">
        <div>
          <span>unlocks</span>
          <span>{k.schedule === 'cliff' ? `all at once on ${dateLabel(k.unlockAt)}` : `gradually until ${dateLabel(k.unlockAt)}`}</span>
        </div>
        <div>
          <span>released so far</span>
          <span>{k.releasedSoFar ? tokens(k.releasedSoFar) : '0'}</span>
        </div>
        <div>
          <span>sender can cancel</span>
          <b>{k.cancelableBySender ? 'yes' : 'no'}</b>
        </div>
        <div>
          <span>recipient can transfer</span>
          <b>{k.transferableByRecipient ? 'yes' : 'no'}</b>
        </div>
      </div>
    </div>
  );
}

function BidsTable({ d, isSeller, demo = false }: { d: ListingDetail; isSeller: boolean; demo?: boolean }) {
  const { session } = useWallet();
  const [pick, setPick] = useState<string | null>(null);
  return (
    <div className="panel">
      <h3>
        bids <span>{demo ? 'sample bids' : 'open until the bidder withdraws'}</span>
      </h3>
      <div className={`tblw bidsw${isSeller ? ' seller' : ''}`} style={{ border: 0 }}>
        <table className="tbl" data-testid="bids">
          <thead>
            <tr>
              <th>bidder</th>
              <th>bid</th>
              <th>placed</th>
              {isSeller ? <th></th> : null}
            </tr>
          </thead>
          <tbody>
            {d.bids.length ? (
              d.bids.map((b) => {
                const me = !demo && session?.address === b.bidder;
                return (
                  <tr key={b.bidder} className={me ? 'me' : undefined} data-testid={me ? 'bid-row-me' : 'bid-row'}>
                    <td>{me ? <span className="you-tag">you</span> : <Addr address={b.bidder} fit explorer={!demo} />}</td>
                    <td>
                      <Amt m={b.amount} />
                    </td>
                    <td className="mut">{timeAgo(b.updatedAt)}</td>
                    {isSeller ? (
                      <td>
                        {pick === b.bidder ? (
                          <Accept d={d} bid={b} onDone={() => setPick(null)} />
                        ) : (
                          <button type="button" className="btn" data-testid="accept" onClick={() => setPick(b.bidder)}>
                            accept
                          </button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })
            ) : (
              <tr>
                <td className="mut" colSpan={isSeller ? 4 : 3} style={{ textAlign: 'left' }}>
                  no bids yet — place the first bid.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Accept({ d, bid, onDone }: { d: ListingDetail; bid: Bid; onDone: () => void }) {
  const { session } = useWallet();
  const l = d.listing;
  const lamports = BigInt(bid.amount.lamports);
  const { seller: toSeller, fee } = split(lamports);
  const send = useSend({
    wallet: session,
    key: `accept:${l.asset}:${bid.bidder}:${bid.amount.lamports}`,
    build: session
      ? async () => {
          const bidder = new PublicKey(bid.bidder);
          const args = { seller: session.publicKey, bidder, minAmount: lamports };
          if (l.kind === 'lock' && d.lock) return buildAcceptLock({ ...args, contract: new PublicKey(l.asset), mint: new PublicKey(d.lock.mint) }).instructions;
          return (await buildAcceptFee(await getRpc(), { ...args, mint: new PublicKey(l.asset) })).instructions;
        }
      : null,
    onDone: () => {
      invalidateSoon('listing', 'stats', 'sold');
      onDone();
    },
  });
  return (
    <div style={{ display: 'grid', gap: 4, justifyItems: 'end' }}>
      <SendButton send={send} label="sign & accept" testId="confirm-accept" />
      <small data-testid="accept-split">
        you receive {sol(toSeller)} · fee {sol(fee)}
      </small>
      <SendStatus send={send} />
    </div>
  );
}

function Delist({ d }: { d: ListingDetail }) {
  const { session } = useWallet();
  const l = d.listing;
  const send = useSend({
    wallet: session,
    key: `delist:${l.asset}`,
    build: session ? () => delist({ seller: session.publicKey, asset: new PublicKey(l.asset) }).instructions : null,
    onDone: () => {
      invalidateSoon('listing', 'stats', 'sold');
    },
  });
  return (
    <div style={{ marginLeft: 'auto', display: 'grid', gap: 4, justifyItems: 'end' }}>
      <SendButton send={send} label="delist" variant="ghost" testId="delist" />
      <SendStatus send={send} />
    </div>
  );
}

function ListingSkeleton() {
  return (
    <div className="wrap" aria-busy="true">
      <div className="crumb">market</div>
      <div className="dhead">
        <div className="av skel" style={{ width: 56, height: 56 }} />
        <div className="skel" style={{ width: 220, height: 44 }} />
      </div>
      <div className="dgrid">
        <div className="col">
          <div className="panel skel" style={{ height: 360 }} />
          <div className="panel skel" style={{ height: 240 }} />
        </div>
        <div className="col">
          <div className="panel skel" style={{ height: 520 }} />
        </div>
      </div>
    </div>
  );
}

