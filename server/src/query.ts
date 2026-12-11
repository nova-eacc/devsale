export const PAGE_SIZE = 12;

export interface Money {
  lamports: string;
  usd: number | null;
}

export interface ListingView {
  kind: 'fee' | 'lock';
  asset: string;
  name: string | null;
  symbol: string | null;
  stage: 'curve' | 'grad' | null;
  createdAt: number;
  earned: bigint | null;
  earnedUsd: number | null;
  highestBid: bigint | null;
  bidCount: number;
  unlockAt: number | null;
  worthUsd: number | null;
  /** A sample listing shown while the market is empty; always sorts after real ones. */
  demo?: boolean;
}

export interface ListingQuery {
  type: '' | 'fee' | 'lock';
  stage: '' | 'curve' | 'grad';
  emin: number | null;
  emax: number | null;
  q: string;
  sort: string;
  page: number;
}

export const SORT_KEYS = ['earned', 'bid', 'bids', 'unlock', 'new'] as const;

export function parseQuery(p: URLSearchParams): ListingQuery {
  const num = (k: string) => {
    const v = p.get(k);
    if (v === null || v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const type = p.get('type');
  const stage = p.get('stage');
  const sort = p.get('sort') ?? 'new:asc';
  const [key, dir] = sort.split(':');
  const validSort = (SORT_KEYS as readonly string[]).includes(key ?? '') && (dir === 'asc' || dir === 'desc');
  const page = Math.floor(Number(p.get('page') ?? 1));
  return {
    type: type === 'fee' || type === 'lock' ? type : '',
    stage: stage === 'curve' || stage === 'grad' ? stage : '',
    emin: num('emin'),
    emax: num('emax'),
    q: (p.get('q') ?? '').trim().toLowerCase().replace(/^\$/, '').slice(0, 64),
    sort: validSort ? sort : 'new:asc',
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  };
}

type Skip = 'type' | 'stage' | undefined;

/** SOL the share for sale earned in 30 days; the earned filter is in SOL, the site's unit. */
const earnedSol = (c: ListingView): number | null => (c.earned === null ? null : Number(c.earned) / 1e9);

export const matches = (c: ListingView, q: ListingQuery, skip?: Skip): boolean => {
  if (skip !== 'type' && q.type && c.kind !== q.type) return false;
  if (skip !== 'stage' && q.stage && !(c.kind === 'fee' && c.stage === q.stage)) return false;
  if (q.emin !== null && !(c.kind === 'fee' && earnedSol(c) !== null && earnedSol(c)! >= q.emin)) return false;
  if (q.emax !== null && !(c.kind === 'fee' && earnedSol(c) !== null && earnedSol(c)! <= q.emax)) return false;
  if (q.q) {
    const hay = `${c.symbol ?? ''} ${c.name ?? ''}`.toLowerCase();
    if (!hay.includes(q.q) && !c.asset.toLowerCase().startsWith(q.q)) return false;
  }
  return true;
};

const sortValue = (c: ListingView, key: string): number | null => {
  switch (key) {
    case 'earned': return c.kind === 'fee' && c.earned !== null ? Number(c.earned) : null;
    case 'bid': return c.highestBid === null ? null : Number(c.highestBid);
    case 'bids': return c.bidCount;
    case 'unlock': return c.kind === 'lock' ? c.unlockAt : null;
    case 'new': return -c.createdAt;
    default: return null;
  }
};

const weight = (c: ListingView) => (c.kind === 'fee' ? (c.earnedUsd ?? 0) : (c.worthUsd ?? 0));

export function sortListings(items: ListingView[], sort: string): ListingView[] {
  const [key, dir] = sort.split(':') as [string, 'asc' | 'desc'];
  const m = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (!!a.demo !== !!b.demo) return a.demo ? 1 : -1;
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    if (x === null && y === null) return weight(b) - weight(a) || (a.asset < b.asset ? -1 : 1);
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * m || weight(b) - weight(a) || (a.asset < b.asset ? -1 : 1);
  });
}

export interface Facets {
  type: Record<string, number>;
  stage: Record<string, number>;
}

export function facets(items: ListingView[], q: ListingQuery): Facets {
  const count = (skip: Skip, f: (c: ListingView) => boolean) => items.filter((c) => matches(c, q, skip) && f(c)).length;
  return {
    type: { '': count('type', () => true), fee: count('type', (c) => c.kind === 'fee'), lock: count('type', (c) => c.kind === 'lock') },
    stage: {
      '': count('stage', () => true),
      curve: count('stage', (c) => c.kind === 'fee' && c.stage === 'curve'),
      grad: count('stage', (c) => c.kind === 'fee' && c.stage === 'grad'),
    },
  };
}

export function runQuery(items: ListingView[], q: ListingQuery) {
  const hits = sortListings(items.filter((c) => matches(c, q)), q.sort);
  const start = (q.page - 1) * PAGE_SIZE;
  return { hits: hits.slice(start, start + PAGE_SIZE), total: hits.length, facets: facets(items, q) };
}
