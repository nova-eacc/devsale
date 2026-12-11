import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, LAMPORTS_PER_SOL, PublicKey, TransactionInstruction } from '@solana/web3.js';
import {
  PUMP_FEES,
  TOKEN_2022,
  creatorVault,
  feesEventAuthority,
  pumpGlobal,
  sharingConfig,
  SYSTEM,
} from '../scripts/pump.ts';
import { PROBE, disc, fixtures } from './harness.ts';
import * as ix from './ix.ts';
import { SOL, expectCustom, expectOk, launch, pdaCreatesSharingConfig, report, viaProbe } from './coin.ts';

test('fixtures', () => {
  console.log(`[fixtures] accounts fetched ${fixtures.fetchedAt} at mainnet slot ${fixtures.slot}; probe program ${PROBE.toBase58()}`);
});

test('Q1: transfer_fee_sharing_authority to our PDA (creator-owned SharingConfig)', () => {
  const c = launch();
  expectOk('create_fee_sharing_config (creator)', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]));
  const before = c.config();
  assert.ok(before.admin.equals(c.creator.publicKey));
  console.log(`[Q1] SharingConfig admin=creator version=${before.version} status=${before.status} admin_revoked=${before.adminRevoked} shareholders=${before.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)}`);
  const sc = sharingConfig(c.mint);
  const anchorKeys = [
    { pubkey: feesEventAuthority, isSigner: false, isWritable: false },
    { pubkey: PUMP_FEES, isSigner: false, isWritable: false },
    { pubkey: c.creator.publicKey, isSigner: true, isWritable: true },
    { pubkey: pumpGlobal, isSigner: false, isWritable: false },
    { pubkey: c.mint, isSigner: false, isWritable: false },
    { pubkey: sc, isSigner: false, isWritable: true },
    { pubkey: c.pda, isSigner: false, isWritable: false },
    { pubkey: SYSTEM, isSigner: false, isWritable: false },
  ];
  for (const [label, keys] of [['no accounts (as IDL)', []], ['creator+config+new_admin', anchorKeys]] as const) {
    const s = c.vm.send([new TransactionInstruction({ programId: PUMP_FEES, data: disc('transfer_fee_sharing_authority'), keys: [...keys] })], [c.creator]);
    expectCustom(`Q1 transfer_fee_sharing_authority ${label}`, s, 6023);
  }
  assert.ok(c.config().admin.equals(c.creator.publicKey));
  const r = c.vm.send([new TransactionInstruction({ programId: PUMP_FEES, data: disc('revoke_fee_sharing_authority'), keys: [] })], [c.creator]);
  expectCustom('Q1 revoke_fee_sharing_authority', r, 6023);
});

test('Q1 alt: who may create a SharingConfig, and who becomes admin', () => {
  const a = launch();
  const s1 = a.vm.send([ix.createFeeSharingConfig(a.trader.publicKey, a.mint)], [a.trader]);
  report('Q1alt create_fee_sharing_config payer=non-creator wallet', s1);
  if (s1.ok) console.log(`[Q1alt] admin after non-creator create = ${a.config().admin.toBase58()} (creator ${a.creator.publicKey.toBase58()}, payer ${a.trader.publicKey.toBase58()})`);

  const b = launch();
  const s2 = pdaCreatesSharingConfig(b);
  report('Q1alt create_fee_sharing_config payer=our PDA via CPI, creator=wallet', s2);
  if (s2.ok) console.log(`[Q1alt] admin after PDA create on wallet-creator coin = ${b.config().admin.toBase58()}`);

  const c = launch({ creatorIsPda: true });
  const s3 = pdaCreatesSharingConfig(c);
  expectOk('Q1alt create_fee_sharing_config payer=our PDA via CPI, creator=our PDA', s3);
  assert.ok(c.config().admin.equals(c.pda));
  console.log(`[Q1alt] coin launched with creator=PDA: SharingConfig admin = PDA ${c.pda.toBase58()} (owner ${PROBE.toBase58()})`);
});

for (const version of [1, 2] as const) {
  test(`Q2+Q3 (v${version}): PDA admin CPIs update_fee_shares to buyer 100% in the payment tx; second update; distribute`, () => {
    const c = launch({ creatorIsPda: true });
    expectOk('PDA creates SharingConfig', pdaCreatesSharingConfig(c));
    expectOk('pre-sale buy', c.buy());
    const vaultPre = c.vault();
    const seller = Keypair.generate().publicKey;
    c.vm.airdrop(seller, SOL);
    const sellerBefore = c.vm.lamports(seller);
    const buyerBefore = c.vm.lamports(c.buyer.publicKey);
    const pdaBefore = c.vm.lamports(c.pda);
    const price = 3n * SOL;
    const keys = version === 1 ? ix.updateFeeSharesKeys(c.pda, c.mint, [c.pda]) : ix.updateFeeSharesV2Keys(c.pda, c.mint, [c.pda]);
    const accept = viaProbe(c, Buffer.from([version]), keys, { tag: 1, buyer: c.buyer, seller, price });
    const s = c.vm.send([accept], [c.buyer]);
    expectOk(`Q2 accept v${version}`, s);
    const cfg = c.config();
    console.log(`[Q2 v${version}] after accept: admin=${cfg.admin.toBase58()} version=${cfg.version} admin_revoked=${cfg.adminRevoked} shareholders=${cfg.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)} buyer=${c.buyer.publicKey.toBase58()}`);
    console.log(`[Q2 v${version}] seller +${c.vm.lamports(seller) - sellerBefore} buyer ${c.vm.lamports(c.buyer.publicKey) - buyerBefore} pda(pre-sale shareholder) +${c.vm.lamports(c.pda) - pdaBefore} vault ${vaultPre} -> ${c.vault()}`);
    assert.equal(cfg.shareholders.length, 1);
    assert.ok(cfg.shareholders[0]!.address.equals(c.buyer.publicKey));
    assert.equal(cfg.shareholders[0]!.bps, 10_000);
    assert.equal(c.vm.lamports(seller) - sellerBefore, price);

    const again = viaProbe(c, Buffer.from([version]), version === 1 ? ix.updateFeeSharesKeys(c.pda, c.mint, [c.buyer.publicKey]) : ix.updateFeeSharesV2Keys(c.pda, c.mint, [c.buyer.publicKey]), { tag: 1, buyer: c.trader });
    expectCustom(`Q3 second update v${version} (PDA via CPI)`, c.vm.send([again], [c.trader]), 6009);

    expectOk('post-sale buy', c.buy());
    const vault = c.vault();
    const before = c.vm.lamports(c.buyer.publicKey);
    const d = c.vm.send([ix.distributeCreatorFees(c.mint, [c.buyer.publicKey])], [c.trader]);
    expectOk(`Q3 distribute_creator_fees v${version}`, d);
    const gained = c.vm.lamports(c.buyer.publicKey) - before;
    console.log(`[Q3 v${version}] vault ${vault} -> ${c.vault()}, buyer +${gained}`);
    assert.ok(gained > 0n);
  });
}

test('Q2 alt: seller wallet admin signs; our program moves SOL and CPIs update_fee_shares with the seller signature', () => {
  const c = launch();
  expectOk('create_fee_sharing_config (creator)', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]));
  expectOk('pre-sale buy', c.buy());
  const sellerBefore = c.vm.lamports(c.creator.publicKey);
  const keys = ix.updateFeeSharesKeys(c.creator.publicKey, c.mint, [c.creator.publicKey]);
  const price = 2n * SOL;
  const accept = viaProbe(c, Buffer.from([1]), keys, { tag: 1, buyer: c.buyer, seller: c.creator.publicKey, price });
  const s = c.vm.send([accept], [c.buyer, c.creator]);
  expectOk('Q2alt accept signed by buyer+seller', s);
  const cfg = c.config();
  console.log(`[Q2alt] shareholders=${cfg.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)} admin=${cfg.admin.toBase58()} seller +${c.vm.lamports(c.creator.publicKey) - sellerBefore} (price ${price} + pending fees, minus fee payer)`);
  assert.ok(cfg.shareholders[0]!.address.equals(c.buyer.publicKey));
  const again = ix.updateFeeShares(1, c.creator.publicKey, c.mint, [c.buyer.publicKey], [{ address: c.creator.publicKey, bps: 10_000 }]);
  expectCustom('Q3alt second update by the creator wallet directly', c.vm.send([again], [c.creator]), 6009);
});

test('Delist: PDA admin hands the coin back to the creator before any update', () => {
  const c = launch({ creatorIsPda: true });
  expectOk('PDA creates SharingConfig', pdaCreatesSharingConfig(c));
  const creator = c.creator.publicKey;
  const transferKeys = [
    { pubkey: feesEventAuthority, isSigner: false, isWritable: false },
    { pubkey: PUMP_FEES, isSigner: false, isWritable: false },
    { pubkey: c.pda, isSigner: true, isWritable: true },
    { pubkey: pumpGlobal, isSigner: false, isWritable: false },
    { pubkey: c.mint, isSigner: false, isWritable: false },
    { pubkey: sharingConfig(c.mint), isSigner: false, isWritable: true },
    { pubkey: creator, isSigner: false, isWritable: false },
    { pubkey: SYSTEM, isSigner: false, isWritable: false },
  ];
  expectCustom('Delist transfer_fee_sharing_authority PDA->creator via CPI', c.vm.send([viaProbe(c, disc('transfer_fee_sharing_authority'), transferKeys)], [c.trader]), 6023);
  assert.ok(c.config().admin.equals(c.pda));
  const back = ix.updateFeeShares(1, c.pda, c.mint, [c.pda], [{ address: creator, bps: 10_000 }]);
  expectOk('Delist alt: PDA sets shares to creator 100% (one-time)', c.vm.send([viaProbe(c, back.data, back.keys)], [c.trader]));
  const cfg = c.config();
  console.log(`[Delist] after: admin=${cfg.admin.toBase58()} shareholders=${cfg.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)}`);
});

test('Distribution to a fresh 0-lamport shareholder', () => {
  const cases = [
    { label: 'tiny accrual (below rent-exempt minimum)', buys: [[SOL, 2_000_000_000_000n]] },
    { label: 'normal accrual (above rent-exempt minimum)', buys: [[2n * SOL, 20_000_000_000_000n]] },
  ] as const;
  for (const k of cases) {
    const c = launch({ creatorIsPda: true });
    expectOk('PDA creates SharingConfig', pdaCreatesSharingConfig(c));
    const fresh = Keypair.generate().publicKey;
    const set = ix.updateFeeShares(1, c.pda, c.mint, [c.pda], [{ address: fresh, bps: 10_000 }]);
    expectOk('update to fresh wallet', c.vm.send([viaProbe(c, set.data, set.keys)], [c.trader]));
    assert.equal(c.vm.lamports(fresh), 0n);
    const vault0 = c.vault();
    for (const [maxSol, amount] of k.buys) expectOk('buy', c.buy(maxSol, amount));
    const vault = c.vault();
    const d = c.vm.send([ix.distributeCreatorFees(c.mint, [fresh])], [c.trader]);
    report(`0-lamport distribute ${k.label}`, d);
    assert.ok(d.ok);
    if (k.label.startsWith('tiny')) {
      assert.equal(c.vm.lamports(fresh), 0n);
      assert.ok(d.logs.some((l) => l.includes('Insufficient fees for distribution')));
    } else {
      assert.ok(c.vm.lamports(fresh) > 0n);
    }
    console.log(`[0-lamport ${k.label}] vault ${vault0} -> ${vault} (accrued ${vault - vault0}) ok=${d.ok} err=${d.err} fresh after=${c.vm.lamports(fresh)}\n  ${d.logs.filter((l) => !l.startsWith('Program return')).slice(-5).join('\n  ')}`);
  }
});

test('Sub-rent payout to a funded buyer wallet', () => {
  const c = launch({ creatorIsPda: true });
  expectOk('PDA creates SharingConfig', pdaCreatesSharingConfig(c));
  const set = ix.updateFeeShares(1, c.pda, c.mint, [c.pda], [{ address: c.buyer.publicKey, bps: 10_000 }]);
  expectOk('update to funded buyer', c.vm.send([viaProbe(c, set.data, set.keys)], [c.trader]));
  const vault0 = c.vault();
  expectOk('tiny buy', c.buy(SOL, 2_000_000_000_000n));
  const vault = c.vault();
  const before = c.vm.lamports(c.buyer.publicKey);
  const d = c.vm.send([ix.distributeCreatorFees(c.mint, [c.buyer.publicKey])], [c.trader]);
  report('funded buyer tiny distribute', d);
  console.log(`[funded tiny] vault ${vault0} -> ${vault} (accrued ${vault - vault0}) buyer +${c.vm.lamports(c.buyer.publicKey) - before} ok=${d.ok} err=${d.err}`);
  assert.ok(d.ok);
});
