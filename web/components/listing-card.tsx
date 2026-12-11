import Link from 'next/link';
import { Amt } from './amount';
import { Avatar } from './avatar';
import { inDays, listedAgo, pctFromBps, sol, tokens } from '@/lib/format';
import { listingPath } from '@/lib/routes';
import type { Listing } from '@/lib/api/types';

export function ListingCard({ l, now }: { l: Listing; now: number }) {
  const href = listingPath(l.kind, l.asset);
  const ageH = Math.max(0, Math.floor((now - l.createdAt) / 3600));
  const bid = l.bidCount && l.highestBid ? sol(l.highestBid.lamports) : <span className="mut">no bids yet</span>;
  const bids = l.bidCount || <span className="mut">0</span>;
  if (l.kind === 'lock') {
    const days = Math.max(0, Math.round(((l.unlockAt ?? now) - now) / 86400));
    return (
      <article className={l.demo ? 'lc demo' : 'lc'} data-kind="lock" data-demo={l.demo ? '' : undefined}>
        <div className="h">
          <Avatar symbol={l.symbol} />
          <div style={{ minWidth: 0 }}>
            <Link href={href}>${l.symbol}</Link>
            <small>
              {l.demo ? <DemoTag /> : null}streamflow lock
            </small>
          </div>
          <span className="chip lk">lock</span>
        </div>
        <div className="bigs">
          <div className="big">
            <span className="lbl">worth now</span>
            <Amt m={l.worth} />
          </div>
          <div className="big r">
            <span className="lbl">unlocks in</span>
            <b>{inDays(days)}</b>
          </div>
        </div>
        <dl>
          <div>
            <dt>tokens</dt>
            <dd>{tokens(l.tokens ?? 0)}</dd>
          </div>
          <div>
            <dt>highest bid</dt>
            <dd>{bid}</dd>
          </div>
          <div>
            <dt>bids</dt>
            <dd>{bids}</dd>
          </div>
        </dl>
        <div className="ft">
          <time>{listedAgo(ageH)}</time>
          <Link className="btn g" href={href} tabIndex={-1} aria-hidden="true">
            bid
          </Link>
        </div>
      </article>
    );
  }
  return (
    <article className={l.demo ? 'lc demo' : 'lc'} data-kind="fee" data-demo={l.demo ? '' : undefined}>
      <div className="h">
        <Avatar symbol={l.symbol} />
        <div style={{ minWidth: 0 }}>
          <Link href={href}>${l.symbol}</Link>
          <small>
            {l.demo ? <DemoTag /> : null}
            {l.stage === 'grad' ? 'graduated' : 'bonding curve'}
          </small>
        </div>
        <span className="chip">fees</span>
      </div>
      <div className="bigs">
        <div className="big">
          <span className="lbl">earned · 30 days</span>
          <Amt m={l.earned30d} />
        </div>
        <div className="big r">
          <span className="lbl">fee per trade</span>
          <b>{pctFromBps(l.ratePerTradeBps ?? 0)}</b>
        </div>
      </div>
      <dl>
        <div>
          <dt>share for sale</dt>
          <dd>{+(l.shareBps / 100).toFixed(2)}%</dd>
        </div>
        <div>
          <dt>highest bid</dt>
          <dd>{bid}</dd>
        </div>
        <div>
          <dt>bids</dt>
          <dd>{bids}</dd>
        </div>
      </dl>
      <div className="ft">
        <time>{listedAgo(ageH)}</time>
        <Link className="btn g" href={href} tabIndex={-1} aria-hidden="true">
          bid
        </Link>
      </div>
    </article>
  );
}

export function CardSkeleton() {
  return <div className="lc skel" style={{ height: 244 }} aria-hidden="true" />;
}

/** Marks a sample listing; the market shows a few until real ones arrive. */
export function DemoChip() {
  return (
    <span className="chip demo" title="a sample listing: not on chain, takes no bids">
      demo
    </span>
  );
}

/** The card's line under the name: "demo · graduated". */
function DemoTag() {
  return (
    <>
      <b className="demotag" title="a sample listing: not on chain, takes no bids">
        demo
      </b>
      {' · '}
    </>
  );
}
