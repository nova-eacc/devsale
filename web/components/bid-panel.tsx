'use client';

import { useMemo, useState } from 'react';
import { PublicKey } from '@solana/web3.js';
import { SendButton, SendStatus } from './send-button';
import { Button } from './ui/button';
import { useWallet } from './wallet-provider';
import { useWalletBids } from '@/lib/api/hooks';
import { invalidateSoon } from '@/lib/api/query';
import type { ListingDetail, WalletBid } from '@/lib/api/types';
import { listingPda } from '@/lib/chain/idl';
import { parseSol } from '@/lib/amount';
import { placeBid, updateBid, withdrawBid } from '@/lib/chain/instructions';
import { Amt, usdFor } from './amount';
import { approxUsd, dateLabel, pctFromBps, sol, timeAgo, tokens } from '@/lib/format';
import { ordinal } from '@/lib/ordinal';
import { useSend } from '@/lib/send/use-send';
import { MIN_BID_LAMPORTS, split } from '@/lib/units';

export function GetBox({ d }: { d: ListingDetail }) {
  const l = d.listing;
  if (l.kind === 'lock' && d.lock) {
    return (
      <div className="share">
        <div>
          <span className="lbl">you get</span>
          <b>{tokens(d.lock.tokens)}</b>
        </div>
        <p>
          ${d.lock.symbol.toLowerCase()}, unlocking on {dateLabel(d.lock.unlockAt)}. The wallet you bid with becomes the lock&apos;s recipient. The sender can&apos;t cancel this lock.
        </p>
      </div>
    );
  }
  const pct = l.shareBps / 100;
  return (
    <div className="share">
      <div>
        <span className="lbl">you get</span>
        <b>{pctFromBps(l.ratePerTradeBps ?? 0)}</b>
      </div>
      <p>
        of every buy and sell of ${l.symbol.toLowerCase()}.{' '}
        {pct >= 100 ? "That is all of the coin's creator fee." : `That is ${+pct.toFixed(2)}% of the coin's creator fee; the dev keeps ${+(100 - pct).toFixed(2)}%.`} pump.fun pays your part straight to the wallet you bid with. The split can be set only once, so it stays with that wallet for good.
      </p>
    </div>
  );
}

export function BidPanel({ d, price }: { d: ListingDetail; price: number | undefined }) {
  const wallet = useWallet();
  const l = d.listing;
  // A demo listing shows the whole panel so visitors can try it, but nothing is ever signed or sent.
  const demo = l.demo === true;
  const session = demo ? null : wallet.session;
  const { connect, connecting } = wallet;
  const isLock = l.kind === 'lock';
  const seller = isLock ? 'seller' : 'dev';
  const [text, setText] = useState('');
  const asset = useMemo(() => new PublicKey(l.asset), [l.asset]);
  const sorted = d.bids;
  const myIndex = session ? sorted.findIndex((b) => b.bidder === session.address) : -1;
  const open = myIndex >= 0 ? sorted[myIndex] : null;
  const walletBids = useWalletBids(session?.address ?? null).data;
  const listingKey = useMemo(() => listingPda(asset).toBase58(), [asset]);
  const held: WalletBid | null = open ? null : (walletBids?.find((b) => b.listing === listingKey && b.status !== 'open') ?? null);
  const mine = open ?? held;
  const canUpdate = !!open || held?.status === 'lock_dropped';
  const lock = isLock && d.lock ? { minRemaining: BigInt(d.lock.remaining) } : undefined;

  const parsed = parseSol(text);
  const lamports = parsed?.ok ? parsed.lamports : 0n;
  const tooLow = parsed?.ok === true && lamports > 0n && lamports < MIN_BID_LAMPORTS;
  const bad = parsed?.ok === false;
  const sameAsMine = mine ? BigInt(mine.amount.lamports) === lamports : false;
  const valid = lamports >= MIN_BID_LAMPORTS && !sameAsMine && (!mine || canUpdate);

  const [notice, setNotice] = useState<string | null>(null);
  const refresh = () => invalidateSoon('listing:', 'listings', 'stats', 'bids:');

  const bidSend = useSend({
    wallet: session,
    build: valid && session ? () => (mine ? updateBid : placeBid)({ bidder: session.publicKey, asset, lamports, lock }).instructions : null,
    key: `${l.asset}:${mine ? 'u' : 'p'}:${lamports}`,
    idleReason: 'enter an amount',
    onDone: () => {
      setNotice(mine ? 'bid saved.' : 'bid placed.');
      setText('');
      refresh();
    },
  });
  const withdrawSend = useSend({
    wallet: session,
    build: mine && session ? () => withdrawBid({ bidder: session.publicKey, asset }).instructions : null,
    key: `${l.asset}:w:${mine ? 1 : 0}`,
    onDone: () => {
      setNotice('bid withdrawn. your sol is back in your wallet.');
      refresh();
    },
  });

  const { seller: toSeller, fee } = split(lamports);
  const approx = (lam: bigint) => approxUsd(usdFor(lam, price ?? null));

  return (
    <div className="panel" id="bid-panel">
      <h3>{isLock ? 'get this lock' : 'get these fees'}</h3>
      <div className="buy">
        <GetBox d={d} />
        <div className="price">
          <span className="lbl">highest bid</span>
          <span data-testid="highest-bid">
            <Amt m={l.highestBid} />
          </span>
          <div className="hint">
            {l.bidCount} {l.bidCount === 1 ? 'bid' : 'bids'} · the {seller} picks one
          </div>
        </div>
        {mine ? (
          <div className="mybid" data-testid="my-bid">
            <div>
              <span className="lbl">your bid</span>
              <Amt m={mine.amount} />
            </div>
            <span className="mut">
              {open
                ? `${ordinal(myIndex + 1)} of ${sorted.length} · placed ${timeAgo(mine.createdAt)}`
                : held?.status === 'lock_dropped'
                  ? 'the lock holds less than when you bid · update or withdraw it'
                  : 'placed on earlier terms of this listing · withdraw it to bid again'}
            </span>
          </div>
        ) : null}
        <div>
          <div className="inp">
            <input
              id="bid"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setNotice(null);
              }}
              aria-label="bid in sol"
              inputMode="decimal"
              placeholder={mine ? 'new amount, e.g. 12.5' : 'your bid, e.g. 2.5'}
              autoComplete="off"
            />
            <span className="unit">sol</span>
          </div>
          <p className="hint" style={{ margin: '7px 0 0', fontFamily: 'var(--mono)' }} data-testid="bid-sol">
            {bad ? (
              <span className="err">{parsed?.ok === false && parsed.reason === 'decimals' ? 'sol has at most 9 decimals.' : 'not an amount. try 2.5 or 0.75.'}</span>
            ) : tooLow ? (
              <span className="err">minimum bid is 0.01 sol.</span>
            ) : lamports > 0n ? (
              price ? `${approx(lamports)} at $${price.toFixed(2)} per sol` : 'dollar estimate loads with sol price.'
            ) : (
              'enter a bid amount in sol.'
            )}
          </p>
        </div>
        {lamports >= MIN_BID_LAMPORTS ? (
          <div className="split" data-testid="split">
            <div>
              if the {seller} accepts {sol(lamports)}:
            </div>
            <div>
              {seller} receives
              <span>
                <b>{sol(toSeller)}</b>
                <small className="approx">{approx(toSeller)}</small>
              </span>
            </div>
            <div>
              devsale fee (10%)
              <span>
                <b>{sol(fee)}</b>
                <small className="approx">{approx(fee)}</small>
              </span>
            </div>
          </div>
        ) : null}
        {demo ? (
          <Button variant="primary" size="row" onClick={() => setNotice('demo listing: nothing was sent. on a real listing this places your bid.')} data-testid="demo-bid">
            place bid
          </Button>
        ) : session ? (
          mine && !canUpdate ? (
            <SendButton send={withdrawSend} label="withdraw" variant="ghost" size="row" testId="withdraw-bid" />
          ) : mine ? (
            <div className="row2">
              <SendButton send={bidSend} label="update bid" size="row" testId="update-bid" />
              <SendButton send={withdrawSend} label="withdraw" variant="ghost" size="row" testId="withdraw-bid" />
            </div>
          ) : (
            <SendButton send={bidSend} label="place bid" size="row" testId="place-bid" />
          )
        ) : (
          <Button variant="primary" size="row" onClick={connect} disabled={connecting} data-testid="connect-to-bid">
            {connecting ? 'connecting…' : 'connect to bid'}
          </Button>
        )}
        {notice ? (
          <p className={demo ? 'hint demohint' : 'okmsg'} style={{ margin: 0 }} data-testid={demo ? 'demo-hint' : 'send-done'}>
            {notice}
          </p>
        ) : null}
        <SendStatus send={bidSend} />
        <SendStatus send={withdrawSend} />
        <p className="hint" style={{ margin: 0 }}>
          your bid stays escrowed in sol in the devsale program until the {seller} accepts or you withdraw. {mine ? 'updating swaps your bid in one transaction. ' : ''}dollar figures are estimates at the current sol price.
        </p>
      </div>
    </div>
  );
}
