import { env } from '../env';
import { SITE_URL } from '../routes';
import type {
  ListingDetail, ListingsQuery, ListingsResponse, PriceResponse, SoldResponse, Stats, TokenInfo, WalletBid, WalletCoin, WalletLock,
} from './types';
import {
  toDetail, toListings, toSoldResponse, toWalletBid, toWalletCoin, toWalletLock,
  type SListingDetail, type SListings, type SPrice, type SSold, type SToken, type SWalletBid, type SWalletCoin, type SWalletLock,
} from './server';

export interface Api {
  stats(): Promise<Stats>;
  listings(q: ListingsQuery): Promise<ListingsResponse>;
  listing(asset: string): Promise<ListingDetail | null>;
  sold(page: number): Promise<SoldResponse>;
  walletCoins(pubkey: string): Promise<WalletCoin[]>;
  walletLocks(pubkey: string): Promise<WalletLock[]>;
  walletBids(pubkey: string): Promise<WalletBid[]>;
  price(): Promise<PriceResponse>;
  token(): Promise<TokenInfo | null>;
}

export const listingsQueryString = (q: ListingsQuery): string => {
  const p = new URLSearchParams();
  if (q.type) p.set('type', q.type);
  if (q.stage) p.set('stage', q.stage);
  if (q.emin != null && !Number.isNaN(q.emin)) p.set('emin', String(q.emin));
  if (q.emax != null && !Number.isNaN(q.emax)) p.set('emax', String(q.emax));
  if (q.q?.trim()) p.set('q', q.q.trim());
  if (q.sort) p.set('sort', q.sort);
  if (q.page && q.page > 1) p.set('page', String(q.page));
  const s = p.toString();
  return s ? `?${s}` : '';
};

/** In the browser the API is NEXT_PUBLIC_API_URL or the same origin; on the web server a relative URL has no origin, so it needs one. */
const apiBase = (): string =>
  typeof window === 'undefined' ? (process.env.DEVSALE_API_URL?.trim() || env.apiUrl || SITE_URL).replace(/\/+$/, '') : (env.apiUrl ?? '');

async function get<T>(path: string, allow404 = false): Promise<T | null> {
  const onServer = typeof window === 'undefined';
  const res = await fetch(`${apiBase()}${path}`, { headers: { accept: 'application/json' }, ...(onServer ? { signal: AbortSignal.timeout(4_000) } : {}) });
  if (res.status === 404 && allow404) return null;
  if (!res.ok) throw new Error(`api ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

/** The spec's endpoints carry no facet counts, so the sidebar counts come from extra totals when the server sends none. */
async function withFacets(q: ListingsQuery, base: ListingsResponse, fetchTotal: (q: ListingsQuery) => Promise<number>): Promise<ListingsResponse> {
  if (base.facets) return base;
  const total = (over: ListingsQuery) => fetchTotal({ ...q, ...over, page: 1 });
  const [tAll, tFee, tLock, sAll, sCurve, sGrad] = await Promise.all([
    total({ type: '' }), total({ type: 'fee' }), total({ type: 'lock' }),
    total({ stage: '' }), total({ stage: 'curve' }), total({ stage: 'grad' }),
  ]);
  return { ...base, facets: { type: { '': tAll, fee: tFee, lock: tLock }, stage: { '': sAll, curve: sCurve, grad: sGrad } } };
}

let lastSolUsd: number | null = null;
const solUsd = async (): Promise<number | null> => {
  const p = await get<SPrice>('/api/price', true).catch(() => null);
  if (p?.solUsd) lastSolUsd = p.solUsd;
  return lastSolUsd;
};

const http: Api = {
  stats: () => get<Stats>('/api/stats').then((r) => r!),
  async listings(q) {
    // A lock's worth has no lamport side until a SOL price is known, so the price comes first.
    const [r, sol] = await Promise.all([get<SListings>(`/api/listings${listingsQueryString(q)}`), solUsd()]);
    const base = toListings(r!, sol);
    return withFacets(q, base, async (qq) => (await get<SListings>(`/api/listings${listingsQueryString(qq)}`))!.total);
  },
  listing: async (asset) => {
    const d = await get<SListingDetail>(`/api/listings/${asset}`, true);
    return d ? toDetail(d) : null;
  },
  sold: (page) => get<{ items: SSold[]; total: number }>(`/api/sold${page > 1 ? `?page=${page}` : ''}`).then((r) => toSoldResponse(r!)),
  walletCoins: (pk) => get<{ items: SWalletCoin[] }>(`/api/wallet/${pk}/coins`).then((r) => r!.items.map(toWalletCoin)),
  async walletLocks(pk) {
    const [r, sol] = await Promise.all([get<{ items: SWalletLock[] }>(`/api/wallet/${pk}/locks`), solUsd()]);
    return r!.items.map((l) => toWalletLock(l, sol));
  },
  walletBids: (pk) => get<{ items: SWalletBid[] }>(`/api/wallet/${pk}/bids`).then((r) => r!.items.map(toWalletBid)),
  price: async () => {
    const p = await get<SPrice>('/api/price');
    lastSolUsd = p!.solUsd;
    return { usd: p!.solUsd };
  },
  token: () => get<SToken>('/api/token', true),
};

const clone = <T,>(v: T): T => (v == null ? v : structuredClone(v));

const mock: Api = {
  stats: async () => clone((await import('../mock/store')).getStore().stats()),
  listings: async (q) => clone((await import('../mock/store')).getStore().listings(q)),
  listing: async (a) => clone((await import('../mock/store')).getStore().detail(a)),
  sold: async (p) => clone((await import('../mock/store')).getStore().sold(p)),
  walletCoins: async (pk) => clone((await import('../mock/store')).getStore().walletCoins(pk)),
  walletLocks: async (pk) => clone((await import('../mock/store')).getStore().walletLocks(pk)),
  walletBids: async (pk) => clone((await import('../mock/store')).getStore().walletBids(pk)),
  price: async () => ({ usd: (await import('../mock/store')).getStore().price }),
  token: async () => clone((await import('../mock/store')).getStore().tokenInfo()),
};

export const api: Api = env.mock ? mock : http;
