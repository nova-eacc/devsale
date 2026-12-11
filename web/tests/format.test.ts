import { describe, expect, it } from 'vitest';
import { parseSharePct, parseSol, parseSolNumber } from '@/lib/amount';
import { approxUsd, inDays, listedAgo, pctFromBps, shortAddr, sol, solChip, solShort, timeAgo, tokens, usd } from '@/lib/format';
import { lamportsToSolString, lamportsToUsd, split } from '@/lib/units';
import { ordinal } from '@/lib/ordinal';

describe('parseSol', () => {
  const lam = (t: string) => {
    const r = parseSol(t);
    return r && r.ok ? r.lamports : r;
  };
  it('reads sol into exact lamports', () => {
    expect(lam('1')).toBe(1_000_000_000n);
    expect(lam('2.5')).toBe(2_500_000_000n);
    expect(lam('.75')).toBe(750_000_000n);
    expect(lam('0.000000001')).toBe(1n);
    expect(lam('0.1')).toBe(100_000_000n);
    expect(lam(' 12.5 sol ')).toBe(12_500_000_000n);
  });
  it('reads a lone comma as a decimal point and groups of three as thousands', () => {
    expect(lam('1,5')).toBe(1_500_000_000n);
    expect(lam('12,25')).toBe(12_250_000_000n);
    expect(lam('1,000')).toBe(1_000_000_000_000n);
    expect(lam('1,000.5')).toBe(1_000_500_000_000n);
  });
  it('returns null for empty and a reason for the rest', () => {
    expect(parseSol('')).toBeNull();
    expect(parseSol('  ')).toBeNull();
    for (const bad of ['abc', '5k', '-5', '1.2.3', '.', '$5']) expect(parseSol(bad)).toEqual({ ok: false, reason: 'bad' });
    expect(parseSol('0.0000000001')).toEqual({ ok: false, reason: 'decimals' });
  });
  it('gives filter boxes a number of sol', () => {
    expect(parseSolNumber('5')).toBe(5);
    expect(parseSolNumber('0,5')).toBe(0.5);
    expect(parseSolNumber('')).toBeNull();
    expect(parseSolNumber('x')).toBeNaN();
  });
});

describe('parseSharePct', () => {
  it('accepts whole percents 1..100 and returns bps', () => {
    expect(parseSharePct('1')).toBe(100);
    expect(parseSharePct('37%')).toBe(3700);
    expect(parseSharePct('100')).toBe(10000);
  });
  it('rejects the rest', () => {
    for (const bad of ['', '0', '101', '12.5', 'x', '-3']) expect(parseSharePct(bad)).toBeNull();
  });
});

describe('format', () => {
  it('formats sol as the unit and dollars as an estimate', () => {
    expect(sol(12_345_000_000n)).toBe('12.35 sol');
    expect(sol('250000000000')).toBe('250 sol');
    expect(sol(4_000_000n)).toBe('0.004 sol');
    expect(sol(50_000n)).toBe('0.0001 sol');
    expect(sol(0)).toBe('0 sol');
    expect(solShort(12_340_000_000_000n)).toBe('12.3k sol');
    expect(solShort(3_450_000_000_000_000n)).toBe('3.45m sol');
    expect(solShort(9_000_000_000_000n)).toBe('9,000 sol');
    expect(solChip(5)).toBe('5');
    expect(solChip(0.5)).toBe('0.5');
    expect(solChip(12_000)).toBe('12k');
    expect(usd(10440)).toBe('$10,440');
    expect(usd(null)).toBe('—');
    expect(usd(1.86)).toBe('$1.86');
    expect(approxUsd(2480)).toBe('≈ $2,480');
    expect(approxUsd(null)).toBe('');
  });
  it('formats counts, days and rates', () => {
    expect(tokens(29_060_000)).toBe('29.06m');
    expect(tokens(1_500)).toBe('1.5k');
    expect(inDays(40)).toBe('40d');
    expect(inDays(90)).toBe('3mo');
    expect(inDays(800)).toBe('2y');
    expect(pctFromBps(21)).toBe('0.21%');
    expect(pctFromBps(1.3)).toBe('0.013%');
    expect(listedAgo(0)).toBe('listed now');
    expect(listedAgo(5)).toBe('listed 5h ago');
    expect(listedAgo(50)).toBe('listed 2d ago');
  });
  it('formats ages and addresses', () => {
    const now = 1_000_000_000_000;
    expect(timeAgo(now / 1000 - 12 * 60, now)).toBe('12 min ago');
    expect(timeAgo(now / 1000 - 2 * 3600, now)).toBe('2 h ago');
    expect(timeAgo(now / 1000 - 86400, now)).toBe('1 day ago');
    expect(timeAgo(now / 1000 - 3 * 86400, now)).toBe('3 days ago');
    expect(shortAddr('9fKwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAr2Tq')).toBe('9fKw…r2Tq');
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(2)).toBe('2nd');
    expect(ordinal(11)).toBe('11th');
    expect(ordinal(23)).toBe('23rd');
  });
});

describe('units', () => {
  it('converts lamports to dollars at a price', () => {
    expect(lamportsToUsd(1_000_000_000n, 200)).toBe(200);
    expect(lamportsToUsd('500000000', 200)).toBe(100);
  });
  it('splits 10% off the price without losing a lamport', () => {
    const { seller, fee } = split(1_234_567_891n);
    expect(fee).toBe(123_456_789n);
    expect(seller + fee).toBe(1_234_567_891n);
  });
  it('prints exact sol', () => {
    expect(lamportsToSolString(1_500_000_000n)).toBe('1.5');
    expect(lamportsToSolString(10_000_000n)).toBe('0.01');
    expect(lamportsToSolString(2_000_000_000n)).toBe('2');
  });
});
