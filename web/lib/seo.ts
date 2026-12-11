import type { Metadata } from 'next';
import { cache } from 'react';
import { PublicKey } from '@solana/web3.js';
import { api } from './api/client';
import type { Kind, ListingDetail } from './api/types';
import { approxUsd, dateLabel, pctFromBps, sol, tokens } from './format';
import { listingPath } from './routes';

export const SITE_NAME = 'devsale';
export const SITE_DESCRIPTION =
  'buy and sell pump.fun creator fees and streamflow token locks. anyone bids in sol, the seller picks a bid, and it settles on chain in one transaction.';

/** A base58 Solana address: 32 bytes. Anything else never reaches the API. */
export function isAddress(s: string): boolean {
  try {
    return new PublicKey(s).toBase58() === s;
  } catch {
    return false;
  }
}

/**
 * One listing read per request, shared by the page, its metadata and its share card.
 * null: the listing is closed or never existed. undefined: the API did not answer.
 */
export const loadListing = cache(async (asset: string): Promise<ListingDetail | null | undefined> => {
  if (!isAddress(asset)) return null;
  try {
    return await api.listing(asset);
  } catch {
    return undefined;
  }
});

/** Symbols come from coin metadata; a share card and a title only take the printable ASCII part. */
export const cleanSymbol = (symbol: string, asset: string): string => {
  const s = symbol.replace(/[^\x21-\x7e]/g, '').slice(0, 16).toLowerCase();
  return s || asset.slice(0, 4).toLowerCase();
};

const withUsd = (lamports: string, usd: number | null) => {
  const a = approxUsd(usd);
  return a ? `${sol(lamports)} (${a})` : sol(lamports);
};

export function listingTitle(d: ListingDetail): string {
  const l = d.listing;
  const sym = cleanSymbol(l.symbol, l.asset);
  if (l.kind === 'lock') return `$${sym} token lock for sale`;
  return l.shareBps >= 10_000 ? `$${sym} creator fees for sale` : `${+(l.shareBps / 100).toFixed(2)}% of $${sym} creator fees for sale`;
}

export function listingDescription(d: ListingDetail): string {
  const l = d.listing;
  const sym = cleanSymbol(l.symbol, l.asset);
  const bids = l.bidCount
    ? `highest bid ${l.highestBid ? withUsd(l.highestBid.lamports, l.highestBid.usd) : '—'} from ${l.bidCount} ${l.bidCount === 1 ? 'bid' : 'bids'}.`
    : 'no bids yet.';
  if (l.kind === 'lock') {
    const k = d.lock;
    const what = k ? `${tokens(k.tokens)} $${sym} locked on streamflow, unlocking ${dateLabel(k.unlockAt).toLowerCase()}.` : `a streamflow lock of $${sym}.`;
    const worth = k && k.worth.lamports !== '0' ? ` worth ${withUsd(k.worth.lamports, k.worth.usd)} now.` : '';
    return `${what}${worth} ${bids} bid in sol on devsale; the winning wallet becomes the lock's recipient.`;
  }
  const earned = l.earned30d ? ` earned ${withUsd(l.earned30d.lamports, l.earned30d.usd)} in the last 30 days.` : '';
  const rate = l.ratePerTradeBps != null ? ` the buyer gets ${pctFromBps(l.ratePerTradeBps)} of every trade.` : '';
  return `${+(l.shareBps / 100).toFixed(2)}% of the creator fees of $${sym} (pump.fun).${earned}${rate} ${bids} bid in sol on devsale.`;
}

/** Title, description, canonical link and share card text for a listing page. */
export async function listingMetadata(kind: Kind, asset: string): Promise<Metadata> {
  const d = await loadListing(asset);
  const canonical = listingPath(kind, asset);
  if (!d) {
    // Closed or unknown: the page still lets a bidder withdraw, but search engines should drop it.
    return {
      title: d === null ? 'listing closed' : 'listing',
      robots: { index: false, follow: true },
      alternates: { canonical },
    };
  }
  const demo = d.listing.demo === true;
  const title = demo ? `demo: ${listingTitle(d)}` : listingTitle(d);
  const description = demo ? `a demo listing that shows how devsale works. ${listingDescription(d)}` : listingDescription(d);
  return {
    title,
    description,
    ...(demo ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: listingPath(d.listing.kind, asset) },
    openGraph: { type: 'website', siteName: SITE_NAME, url: listingPath(d.listing.kind, asset), title, description },
    twitter: { card: 'summary_large_image', title, description },
  };
}
