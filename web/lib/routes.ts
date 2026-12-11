import type { Kind } from './api/types';

/** The public origin, for canonical links, the sitemap and share cards. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'https://devsale.fun').replace(/\/+$/, '');

/**
 * A fee listing lives at /coin/<mint>, the same path pump.fun uses, so swapping the domain of a
 * pump.fun link opens the listing. A lock listing lives at /lock/<streamflow contract>.
 */
export const listingPath = (kind: Kind, asset: string): string => (kind === 'lock' ? `/lock/${asset}` : `/coin/${asset}`);

export const isListingPath = (pathname: string): boolean => pathname.startsWith('/coin/') || pathname.startsWith('/lock/');

export type ExplorerType = 'account' | 'token' | 'tx';

export const explorerUrl = (value: string, type: ExplorerType = 'account'): string => `https://solscan.io/${type}/${value}`;
