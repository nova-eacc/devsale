export const usd = (x: number | null | undefined): string => {
  if (x == null) return '—';
  const abs = Math.abs(x);
  const digits = abs >= 100 || Number.isInteger(x) ? 0 : 2;
  return '$' + x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

/** A dollar estimate shown beside a SOL figure: "≈ $2,480". Empty when no price is known. */
export const approxUsd = (x: number | null | undefined): string => (x == null ? '' : '≈ ' + usd(x));

export const tokens = (x: number): string =>
  x >= 1e9 ? (x / 1e9).toFixed(2) + 'b' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'm' : x >= 1e3 ? (x / 1e3).toFixed(1) + 'k' : '' + Math.round(x);

export const inDays = (d: number): string =>
  d < 60 ? Math.max(0, d) + 'd' : d < 730 ? Math.round(d / 30) + 'mo' : Math.round(d / 365) + 'y';

export const listedAgo = (hours: number): string =>
  hours < 1 ? 'listed now' : hours < 24 ? `listed ${hours}h ago` : `listed ${Math.floor(hours / 24)}d ago`;

export function timeAgo(unixSeconds: number, nowMs = Date.now()): string {
  const s = Math.max(0, Math.floor(nowMs / 1000 - unixSeconds));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}

export const shortAddr = (a: string, head = 4, tail = 4): string =>
  a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;

export const pctFromBps = (bps: number): string => {
  const p = bps / 100;
  return (p < 0.1 ? String(+p.toFixed(3)) : p.toFixed(2)) + '%';
};

/** SOL from lamports, the site's main unit: "12.35 sol", "0.004 sol". */
export const sol = (lamports: bigint | string | number): string => {
  const v = Number(lamports) / 1e9;
  const digits = v >= 100 ? 1 : v >= 1 ? 2 : v >= 0.01 ? 3 : v > 0 ? 4 : 0;
  return v.toLocaleString('en-US', { maximumFractionDigits: digits }) + ' sol';
};

/** SOL for tight spots such as the hero stats: "1.2k sol", "3.45m sol". */
export const solShort = (lamports: bigint | string | number): string => {
  const v = Number(lamports) / 1e9;
  if (v >= 1e6) return +(v / 1e6).toFixed(2) + 'm sol';
  if (v >= 1e4) return +(v / 1e3).toFixed(1) + 'k sol';
  return sol(lamports);
};

/** A plain SOL number for a filter chip: 5, 1.5, 1200. */
export const solChip = (x: number): string => (x >= 1e4 ? +(x / 1e3).toFixed(1) + 'k' : String(+x.toFixed(4)));

export const dateLabel = (unixSeconds: number): string =>
  new Date(unixSeconds * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
