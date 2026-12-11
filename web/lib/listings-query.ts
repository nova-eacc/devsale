import { solChip } from './format';
import { PAGE_SIZE, type Listing, type ListingsQuery, type ListingsResponse } from './api/types';

type Key = (l: Listing, now: number) => number | null;

const unlockDays: Key = (l, now) => (l.kind === 'lock' && l.unlockAt != null ? (l.unlockAt - now) / 86400 : null);

export const SORT_KEYS: Record<string, Key> = {
  unlock: unlockDays,
  earned: (l) => (l.kind === 'fee' && l.earned30d ? Number(l.earned30d.lamports) : null),
  bid: (l) => (l.highestBid ? Number(l.highestBid.lamports) : null),
  bids: (l) => l.bidCount,
  new: (l, now) => Math.max(0, now - l.createdAt),
};

const weight = (l: Listing) => l.earned30d?.usd ?? l.worth?.usd ?? 0;

export function sorter(sort: string, now: number) {
  const [field, dir] = sort.split(':');
  const key = SORT_KEYS[field] ?? SORT_KEYS.new;
  const m = dir === 'asc' ? 1 : -1;
  return (a: Listing, b: Listing) => {
    const x = key(a, now);
    const y = key(b, now);
    if (x == null && y == null) return weight(b) - weight(a);
    if (x == null) return 1;
    if (y == null) return -1;
    return (x - y) * m || weight(b) - weight(a);
  };
}

type Skip = 'type' | 'stage' | undefined;

export function filterListings(all: Listing[], f: ListingsQuery, skip?: Skip): Listing[] {
  const q = (f.q ?? '').trim().toLowerCase().replace(/^\$/, '');
  const emin = f.emin != null && !Number.isNaN(f.emin) ? f.emin : null;
  const emax = f.emax != null && !Number.isNaN(f.emax) ? f.emax : null;
  return all.filter((l) => {
    if (skip !== 'type' && f.type && l.kind !== f.type) return false;
    if (skip !== 'stage' && f.stage && !(l.kind === 'fee' && l.stage === f.stage)) return false;
    const e = l.earned30d ? Number(l.earned30d.lamports) / 1e9 : 0;
    if (emin != null && !(l.kind === 'fee' && e >= emin)) return false;
    if (emax != null && !(l.kind === 'fee' && e <= emax)) return false;
    if (q) {
      const hay = [l.symbol, l.name, l.asset].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function queryListings(all: Listing[], f: ListingsQuery, now = Math.floor(Date.now() / 1000)): ListingsResponse {
  const sort = sorter(f.sort || 'new:asc', now);
  // Demo listings always come after real ones, as on the server.
  const rows = filterListings(all, f).sort((a, b) => (!!a.demo !== !!b.demo ? (a.demo ? 1 : -1) : sort(a, b)));
  const page = Math.max(1, Math.floor(f.page || 1));
  const items = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const count = (skip: Skip, test: (l: Listing) => boolean) => filterListings(all, f, skip).filter(test).length;
  return {
    items,
    total: rows.length,
    facets: {
      type: { '': count('type', () => true), fee: count('type', (l) => l.kind === 'fee'), lock: count('type', (l) => l.kind === 'lock') },
      stage: {
        '': count('stage', () => true),
        curve: count('stage', (l) => l.kind === 'fee' && l.stage === 'curve'),
        grad: count('stage', (l) => l.kind === 'fee' && l.stage === 'grad'),
      },
    },
  };
}

export const totalPages = (total: number) => Math.max(1, Math.ceil(total / PAGE_SIZE));

/** Page numbers with gaps, as in the concept: 1 … 4 5 6 … 18. */
export function pageList(cur: number, tot: number): (number | '…')[] {
  if (tot <= 7) return Array.from({ length: tot }, (_, i) => i + 1);
  const s = new Set<number>([1, tot, cur, cur - 1, cur + 1]);
  if (cur <= 3) [2, 3, 4].forEach((x) => s.add(x));
  if (cur >= tot - 2) [tot - 1, tot - 2, tot - 3].forEach((x) => s.add(x));
  const a = [...s].filter((x) => x >= 1 && x <= tot).sort((x, y) => x - y);
  const out: (number | '…')[] = [];
  a.forEach((x, i) => {
    if (i && x - a[i - 1] > 1) out.push('…');
    out.push(x);
  });
  return out;
}

export function activeChips(f: ListingsQuery): { key: 'type' | 'stage' | 'earned'; label: string }[] {
  const chips: { key: 'type' | 'stage' | 'earned'; label: string }[] = [];
  if (f.type) chips.push({ key: 'type', label: f.type === 'fee' ? 'creator fees' : 'locks' });
  if (f.stage) chips.push({ key: 'stage', label: f.stage === 'grad' ? 'graduated' : 'bonding curve' });
  const lo = f.emin != null && !Number.isNaN(f.emin);
  const hi = f.emax != null && !Number.isNaN(f.emax);
  if (lo || hi) chips.push({ key: 'earned', label: `earned ${lo ? solChip(f.emin!) : '0'} – ${hi ? solChip(f.emax!) : 'any'} sol` });
  return chips;
}
