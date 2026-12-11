/** Lamports in one SOL, as digits after the decimal point. */
const DECIMALS = 9;

export type SolInput = { ok: true; lamports: bigint } | { ok: false; reason: 'bad' | 'decimals' };

/**
 * Parses an amount of SOL typed by a person into exact lamports, without floating point.
 * Accepts "1.5", "1,5", "0.25 sol", "1,000.5" and "1 000". A lone comma is a decimal point;
 * commas in groups of three are thousands separators. Returns null for empty input.
 */
export function parseSol(input: string): SolInput | null {
  let t = String(input).trim().toLowerCase().replace(/\s*(sol|◎)$/, '').replace(/[\s_]/g, '');
  if (!t) return null;
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) t = t.replace(/,/g, '');
  else if (/^\d*,\d*$/.test(t)) t = t.replace(',', '.');
  const m = t.match(/^(\d*)(?:\.(\d*))?$/);
  if (!m || (!m[1] && !m[2])) return { ok: false, reason: 'bad' };
  const frac = m[2] ?? '';
  if (frac.length > DECIMALS) return { ok: false, reason: 'decimals' };
  const lamports = BigInt(m[1] || '0') * 10n ** BigInt(DECIMALS) + BigInt(frac.padEnd(DECIMALS, '0') || '0');
  return { ok: true, lamports };
}

/** A SOL amount for a filter box: a number of SOL, null when empty, NaN when not an amount. */
export function parseSolNumber(input: string): number | null {
  const r = parseSol(input);
  if (r === null) return null;
  return r.ok ? Number(r.lamports) / 1e9 : Number.NaN;
}

/** Parses a share in percent ("1".."100"); returns basis points or null when not a whole percent in range. */
export function parseSharePct(input: string): number | null {
  const t = input.trim().replace(/%$/, '');
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 100 ? n * 100 : null;
}
