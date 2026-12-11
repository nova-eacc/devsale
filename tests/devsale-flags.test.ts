import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js';
import {
  PUMP,
  PUMP_FEES,
  SYSTEM,
  TOKEN_2022,
  WSOL,
  ata,
  bondingCurve,
  creatorVault,
  pumpEventAuthority,
  pumpFeeConfig,
  pumpGlobal,
  sharingConfig,
  userVolumeAccumulator,
} from '../scripts/pump.ts';
import { canonicalPool } from './amm.ts';
import { type Coin, SOL, expectCustom, expectOk } from './coin.ts';
import { Vm, disc, u64 } from './harness.ts';
import * as ix from './ix.ts';
import { acceptFeeBid, addDevsale, errorCode, listFee, listingOf, placeBid } from './devsale/program.ts';
import { createConfig, curveOf, expectAnchor, feeCoin, graduate, patchByte, poolOf } from './devsale/world.ts';

const PRICE = 2n * SOL;
const CURVE_IS_CASHBACK_COIN = 82;
const CURVE_QUOTE_MINT = 83;
const CURVE_CAN_EDIT_CREATOR_FEE = 123;
const POOL_IS_CASHBACK_COIN = 244;
const POOL_CAN_EDIT_CREATOR_FEE = 269;
const CONFIG_STATUS = 10;
const PAUSED = 0;

const list = (c: Coin, seller = c.creator) => c.vm.send([listFee(seller.publicKey, c.mint, 10_000)], [seller]);
const accept = (c: Coin) =>
  c.vm.send(
    [acceptFeeBid({ seller: c.creator.publicKey, bidder: c.buyer.publicKey, mint: c.mint, minAmount: PRICE, currentShareholders: [c.creator.publicKey] })],
    [c.trader, c.creator],
  );

function listedWithBid(prepare?: (c: Coin) => void) {
  const c = feeCoin();
  prepare?.(c);
  expectOk('list_fee', list(c));
  expectOk('place_bid', c.vm.send([placeBid(c.buyer.publicKey, c.mint, PRICE)], [c.buyer]));
  return c;
}

function patchKey(vm: Vm, key: PublicKey, offset: number, value: PublicKey) {
  const a = vm.account(key)!;
  const data = Buffer.from(a.data);
  value.toBuffer().copy(data, offset);
  vm.setAccount(key, { lamports: a.lamports, owner: a.owner, data });
}

const cashback = JSON.parse(readFileSync('tests/devsale/cashback.json', 'utf8')) as {
  slot: number;
  creator: string;
  accounts: Record<string, { address: string; lamports: number; owner: string; data: string }>;
};

function loadCashbackCoin(vm: Vm) {
  for (const a of Object.values(cashback.accounts)) {
    vm.setAccount(new PublicKey(a.address), { lamports: BigInt(a.lamports), owner: new PublicKey(a.owner), data: Buffer.from(a.data, 'base64') });
  }
  return { mint: new PublicKey(cashback.accounts.mint!.address), creator: new PublicKey(cashback.creator) };
}

function sell(g: Buffer, mint: PublicKey, user: PublicKey, creator: PublicKey, amount: bigint, cashbackAccounts: boolean) {
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  const bc = bondingCurve(mint);
  return new TransactionInstruction({
    programId: PUMP,
    data: Buffer.concat([disc('sell'), u64(amount), u64(0n)]),
    keys: [
      r(pumpGlobal),
      w(ix.globalFeeRecipient(g)),
      r(mint),
      w(bc),
      w(ata(bc, mint, TOKEN_2022)),
      w(ata(user, mint, TOKEN_2022)),
      { pubkey: user, isSigner: true, isWritable: true },
      r(SYSTEM),
      w(creatorVault(creator)),
      r(TOKEN_2022),
      r(pumpEventAuthority),
      r(PUMP),
      r(pumpFeeConfig),
      r(PUMP_FEES),
      ...(cashbackAccounts ? [w(userVolumeAccumulator(user)), r(ix.bondingCurveV2(mint)), w(ix.globalBuybackFeeRecipient(g))] : []),
    ],
  });
}

test(`cashback coin from mainnet (slot ${cashback.slot}): trades pay its creator vault nothing`, () => {
  const vm = new Vm();
  addDevsale(vm);
  const { mint, creator } = loadCashbackCoin(vm);
  assert.equal(vm.account(bondingCurve(mint))!.data[CURVE_IS_CASHBACK_COIN], 1);
  const trader = Keypair.generate();
  vm.airdrop(trader.publicKey, 100n * SOL);
  const g = vm.account(pumpGlobal)!.data;
  vm.airdrop(ix.globalFeeRecipient(g), SOL);
  vm.airdrop(ix.globalBuybackFeeRecipient(g), SOL);
  const vault = creatorVault(creator);
  const uva = userVolumeAccumulator(trader.publicKey);
  const v0 = vm.lamports(vault);
  expectOk(
    'buy',
    vm.send(
      [
        ix.createAta(trader.publicKey, trader.publicKey, mint, TOKEN_2022),
        ix.buy({ mint, user: trader.publicKey, feeRecipient: ix.globalFeeRecipient(g), buybackFeeRecipient: ix.globalBuybackFeeRecipient(g), curveCreator: creator, amount: 1_000_000_000_000n, maxSol: 10n * SOL }),
      ],
      [trader],
    ),
  );
  assert.equal(vm.lamports(vault), v0, 'a buy pays the creator vault nothing');
  vm.warp(1);
  expectCustom('sell without the cashback accounts is refused by pump (MissingCashbackAccounts)', vm.send([sell(g, mint, trader.publicKey, creator, 100_000_000_000n, false)], [trader]), 6072);
  const u0 = vm.lamports(uva);
  expectOk('sell', vm.send([sell(g, mint, trader.publicKey, creator, 100_000_000_000n, true)], [trader]));
  assert.equal(vm.lamports(vault), v0, 'a sell pays the creator vault nothing');
  assert.ok(vm.lamports(uva) > u0, 'the creator fee went to the trader');
  console.log(`[cashback] creator vault +0 on buy and sell; trader's volume accumulator +${vm.lamports(uva) - u0} on the sell`);

  const seller = Keypair.generate();
  vm.airdrop(seller.publicKey, SOL);
  patchKey(vm, bondingCurve(mint), 49, seller.publicKey);
  expectAnchor('list the mainnet cashback curve (creator patched to a test key)', vm.send([listFee(seller.publicKey, mint, 10_000)], [seller]), errorCode('CashbackCoin'));
});

test('refusal: cashback curve at list and at accept', () => {
  const c = feeCoin();
  patchByte(c.vm, bondingCurve(c.mint), CURVE_IS_CASHBACK_COIN, 1);
  assert.equal(curveOf(c.vm, c.mint).is_cashback_coin, true, 'offset matches the pump IDL');
  expectAnchor('list a cashback coin', list(c), errorCode('CashbackCoin'));
  const d = listedWithBid();
  patchByte(d.vm, bondingCurve(d.mint), CURVE_IS_CASHBACK_COIN, 1);
  expectAnchor('accept on a cashback coin', accept(d), errorCode('CashbackCoin'));
});

test('refusal: graduated coin whose pool is cashback or has an editable creator fee', () => {
  for (const [offset, field, error] of [
    [POOL_IS_CASHBACK_COIN, 'is_cashback_coin', 'CashbackCoin'],
    [POOL_CAN_EDIT_CREATOR_FEE, 'can_edit_creator_fee', 'CreatorFeeEditable'],
  ] as const) {
    const c = feeCoin();
    graduate(c);
    patchByte(c.vm, canonicalPool(c.mint), offset, 1);
    assert.equal(poolOf(c.vm, c.mint)[field], true, 'offset matches the pump_amm IDL');
    expectAnchor(`list with pool byte ${offset} set`, list(c), errorCode(error));
  }
});

test('refusal: non-SOL quote mint and an editable creator fee, at list and at accept; WSOL quote is fine', () => {
  const quote = Keypair.generate().publicKey;
  const c = feeCoin();
  patchKey(c.vm, bondingCurve(c.mint), CURVE_QUOTE_MINT, quote);
  assert.equal(curveOf(c.vm, c.mint).quote_mint, quote.toBase58(), 'offset matches the pump IDL');
  expectAnchor('list a coin quoted in another mint', list(c), errorCode('NonSolQuote'));
  patchKey(c.vm, bondingCurve(c.mint), CURVE_QUOTE_MINT, WSOL);
  expectOk('list a coin whose quote mint is WSOL', list(c));

  const e = feeCoin();
  patchByte(e.vm, bondingCurve(e.mint), CURVE_CAN_EDIT_CREATOR_FEE, 1);
  assert.equal(curveOf(e.vm, e.mint).can_edit_creator_fee, true, 'offset matches the pump IDL');
  expectAnchor('list a coin whose creator fee is editable', list(e), errorCode('CreatorFeeEditable'));

  const q = listedWithBid();
  patchKey(q.vm, bondingCurve(q.mint), CURVE_QUOTE_MINT, quote);
  expectAnchor('accept after the quote changed', accept(q), errorCode('NonSolQuote'));
  const f = listedWithBid();
  patchByte(f.vm, bondingCurve(f.mint), CURVE_CAN_EDIT_CREATOR_FEE, 1);
  expectAnchor('accept after the fee became editable', accept(f), errorCode('CreatorFeeEditable'));
});

test('refusal: paused SharingConfig at list and at accept; pump blocks distribution and updates while paused', () => {
  const c = feeCoin();
  createConfig(c);
  assert.equal(c.config().status, 1, 'a new config is Active');
  patchByte(c.vm, sharingConfig(c.mint), CONFIG_STATUS, PAUSED);
  expectAnchor('list on a paused config', list(c), errorCode('SharingConfigNotActive'));
  expectCustom(
    'pump_fees update_fee_shares on a paused config',
    c.vm.send([ix.updateFeeShares(1, c.creator.publicKey, c.mint, [c.creator.publicKey], [{ address: c.buyer.publicKey, bps: 10_000 }])], [c.creator]),
    6018,
  );
  expectOk('curve buy while paused', c.buy());
  expectCustom('pump distribute_creator_fees on a paused config', c.vm.send([ix.distributeCreatorFees(c.mint, [c.creator.publicKey])], [c.trader]), 6051);

  const d = listedWithBid(createConfig);
  patchByte(d.vm, sharingConfig(d.mint), CONFIG_STATUS, PAUSED);
  expectAnchor('accept on a paused config', accept(d), errorCode('SharingConfigNotActive'));
  assert.ok(listingOf(d.vm, d.mint));
});
