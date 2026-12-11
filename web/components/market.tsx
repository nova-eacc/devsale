'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CardSkeleton, ListingCard } from './listing-card';
import { Pagination } from './pagination';
import { useListings, useStats } from '@/lib/api/hooks';
import type { Kind, ListingsQuery, Stage } from '@/lib/api/types';
import { Amt } from './amount';
import { parseSolNumber } from '@/lib/amount';
import { activeChips } from '@/lib/listings-query';

const TYPES: [string, string][] = [
  ['', 'all'],
  ['fee', 'creator fees'],
  ['lock', 'locks'],
];
const STAGES: [string, string][] = [
  ['', 'all'],
  ['curve', 'bonding curve'],
  ['grad', 'graduated'],
];

type UrlState = { type: '' | Kind; stage: '' | Stage; emin: string; emax: string; sort: string; page: number; q: string };

function readUrl(p: URLSearchParams): UrlState {
  const type = p.get('type');
  const stage = p.get('stage');
  return {
    type: type === 'fee' || type === 'lock' ? type : '',
    stage: type !== 'lock' && (stage === 'curve' || stage === 'grad') ? stage : '',
    emin: p.get('emin') ?? '',
    emax: p.get('emax') ?? '',
    sort: p.get('sort') || 'new:asc',
    page: Math.max(1, Number(p.get('page')) || 1),
    q: p.get('q') ?? '',
  };
}

export function toQuery(s: UrlState): ListingsQuery {
  return { type: s.type, stage: s.stage, emin: parseSolNumber(s.emin), emax: parseSolNumber(s.emax), q: s.q, sort: s.sort, page: s.page };
}

export function Market() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const s = useMemo(() => readUrl(new URLSearchParams(params.toString())), [params]);
  const [side, setSide] = useState(false);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const top = useRef<HTMLDivElement>(null);

  const latest = useRef(s);
  const [eminText, setEminText] = useState(s.emin);
  const [emaxText, setEmaxText] = useState(s.emax);
  useEffect(() => {
    latest.current = s;
  }, [s]);

  const set = (patch: Partial<UrlState>, keepPage = false) => {
    const cur = latest.current;
    const next = { ...cur, ...patch, page: keepPage ? (patch.page ?? cur.page) : 1 };
    latest.current = next;
    if ('emin' in patch) setEminText(patch.emin ?? '');
    if ('emax' in patch) setEmaxText(patch.emax ?? '');
    const p = new URLSearchParams();
    if (next.type) p.set('type', next.type);
    if (next.stage && next.type !== 'lock') p.set('stage', next.stage);
    if (next.emin && next.type !== 'lock') p.set('emin', next.emin);
    if (next.emax && next.type !== 'lock') p.set('emax', next.emax);
    if (next.sort !== 'new:asc') p.set('sort', next.sort);
    if (next.page > 1) p.set('page', String(next.page));
    if (next.q) p.set('q', next.q);
    router.replace(p.toString() ? `${pathname}?${p}` : pathname, { scroll: false });
  };

  const query = toQuery(s);
  const { data, error } = useListings(query);
  const stats = useStats().data;
  const total = data?.total ?? 0;
  const lockOnly = s.type === 'lock';
  const chips = activeChips(query);
  const eminBad = Number.isNaN(query.emin);
  const emaxBad = Number.isNaN(query.emax);

  const clearAll = () => set({ type: '', stage: '', emin: '', emax: '' });
  useEffect(() => {
    if (s.page > 1 && data && !data.items.length && total) set({ page: 1 }, true);
  });

  const count = (group: 'type' | 'stage', v: string) => data?.facets?.[group]?.[v];

  return (
    <div className="wrap">
      <div className="hero">
        <div>
          <h1>
            buy and sell <em>creator fees</em> and <em>token locks</em>.<span className="c blink"></span>
          </h1>
          <p>
            devs sell future pump.fun creator fees and streamflow locks before unlock. anyone bids in sol, the seller picks a bid, and it settles on chain in one transaction.
          </p>
        </div>
        <div className="stats">
          <div>
            <span className="lbl">listings</span>
            <b data-testid="stat-listings">{stats ? stats.listings : '—'}</b>
          </div>
          <div>
            <span className="lbl">waiting in bids</span>
            <Amt m={stats?.waitingInBids} short />
          </div>
          <div>
            <span className="lbl">sold this week</span>
            <b>{stats ? stats.soldThisWeek : '—'}</b>
          </div>
          <div>
            <span className="lbl">paid out this week</span>
            <Amt m={stats?.paidOutThisWeek} short />
          </div>
        </div>
      </div>
      <div className="market" id="gridtop" ref={top}>
        <aside className="side" aria-label="filters">
          <button type="button" className="sidetoggle" aria-expanded={side} aria-controls="sidebody" onClick={() => setSide(!side)}>
            {chips.length ? `filters · ${chips.length}` : 'filters'}
          </button>
          <div id="sidebody" className={side ? '' : 'closed'}>
            <fieldset>
              <legend>type</legend>
              <div>
                {TYPES.map(([v, l]) => (
                  <Facet
                    key={v}
                    group="type"
                    value={v}
                    label={l}
                    checked={s.type === v}
                    n={count('type', v)}
                    onPick={() => set({ type: v as UrlState['type'], ...(v === 'lock' ? { stage: '', emin: '', emax: '' } : {}) })}
                  />
                ))}
              </div>
            </fieldset>
            {lockOnly ? null : (
              <>
                <fieldset id="fset-stage">
                  <legend>stage</legend>
                  <div>
                    {STAGES.map(([v, l]) => (
                      <Facet key={v} group="stage" value={v} label={l} checked={s.stage === v} n={count('stage', v)} onPick={() => set({ stage: v as UrlState['stage'] })} />
                    ))}
                  </div>
                </fieldset>
                <fieldset id="fset-earned">
                  <legend>fees earned · last 30 days</legend>
                  <div className="range">
                    <label className="rin" style={eminBad ? { borderColor: '#ff5a6a' } : undefined}>
                      <input id="emin" placeholder="min" inputMode="decimal" aria-label="minimum fees earned in sol" value={eminText} onChange={(e) => set({ emin: e.target.value })} />
                      <span className="unit">sol</span>
                    </label>
                    <span className="mut">to</span>
                    <label className="rin" style={emaxBad ? { borderColor: '#ff5a6a' } : undefined}>
                      <input id="emax" placeholder="max" inputMode="decimal" aria-label="maximum fees earned in sol" value={emaxText} onChange={(e) => set({ emax: e.target.value })} />
                      <span className="unit">sol</span>
                    </label>
                  </div>
                  <p className="hint" style={{ margin: '7px 0 0' }}>
                    in sol, e.g. 5 or 0.5
                  </p>
                </fieldset>
              </>
            )}
          </div>
        </aside>
        <div className="results">
          <div className="rhead">
            <div className="count" id="count" aria-live="polite">
              {data && total ? (
                <>
                  <b>{total}</b> {total === 1 ? 'listing' : 'listings'}
                  {s.q ? <> matching “{s.q}”</> : null}
                </>
              ) : null}
            </div>
            <label className="ctl">
              sort
              <select id="sort" value={s.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="sort">
                <optgroup label="fees earned · last 30 days">
                  <option value="earned:desc">fees earned: high to low</option>
                  <option value="earned:asc">fees earned: low to high</option>
                </optgroup>
                <optgroup label="highest bid">
                  <option value="bid:desc">highest bid: high to low</option>
                  <option value="bid:asc">highest bid: low to high</option>
                </optgroup>
                <optgroup label="bids">
                  <option value="bids:desc">most bids</option>
                  <option value="bids:asc">fewest bids</option>
                </optgroup>
                <optgroup label="locks">
                  <option value="unlock:asc">unlocks soonest</option>
                  <option value="unlock:desc">unlocks latest</option>
                </optgroup>
                <optgroup label="listed">
                  <option value="new:asc">newest first</option>
                  <option value="new:desc">oldest first</option>
                </optgroup>
              </select>
            </label>
          </div>
          <div className="active" id="active">
            {chips.map((c) => (
              <button key={c.key} type="button" className="achip" aria-label={`remove filter: ${c.label}`} onClick={() => set(c.key === 'earned' ? { emin: '', emax: '' } : ({ [c.key]: '' } as Partial<UrlState>))}>
                {c.label}
              </button>
            ))}
            {chips.length > 1 ? (
              <button type="button" className="aclear" onClick={clearAll}>
                clear all
              </button>
            ) : null}
          </div>
          {error && !data ? (
            <div className="empty">
              <b>listings could not load.</b>please try again in a moment.
            </div>
          ) : !data ? (
            <div className="grid" aria-busy="true">
              {Array.from({ length: 12 }, (_, i) => (
                <CardSkeleton key={i} />
              ))}
            </div>
          ) : data.items.length ? (
            <div className="grid" data-testid="grid">
              {data.items.map((l) => (
                <ListingCard key={l.asset} l={l} now={now} />
              ))}
            </div>
          ) : (
            <div className="empty">
              <b>no listings match.</b>try a different name or mint, or reset your filters.
              <div style={{ marginTop: 16 }}>
                <button className="btn" type="button" onClick={() => set({ type: '', stage: '', emin: '', emax: '', q: '' })}>
                  clear search and filter
                </button>
              </div>
            </div>
          )}
          {data ? (
            <Pagination
              page={s.page}
              total={total}
              onPage={(p) => {
                set({ page: p }, true);
                top.current?.scrollIntoView({ block: 'start' });
              }}
            />
          ) : null}
        </div>
      </div>
      <p className="hint" style={{ margin: '22px 0 0' }}>
        fees earned = on-chain creator fees paid out by this share over the last 30 days. past fees do not promise future fees.
      </p>
    </div>
  );
}

function Facet({ group, value, label, checked, n, onPick }: { group: string; value: string; label: string; checked: boolean; n?: number; onPick: () => void }) {
  return (
    <label className={`opt${n === 0 ? ' zero' : ''}`}>
      <input type="radio" name={`f-${group}`} value={value} checked={checked} onChange={onPick} />
      <span className="dot"></span>
      <span className="ol">{label}</span>
      {n != null ? <span className="n">{n}</span> : null}
    </label>
  );
}
