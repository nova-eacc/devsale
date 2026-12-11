'use client';

import { api } from './client';
import { useQuery } from './query';
import { listingsQueryString } from './client';
import type { ListingDetail, ListingsQuery } from './types';

export const useStats = () => useQuery('stats', () => api.stats(), { refreshMs: 30_000 });
export const useListings = (q: ListingsQuery) => useQuery(`listings${listingsQueryString(q)}`, () => api.listings(q), { refreshMs: 30_000, keepPrevious: true });
export const useListing = (asset: string, initial?: ListingDetail | null) => useQuery(`listing:${asset}`, () => api.listing(asset), { refreshMs: 5_000, initial });
export const useSold = (page: number) => useQuery(`sold:${page}`, () => api.sold(page), { refreshMs: 30_000 });
export const useWalletCoins = (pk: string | null) => useQuery(pk ? `coins:${pk}` : null, () => api.walletCoins(pk!));
export const useWalletLocks = (pk: string | null) => useQuery(pk ? `locks:${pk}` : null, () => api.walletLocks(pk!));
export const useWalletBids = (pk: string | null) => useQuery(pk ? `bids:${pk}` : null, () => api.walletBids(pk!), { refreshMs: 15_000 });
export const usePrice = () => useQuery('price', () => api.price(), { refreshMs: 30_000 });
export const useToken = () => useQuery('token', () => api.token(), { refreshMs: 60_000 });
