import { describe, expect, it } from 'vitest';
import {
  DAY,
  HOUR,
  ammMarketCap,
  buyerRateBps,
  curveRate,
  dayKey,
  gradRate,
  lamportsToUsd,
  selectTier,
  shareOf,
  windows,
} from '../src/fees.js';
import { curveFeeBps } from '../src/coinstate.js';
import { AMM_EVENTS, decodeFeeConfig, extractEvents } from '../src/programs.js';
import { accountFixture, txFixtures } from './helpers.js';

const SOL = 1_000_000_000n;
const amm = decodeFeeConfig(accountFixture('accounts.json', 'ammFeeConfig')!.data)!;
const pump = decodeFeeConfig(accountFixture('accounts.json', 'pumpFeeConfig')!.data)!;

describe('PumpSwap tier selection on the recorded mainnet fee config', () => {
  it('uses the creator tier below 420 SOL and the next tier at 420 SOL', () => {
    expect(selectTier(amm.tiers, 0n)!.tier.creatorFeeBps).toBe(30n);
    expect(selectTier(amm.tiers, 410n * SOL)!.tier.creatorFeeBps).toBe(30n);
    expect(selectTier(amm.tiers, 420n * SOL - 1n)!.index).toBe(0);
    expect(selectTier(amm.tiers, 420n * SOL)!.tier.creatorFeeBps).toBe(95n);
    expect(selectTier(amm.tiers, 420n * SOL)!.index).toBe(1);
  });

  it('steps down to 5 bps in the last tier', () => {
    const last = selectTier(amm.tiers, 10_000_000n * SOL)!;
    expect(last.index).toBe(amm.tiers.length - 1);
    expect(last.tier.creatorFeeBps).toBe(5n);
    expect(last.tier.marketCapLamportsThreshold).toBe(98_240n * SOL);
  });

  it('every tier is chosen at exactly its own threshold', () => {
    amm.tiers.forEach((t, i) => expect(selectTier(amm.tiers, t.marketCapLamportsThreshold)!.index).toBe(i));
  });

  it('returns null for an empty tier list', () => {
    expect(selectTier([], 1n)).toBeNull();
  });
});

describe('market cap includes the virtual quote reserves (round 2 finding)', () => {
  it('matches the LiteSVM measurements: 410.78 and 418.84 SOL stay at 30 bps, 427.14 SOL moves to 95', () => {
    const supply = 1_000_000_000_000_000n;
    const base = 100_000_000_000_000n;
    const mcap = (quote: bigint, virt: bigint) => ammMarketCap(base, quote, virt, supply);
    expect(mcap(41_078_000_000n, 0n)).toBe(410_780_000_000n);
    expect(selectTier(amm.tiers, mcap(41_078_000_000n, 0n))!.tier.creatorFeeBps).toBe(30n);
    expect(selectTier(amm.tiers, mcap(40_000_000_000n, 1_884_000_000n))!.tier.creatorFeeBps).toBe(30n);
    expect(selectTier(amm.tiers, mcap(40_000_000_000n, 2_714_000_000n))!.tier.creatorFeeBps).toBe(95n);
    expect(selectTier(amm.tiers, mcap(40_000_000_000n, 0n))!.tier.creatorFeeBps).toBe(30n);
  });

  it('is zero for an empty pool', () => {
    expect(ammMarketCap(0n, 5n, 5n, 10n)).toBe(0n);
    expect(ammMarketCap(10n, 0n, 0n, 10n)).toBe(0n);
  });

  it('builds the graduated rate with its tier index', () => {
    const r = gradRate(amm, 500n * SOL);
    expect(r).toMatchObject({ stage: 'grad', creatorFeeBps: 95, tierIndex: 1, marketCapLamports: 500n * SOL });
  });
});

describe('tier selection reproduces the creator bps charged in recorded PumpSwap trades', () => {
  const events = txFixtures().amm.flatMap((tx) => extractEvents(tx, [AMM_EVENTS]));

  it('picks the charged tier from the reserves in the event, virtual quote included', () => {
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) {
      const d = e.data;
      const mcap = ammMarketCap(d.pool_base_token_reserves, d.pool_quote_token_reserves, d.virtual_quote_reserves, d.base_supply);
      expect(selectTier(amm.tiers, mcap)!.tier.creatorFeeBps).toBe(d.coin_creator_fee_basis_points);
    }
  });

  it('would be wrong without the virtual quote reserves in at least one recorded trade', () => {
    const wrong = events.filter((e) => {
      const d = e.data;
      return selectTier(amm.tiers, ammMarketCap(d.pool_base_token_reserves, d.pool_quote_token_reserves, 0n, d.base_supply))!.tier.creatorFeeBps !== d.coin_creator_fee_basis_points;
    });
    expect(wrong.length).toBeGreaterThan(0);
  });
});

describe('bonding curve rate', () => {
  it('is flat 30 bps from the pump fee config', () => {
    expect(curveRate(curveFeeBps(pump))).toMatchObject({ stage: 'curve', creatorFeeBps: 30, tierIndex: null });
  });
  it('falls back to the first tier when no flat fee is set', () => {
    expect(curveFeeBps({ ...pump, flatCreatorFeeBps: 0n }).flatCreatorFeeBps).toBe(pump.tiers[0]!.creatorFeeBps);
  });
});

describe('share and rate math', () => {
  it('applies the sold share to lamports, flooring', () => {
    expect(shareOf(1_000_001n, 7000)).toBe(700_000n);
    expect(shareOf(123n, 10_000)).toBe(123n);
    expect(shareOf(123n, 0)).toBe(0n);
  });

  it('the buyer rate is the creator rate times the share', () => {
    expect(buyerRateBps(95, 7000)).toBe(66.5);
    expect(buyerRateBps(30, 10_000)).toBe(30);
    expect(buyerRateBps(30, 3333)).toBeCloseTo(9.999, 6);
  });

  it('converts lamports to USD at two decimals', () => {
    expect(lamportsToUsd(1_500_000_000n, 60)).toBe(90);
    expect(lamportsToUsd(1n, 60)).toBe(0);
  });
});

describe('fee windows', () => {
  const now = Date.UTC(2026, 11, 9, 12, 30) / 1000;
  const hour = (ts: number) => Math.floor(ts / HOUR);

  it('builds 30 daily buckets ending today, oldest first, zero filled', () => {
    const w = windows([], 0n, now);
    expect(w.history).toHaveLength(30);
    expect(w.history[29]!.day).toBe('2026-12-09');
    expect(w.history[0]!.day).toBe('2026-11-10');
    expect(w.history.every((h) => h.fee === 0n)).toBe(true);
  });

  it('sums hours into the right UTC day, 24h and 30d windows', () => {
    const rows = [
      { hour: hour(now), fee: 5n },
      { hour: hour(now - 3 * HOUR), fee: 7n },
      { hour: hour(now - 23 * HOUR), fee: 11n },
      { hour: hour(now - 25 * HOUR), fee: 13n },
      { hour: hour(now - 10 * DAY), fee: 17n },
      { hour: hour(now - 29 * DAY), fee: 19n },
      { hour: hour(now - 31 * DAY), fee: 23n },
    ];
    const w = windows(rows, 1000n, now);
    expect(w.d1).toBe(5n + 7n + 11n);
    expect(w.d30).toBe(5n + 7n + 11n + 13n + 17n + 19n);
    expect(w.all).toBe(1000n);
    expect(w.history[29]!.fee).toBe(5n + 7n);
    expect(w.history.find((h) => h.day === dayKey(now - 10 * DAY))!.fee).toBe(17n);
  });
});
