import { describe, expect, it } from 'vitest';
import { activeChips, filterListings, pageList, queryListings, totalPages } from '@/lib/listings-query';
import { buildListings } from '@/lib/mock/data';
import { PAGE_SIZE } from '@/lib/api/types';

const NOW = 1_800_000_000;
const all = buildListings(214, NOW).map((e) => e.listing);

describe('listings query', () => {
  it('seeds fee and lock listings', () => {
    expect(all.length).toBe(214);
    expect(all.filter((l) => l.kind === 'lock').length).toBe(35);
  });
  it('pages 12 at a time and reports the total', () => {
    const r = queryListings(all, {}, NOW);
    expect(r.items.length).toBe(PAGE_SIZE);
    expect(r.total).toBe(214);
    expect(totalPages(r.total)).toBe(18);
    const last = queryListings(all, { page: 18 }, NOW);
    expect(last.items.length).toBe(214 - 17 * PAGE_SIZE);
    expect(queryListings(all, { page: 2 }, NOW).items[0].asset).not.toBe(r.items[0].asset);
  });
  it('filters by type and stage; locks have no stage', () => {
    expect(queryListings(all, { type: 'lock' }, NOW).total).toBe(35);
    const grad = filterListings(all, { stage: 'grad' });
    expect(grad.every((l) => l.kind === 'fee' && l.stage === 'grad')).toBe(true);
    expect(filterListings(all, { type: 'lock', stage: 'grad' })).toHaveLength(0);
  });
  it('filters by fees earned range and drops locks', () => {
    const r = filterListings(all, { emin: 5, emax: 25 });
    expect(r.length).toBeGreaterThan(0);
    const solOf = (l: (typeof r)[number]) => Number(l.earned30d!.lamports) / 1e9;
    expect(r.every((l) => l.kind === 'fee' && solOf(l) >= 5 && solOf(l) <= 25)).toBe(true);
  });
  it('ignores a range bound that is not a number', () => {
    expect(filterListings(all, { emin: Number.NaN })).toHaveLength(214);
  });
  it('searches by symbol, name and address, with or without $', () => {
    const one = all[0];
    expect(filterListings(all, { q: `$${one.symbol.toLowerCase()}` }).map((l) => l.asset)).toContain(one.asset);
    expect(filterListings(all, { q: one.asset }).length).toBe(1);
    expect(filterListings(all, { q: 'zzzzzz' })).toHaveLength(0);
  });
  it('sorts by earned, highest bid, bid count, unlock and age', () => {
    const earned = queryListings(all, { type: 'fee', sort: 'earned:desc' }, NOW).items.map((l) => Number(l.earned30d!.lamports));
    expect([...earned].sort((a, b) => b - a)).toEqual(earned);
    const bid = queryListings(all, { sort: 'bid:desc' }, NOW).items.map((l) => Number(l.highestBid?.lamports ?? 0));
    expect([...bid].sort((a, b) => b - a)).toEqual(bid);
    const bids = queryListings(all, { sort: 'bids:asc' }, NOW).items.map((l) => l.bidCount);
    expect([...bids].sort((a, b) => a - b)).toEqual(bids);
    const unlock = queryListings(all, { sort: 'unlock:asc' }, NOW).items;
    expect(unlock.every((l) => l.kind === 'lock')).toBe(true);
    const newest = queryListings(all, { sort: 'new:asc' }, NOW).items.map((l) => l.createdAt);
    expect([...newest].sort((a, b) => b - a)).toEqual(newest);
  });
  it('puts listings without the sort key last', () => {
    const items = queryListings(all, { sort: 'earned:desc', page: 18 }, NOW).items;
    expect(items.at(-1)!.kind).toBe('lock');
  });
  it('counts facets without applying the facet itself', () => {
    const r = queryListings(all, { type: 'lock' }, NOW);
    expect(r.facets!.type).toEqual({ '': 214, fee: 179, lock: 35 });
  });
});

describe('pagination helpers', () => {
  it('lists every page when there are 7 or fewer', () => {
    expect(pageList(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  it('collapses the middle with gaps', () => {
    expect(pageList(1, 18)).toEqual([1, 2, 3, 4, '…', 18]);
    expect(pageList(9, 18)).toEqual([1, '…', 8, 9, 10, '…', 18]);
    expect(pageList(18, 18)).toEqual([1, '…', 15, 16, 17, 18]);
  });
});

describe('active chips', () => {
  it('describes each active filter', () => {
    expect(activeChips({})).toEqual([]);
    expect(activeChips({ type: 'fee', stage: 'grad', emin: 5 }).map((c) => c.label)).toEqual(['creator fees', 'graduated', 'earned 5 – any sol']);
    expect(activeChips({ emax: 12_000 })[0].label).toBe('earned 0 – 12k sol');
  });
});
