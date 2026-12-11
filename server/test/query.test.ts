import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, facets, parseQuery, runQuery, sortListings, type ListingView } from '../src/query.js';

const fee = (asset: string, o: Partial<ListingView> = {}): ListingView => ({
  kind: 'fee', asset, name: `Coin ${asset}`, symbol: asset.toUpperCase(), stage: 'curve', createdAt: 1000,
  earned: 0n, earnedUsd: 0, highestBid: null, bidCount: 0, unlockAt: null, worthUsd: null, ...o,
});
const lock = (asset: string, o: Partial<ListingView> = {}): ListingView => ({
  kind: 'lock', asset, name: `Lock ${asset}`, symbol: asset.toUpperCase(), stage: null, createdAt: 1000,
  earned: null, earnedUsd: null, highestBid: null, bidCount: 0, unlockAt: 5000, worthUsd: 100, ...o,
});

const q = (s: string) => parseQuery(new URLSearchParams(s));
const SOL = 1_000_000_000n;

const items: ListingView[] = [
  fee('aaa', { createdAt: 10, earned: 5n * SOL, earnedUsd: 500, highestBid: 900n, bidCount: 3, stage: 'curve' }),
  fee('bbb', { createdAt: 30, earned: 15n * SOL, earnedUsd: 1500, highestBid: null, bidCount: 0, stage: 'grad' }),
  fee('ccc', { createdAt: 20, earned: SOL / 2n, earnedUsd: 50, highestBid: 100n, bidCount: 7, stage: 'grad' }),
  lock('ddd', { createdAt: 40, unlockAt: 9000, worthUsd: 300, highestBid: 50n, bidCount: 1 }),
  lock('eee', { createdAt: 5, unlockAt: 3000, worthUsd: 20 }),
];

const order = (query: string) => sortListings(items.filter((c) => runQuery([c], q(query)).total === 1), q(query).sort).map((c) => c.asset);

describe('parseQuery', () => {
  it('defaults and sanitizes', () => {
    expect(q('')).toMatchObject({ type: '', stage: '', emin: null, emax: null, q: '', sort: 'new:asc', page: 1 });
    expect(q('type=lock&stage=grad&emin=10&emax=20&q=%24Foo&sort=earned:desc&page=3')).toMatchObject({
      type: 'lock', stage: 'grad', emin: 10, emax: 20, q: 'foo', sort: 'earned:desc', page: 3,
    });
    expect(q('type=zzz&sort=hack:asc&page=-4&emin=abc')).toMatchObject({ type: '', sort: 'new:asc', page: 1, emin: null });
    expect(q('sort=earned:sideways').sort).toBe('new:asc');
  });
});

describe('sorting', () => {
  it('earned: high to low, locks (no earned) last ordered by worth', () => {
    expect(sortListings(items, 'earned:desc').map((c) => c.asset)).toEqual(['bbb', 'aaa', 'ccc', 'ddd', 'eee']);
    expect(sortListings(items, 'earned:asc').map((c) => c.asset)).toEqual(['ccc', 'aaa', 'bbb', 'ddd', 'eee']);
  });
  it('highest bid with unbid listings last', () => {
    expect(sortListings(items, 'bid:desc').map((c) => c.asset)).toEqual(['aaa', 'ccc', 'ddd', 'bbb', 'eee']);
    expect(sortListings(items, 'bid:asc').map((c) => c.asset).slice(0, 3)).toEqual(['ddd', 'ccc', 'aaa']);
  });
  it('bid count', () => {
    expect(sortListings(items, 'bids:desc').map((c) => c.asset).slice(0, 3)).toEqual(['ccc', 'aaa', 'ddd']);
    expect(sortListings(items, 'bids:asc').map((c) => c.asset).slice(0, 2)).toEqual(['bbb', 'eee']);
  });
  it('unlock soonest, fees without unlock last', () => {
    expect(sortListings(items, 'unlock:asc').map((c) => c.asset)).toEqual(['eee', 'ddd', 'bbb', 'aaa', 'ccc']);
    expect(sortListings(items, 'unlock:desc').map((c) => c.asset).slice(0, 2)).toEqual(['ddd', 'eee']);
  });
  it('new:asc is newest first, new:desc oldest first', () => {
    expect(sortListings(items, 'new:asc').map((c) => c.asset)).toEqual(['ddd', 'bbb', 'ccc', 'aaa', 'eee']);
    expect(sortListings(items, 'new:desc').map((c) => c.asset)).toEqual(['eee', 'aaa', 'ccc', 'bbb', 'ddd']);
  });
  it('is stable on equal keys by weight then asset', () => {
    const a = fee('x1', { earned: 1n, earnedUsd: 10, bidCount: 2 });
    const b = fee('x2', { earned: 1n, earnedUsd: 10, bidCount: 2 });
    expect(sortListings([b, a], 'bids:desc').map((c) => c.asset)).toEqual(['x1', 'x2']);
  });
});

describe('filtering', () => {
  it('type and stage', () => {
    expect(runQuery(items, q('type=lock')).total).toBe(2);
    expect(runQuery(items, q('type=fee&stage=grad')).hits.map((c) => c.asset).sort()).toEqual(['bbb', 'ccc']);
    expect(runQuery(items, q('stage=curve')).hits.map((c) => c.asset)).toEqual(['aaa']);
  });
  it('earned range is in sol, applies to fee listings and drops locks, like the concept', () => {
    expect(runQuery(items, q('emin=1')).hits.map((c) => c.asset).sort()).toEqual(['aaa', 'bbb']);
    expect(runQuery(items, q('emin=1&emax=6')).hits.map((c) => c.asset)).toEqual(['aaa']);
    expect(runQuery(items, q('emax=0.6')).hits.map((c) => c.asset)).toEqual(['ccc']);
    expect(runQuery(items, q('emin=0.5&emax=0.5')).hits.map((c) => c.asset)).toEqual(['ccc']);
  });
  it('search by symbol, name, $ prefix and asset prefix', () => {
    expect(runQuery(items, q('q=%24AAA')).hits.map((c) => c.asset)).toEqual(['aaa']);
    expect(runQuery(items, q('q=lock')).total).toBe(2);
    expect(runQuery(items, q('q=coin%20b')).hits.map((c) => c.asset)).toEqual(['bbb']);
    expect(runQuery(items, q('q=zzz')).total).toBe(0);
  });
  it('order helper agrees', () => {
    expect(order('type=fee&sort=earned:desc')).toEqual(['bbb', 'aaa', 'ccc']);
  });
});

describe('paging', () => {
  const many = Array.from({ length: 30 }, (_, i) => fee(`m${String(i).padStart(2, '0')}`, { createdAt: i }));
  it('serves 12 per page and reports the total', () => {
    expect(PAGE_SIZE).toBe(12);
    const p1 = runQuery(many, q('page=1'));
    const p3 = runQuery(many, q('page=3'));
    expect(p1.hits).toHaveLength(12);
    expect(p3.hits).toHaveLength(6);
    expect(p1.total).toBe(30);
    expect(p1.hits[0]!.asset).toBe('m29');
    expect(p3.hits[5]!.asset).toBe('m00');
    expect(runQuery(many, q('page=9')).hits).toHaveLength(0);
  });
});

describe('facets', () => {
  it('count each facet with the other filters applied but not its own', () => {
    expect(facets(items, q('type=lock'))).toEqual({
      type: { '': 5, fee: 3, lock: 2 },
      stage: { '': 2, curve: 0, grad: 0 },
    });
    expect(facets(items, q('stage=grad')).type).toEqual({ '': 2, fee: 2, lock: 0 });
    expect(facets(items, q('emin=1')).stage).toEqual({ '': 2, curve: 1, grad: 1 });
  });
});
