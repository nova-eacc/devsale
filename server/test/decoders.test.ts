import { describe, expect, it } from 'vitest';
import { b58decode, b58encode, isPubkey } from '../src/base58.js';
import { feeSamples } from '../src/fees.js';
import { parseMint } from '../src/mint.js';
import {
  AMM_EVENTS,
  PUMP_EVENTS,
  bondingCurveAddress,
  canonicalPoolAddress,
  decodeBondingCurve,
  decodeFeeConfig,
  decodePool,
  decodeSharingConfig,
  extractEvents,
  sharingConfigAddress,
} from '../src/programs.js';
import { CONTRACT_SIZE, OFFSET, RECIPIENT_OFFSET, decodeLock, lockReason } from '../src/streamflow.js';
import { accountFixture, fixture, rawAccount, txFixtures } from './helpers.js';

describe('base58', () => {
  it('round-trips and validates', () => {
    const k = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
    expect(b58encode(b58decode(k))).toBe(k);
    expect(b58encode(Buffer.from([0, 0, 1]))).toBe('112');
    expect(isPubkey(k)).toBe(true);
    expect(isPubkey('nope')).toBe(false);
    expect(isPubkey('0'.repeat(44))).toBe(false);
  });
});

describe('pump TradeEvent from recorded mainnet transactions (v1 transactions)', () => {
  const { curve } = txFixtures();

  it('decodes one TradeEvent per transaction with the creator fee', () => {
    for (const tx of curve) {
      const events = extractEvents(tx, [PUMP_EVENTS]);
      expect(events).toHaveLength(1);
      const e = events[0]!.data;
      expect(e.creator_fee).toBeGreaterThan(0n);
      expect(e.creator_fee_basis_points).toBe(30n);
      const expected = ((e.sol_amount as bigint) * 30n) / 10_000n;
      expect(e.creator_fee as bigint).toBeGreaterThanOrEqual(expected - 1n);
      expect(e.creator_fee as bigint).toBeLessThanOrEqual(expected + 1n);
      expect(e.mint).toMatch(/pump$/);
    }
  });

  it('turns events into fee samples keyed by mint, ignoring other quote assets', () => {
    const tx = curve[0]!;
    const samples = feeSamples(extractEvents(tx, [PUMP_EVENTS]), tx.blockTime);
    expect(samples).toHaveLength(1);
    expect(samples[0]!.source).toBe('curve');
    expect(samples[0]!.key).toBe(extractEvents(tx, [PUMP_EVENTS])[0]!.data.mint);
    const other = extractEvents(tx, [PUMP_EVENTS]).map((e) => ({ ...e, data: { ...e.data, quote_mint: 'So11111111111111111111111111111111111111113' } }));
    expect(feeSamples(other, null)).toHaveLength(0);
  });

  it('does not double count when logs and inner instructions both carry the event, and reads logs alone', () => {
    const tx = structuredClone(curve[0]!);
    const ix = tx.meta!.innerInstructions!.flatMap((i) => i.instructions).find((i) => b58decode(i.data).subarray(0, 8).toString('hex') === 'e445a52e51cb9a1d')!;
    const raw = b58decode(ix.data);
    const line = `Program data: ${raw.subarray(8).toString('base64')}`;
    const both = { ...tx, meta: { ...tx.meta!, logMessages: [...(tx.meta!.logMessages ?? []), line] } };
    expect(extractEvents(both, [PUMP_EVENTS])).toHaveLength(1);
    const logsOnly = { ...both, meta: { ...both.meta, innerInstructions: [] } };
    const events = extractEvents(logsOnly, [PUMP_EVENTS]);
    expect(events).toHaveLength(1);
    expect(events[0]!.data.creator_fee).toBe(extractEvents(tx, [PUMP_EVENTS])[0]!.data.creator_fee);
  });

  it('skips failed transactions', () => {
    const tx = structuredClone(curve[0]!);
    tx.meta!.err = { InstructionError: [0, 'Custom'] };
    expect(extractEvents(tx, [PUMP_EVENTS])).toHaveLength(0);
  });
});

describe('pump_amm Buy/Sell events from recorded transactions (v1 and legacy)', () => {
  const { amm } = txFixtures();
  it('decodes coin_creator_fee and the pool', () => {
    expect(amm.some((t) => (t as { version?: unknown }).version === 'legacy')).toBe(true);
    for (const tx of amm) {
      const events = extractEvents(tx, [AMM_EVENTS]);
      expect(events.length).toBeGreaterThan(0);
      const s = feeSamples(events, tx.blockTime);
      expect(s[0]!.source).toBe('amm');
      expect(s[0]!.creatorFee).toBeGreaterThan(0n);
      expect(events[0]!.data.pool).toBe(s[0]!.key);
      for (const e of events) {
        const quote = (e.data.quote_amount_in ?? e.data.quote_amount_out_without_lp_fee) as bigint;
        const expected = (quote * (e.data.coin_creator_fee_basis_points as bigint)) / 10_000n;
        const diff = expected > e.data.coin_creator_fee ? expected - e.data.coin_creator_fee : e.data.coin_creator_fee - expected;
        expect(diff).toBeLessThanOrEqual(quote / 1000n + 2n);
      }
    }
  });
});

describe('account decoders on mainnet fixtures', () => {
  const acc = (k: string) => accountFixture('accounts.json', k)!;

  it('BondingCurve: layout, creator offset and PDA derivation', () => {
    const wanted = fixture('accounts.json').wanted as Record<string, string>;
    const curve = decodeBondingCurve(acc('curve').data)!;
    expect(bondingCurveAddress(wanted.curveMint!)).toBe(wanted.curve);
    expect(curve.complete).toBe(false);
    expect(curve.tokenTotalSupply).toBe(1_000_000_000_000_000n);
    expect(acc('curve').data.subarray(49, 81).equals(b58decode(curve.creator))).toBe(true);
    const grad = decodeBondingCurve(acc('gradCurve').data)!;
    expect(grad.complete).toBe(true);
    expect(grad.quoteMint).toBeNull();
  });

  it('Pool: canonical pool derivation matches the pool the events name', () => {
    const wanted = fixture('accounts.json').wanted as Record<string, string>;
    expect(canonicalPoolAddress(wanted.gradMint!)).toBe(wanted.pool);
    const pool = decodePool(acc('pool').data)!;
    expect(pool.baseMint).toBe(wanted.gradMint);
    expect(pool.quoteMint).toBe('So11111111111111111111111111111111111111112');
    expect(pool.poolBaseTokenAccount).toBe(wanted.poolBase);
    expect(pool.virtualQuoteReserves).toBeGreaterThan(0n);
  });

  it('SharingConfig: open and revoked configs', () => {
    const configs = fixture('sharing.json').accounts as { address: string; lamports: number; owner: string; data: string }[];
    const decoded = configs.map((c) => decodeSharingConfig(rawAccount(c).data)!);
    expect(decoded[0]!.adminRevoked).toBe(false);
    expect(decoded[2]!.adminRevoked).toBe(true);
    expect(rawAccount(configs[2]!).data[75]).toBe(1);
    expect(rawAccount(configs[0]!).data[75]).toBe(0);
    expect(decoded[0]!.shareholders[0]!.shareBps).toBe(10000);
    expect(sharingConfigAddress(decoded[0]!.mint)).toBe(configs[0]!.address);
  });

  it('FeeConfig: PumpSwap has 25 tiers ascending from market cap 0', () => {
    const amm = decodeFeeConfig(acc('ammFeeConfig').data)!;
    expect(amm.tiers).toHaveLength(25);
    expect(amm.tiers[0]!.marketCapLamportsThreshold).toBe(0n);
    expect(amm.tiers[1]!.marketCapLamportsThreshold).toBe(420_000_000_000n);
    const t = amm.tiers.map((x) => x.marketCapLamportsThreshold);
    expect([...t].sort((a, b) => (a < b ? -1 : 1))).toEqual(t);
    const pump = decodeFeeConfig(acc('pumpFeeConfig').data)!;
    expect(pump.flatCreatorFeeBps).toBe(30n);
  });

  it('Token-2022 mint metadata', () => {
    const { accounts } = fixture('mints.json');
    const info = parseMint(accounts.curveMint.owner, rawAccount(accounts.curveMint).data)!;
    expect(info.program).toBe('token-2022');
    expect(info.decimals).toBe(6);
    expect(info.supply).toBeGreaterThan(0n);
    expect(info.name).toBeTruthy();
    expect(info.symbol).toBeTruthy();
    expect(info.uri).toMatch(/^https?:\/\//);
  });
});

describe('Streamflow contract decoding', () => {
  const { contracts, mints } = fixture('locks.json') as {
    contracts: { address: string; lamports: number; owner: string; data: string }[];
    mints: { address: string; lamports: number; owner: string; data: string }[];
  };
  const decoded = contracts.map((c) => decodeLock(rawAccount(c).data)!);

  it('uses the verified offsets', () => {
    expect(OFFSET.recipient).toBe(RECIPIENT_OFFSET);
    expect(OFFSET.sender).toBe(49);
    expect(OFFSET.mint).toBe(177);
    expect(OFFSET.cancelable_by_sender).toBe(457);
    expect(OFFSET.transferable_by_recipient).toBe(461);
    expect(OFFSET.pausable).toBe(539);
    expect(OFFSET.can_update_rate).toBe(540);
    expect(OFFSET.closed).toBe(671);
    for (const c of contracts) {
      const data = rawAccount(c).data;
      expect(data.length).toBe(CONTRACT_SIZE);
      expect(b58encode(data.subarray(113, 145))).toBe(decodeLock(data)!.recipient);
    }
  });

  it('applies the listable rule', () => {
    const owner = (i: number) => mints[i]!.owner;
    expect(decoded[0]!.automaticWithdrawal).toBe(true);
    expect(lockReason(decoded[0]!, owner(0), new Set(), contracts[0]!.address)).toBe('auto_withdraw');
    expect(lockReason({ ...decoded[0]!, automaticWithdrawal: false }, owner(0), new Set(), contracts[0]!.address)).toBe('listable');
    expect(lockReason(decoded[1]!, owner(1), new Set(), contracts[1]!.address)).toBe('token_2022');
    expect(lockReason(decoded[2]!, owner(2), new Set(), contracts[2]!.address)).toBe('sender_can_cancel');
    expect(lockReason(decoded[0]!, owner(0), new Set([contracts[0]!.address]), contracts[0]!.address)).toBe('already_listed');
  });

  it('rejects each blocking flag', () => {
    const base = { ...decoded[0]!, automaticWithdrawal: false };
    const tokenProgram = mints[0]!.owner;
    const reason = (patch: Partial<typeof base>) => lockReason({ ...base, ...patch }, tokenProgram, new Set(), 'x');
    expect(reason({})).toBe('listable');
    expect(reason({ automaticWithdrawal: true })).toBe('auto_withdraw');
    expect(reason({ isPda: true })).toBe('pda_lock');
    expect(reason({ transferableByRecipient: false })).toBe('not_transferable');
    expect(reason({ transferableBySender: true })).toBe('sender_can_transfer');
    expect(reason({ pausable: true })).toBe('pausable');
    expect(reason({ canUpdateRate: true })).toBe('rate_updatable');
    expect(reason({ closed: true })).toBe('closed');
    expect(reason({ withdrawn: base.deposited })).toBe('nothing_locked');
    expect(lockReason(base, null, new Set(), 'x')).toBe('unknown_mint');
  });

  it('refuses accounts of the wrong size', () => {
    expect(decodeLock(Buffer.alloc(100))).toBeNull();
  });
});
