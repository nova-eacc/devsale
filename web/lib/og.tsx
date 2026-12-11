import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { colorFor } from '@/components/avatar';
import type { ListingDetail } from './api/types';
import { inDays, pctFromBps, sol, tokens, usd as fmtUsd } from './format';
import { cleanSymbol, loadListing } from './seo';

/** Share cards: 1200×630, the size X, Telegram, Discord and Facebook all crop well. */
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_TYPE = 'image/png';

const C = { bg: '#07090f', panel: '#0b0f17', line: '#1b2333', border: '#28344a', text: '#eef2f8', muted: '#9aa5ba', dim: '#748096', green: '#22e08a', greenBg: '#0a1f15', greenBorder: '#103d29' };

let fonts: Promise<{ name: string; data: Buffer; weight: 500 | 700; style: 'normal' }[]> | null = null;
const loadFonts = () =>
  (fonts ??= Promise.all(
    ([500, 700] as const).map(async (weight) => ({
      name: 'IBM Plex Mono',
      data: await readFile(join(process.cwd(), 'assets/fonts', `ibm-plex-mono-latin-${weight}-normal.woff`)),
      weight,
      style: 'normal' as const,
    })),
  ));

/** Cards change with every bid; social sites cache their own copy anyway. */
const HEADERS = { 'cache-control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=600' };

async function render(node: React.ReactElement) {
  return new ImageResponse(node, { ...OG_SIZE, fonts: await loadFonts(), headers: HEADERS });
}

function Mark({ size }: { size: number }) {
  const ring = Math.max(3, Math.round(size * 0.05));
  return (
    <div style={{ width: size, height: size, borderRadius: size, background: '#091112', border: `${ring}px solid ${C.green}`, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
      <div style={{ display: 'flex', color: C.green, fontSize: size * 0.52, fontWeight: 700, marginLeft: -size * 0.12, marginTop: -size * 0.04 }}>$</div>
      <div style={{ position: 'absolute', left: size * 0.6, top: size * 0.58, width: size * 0.18, height: size * 0.07, borderRadius: 2, background: C.text }} />
    </div>
  );
}

function Brand() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
        <Mark size={64} />
        <div style={{ display: 'flex', fontSize: 40, fontWeight: 700, color: C.text, letterSpacing: -1 }}>
          <span>dev</span>
          <span style={{ color: C.green }}>sale</span>
        </div>
      </div>
      <div style={{ display: 'flex', fontSize: 22, color: C.muted, border: `1px solid ${C.border}`, background: C.panel, padding: '8px 16px', borderRadius: 4 }}>devsale.fun</div>
    </div>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: C.bg, padding: '54px 64px', fontFamily: 'IBM Plex Mono', color: C.text, borderTop: `4px solid ${C.green}` }}>
      {children}
    </div>
  );
}

function Stat({ label, value, sub, green }: { label: string; value: string; sub?: string; green?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, border: `2px solid ${green ? C.greenBorder : C.line}`, background: green ? C.greenBg : C.panel, borderRadius: 6, padding: '22px 26px', gap: 6 }}>
      <div style={{ display: 'flex', fontSize: 22, color: C.dim }}>{label}</div>
      <div style={{ display: 'flex', fontSize: 46, fontWeight: 700, color: green ? C.green : C.text, letterSpacing: -1 }}>{value}</div>
      <div style={{ display: 'flex', fontSize: 22, color: C.dim, height: 28 }}>{sub ?? ''}</div>
    </div>
  );
}

const HEADLINE: [string, boolean][] = [['buy', false], ['and', false], ['sell', false], ['creator', true], ['fees', true], ['and', false], ['token', true], ['locks', true]];

/** The site card: the hero line of the home page. */
export function siteImage() {
  return render(
    <Frame>
      <Brand />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 26, fontSize: 68, fontWeight: 700, lineHeight: 1.12, letterSpacing: -2, maxWidth: 1000 }}>
          {/* One box per word, so a line never starts with a space. */}
          {HEADLINE.map(([word, green], i) => (
            <span key={i} style={{ color: green ? C.green : C.text }}>{word}</span>
          ))}
          <span style={{ marginLeft: -26 }}>.</span>
        </div>
        <div style={{ display: 'flex', fontSize: 28, color: C.muted, maxWidth: 980, lineHeight: 1.4 }}>
          pump.fun devs sell their creator fees and streamflow locks. anyone bids in sol; the seller picks a bid and it settles in one transaction.
        </div>
      </div>
      <div style={{ display: 'flex', fontSize: 24, color: C.dim }}>open source · verified build · bids are withdrawable any time</div>
    </Frame>,
  );
}

function listingCard(d: ListingDetail) {
  const l = d.listing;
  const sym = cleanSymbol(l.symbol, l.asset);
  // The card font has no "≈" glyph, and a missing glyph makes the renderer fetch a font over the network.
  const sub = (usd: number | null) => (usd == null ? undefined : `~${fmtUsd(usd)}`);
  const bid = l.highestBid
    ? { value: sol(l.highestBid.lamports), sub: `${sub(l.highestBid.usd) ?? ''}${l.bidCount ? ` · ${l.bidCount} ${l.bidCount === 1 ? 'bid' : 'bids'}` : ''}`.replace(/^ · /, '') }
    : { value: 'no bids', sub: 'be the first' };
  const isLock = l.kind === 'lock';
  // Plex Mono glyphs are 0.6em wide; the title row has about 900px beside the avatar.
  const titleSize = Math.min(88, Math.floor(900 / ((sym.length + 1 + (isLock ? 5 : 0)) * 0.6)));
  const line = isLock
    ? `streamflow lock${d.lock ? ` · ${tokens(d.lock.tokens)} tokens` : ''}`
    : `creator fees · ${+(l.shareBps / 100).toFixed(2)}% share · ${l.stage === 'grad' ? 'graduated' : 'bonding curve'}`;
  const now = Math.floor(Date.now() / 1000);
  const stats = isLock
    ? [
        { label: 'worth now', value: d.lock && d.lock.worth.lamports !== '0' ? sol(d.lock.worth.lamports) : '—', sub: d.lock ? sub(d.lock.worth.usd) : undefined },
        { label: 'unlocks in', value: d.lock ? inDays(Math.max(0, Math.round((d.lock.unlockAt - now) / 86400))) : '—', green: true },
        { label: 'highest bid', ...bid },
      ]
    : [
        { label: 'earned · 30 days', value: l.earned30d ? sol(l.earned30d.lamports) : '—', sub: l.earned30d ? sub(l.earned30d.usd) : undefined },
        { label: 'fee per trade', value: l.ratePerTradeBps != null ? pctFromBps(l.ratePerTradeBps) : '—', green: true },
        { label: 'highest bid', ...bid },
      ];
  return (
    <Frame>
      <Brand />
      <div style={{ display: 'flex', alignItems: 'center', gap: 30 }}>
        <div style={{ width: 128, height: 128, borderRadius: 128, background: colorFor(l.symbol), color: C.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 44, fontWeight: 700 }}>
          {sym.slice(0, 2).toUpperCase()}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', fontSize: titleSize, fontWeight: 700, letterSpacing: -3, lineHeight: 1 }}>
            ${sym}
            {isLock ? <span style={{ color: C.muted }}>&nbsp;lock</span> : null}
          </div>
          <div style={{ display: 'flex', fontSize: 28, color: C.muted }}>{line}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 18 }}>
        {stats.map((s) => (
          <Stat key={s.label} {...s} />
        ))}
      </div>
    </Frame>
  );
}

/** A listing's card; a closed or unreadable listing falls back to the site card. */
export async function listingImage(asset: string) {
  const d = await loadListing(asset);
  return d ? render(listingCard(d)) : siteImage();
}
