import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { creatorVault, sharingConfig } from '../scripts/pump.ts';
import { type Coin, SOL, expectCustom, expectOk } from './coin.ts';
import * as ix from './ix.ts';
import {
  ANCHOR,
  FEE_RECIPIENT,
  KIND_FEE,
  acceptFeeBid,
  bidOf,
  bidPda,
  delist,
  errorCode,
  events,
  idl,
  listFee,
  listingOf,
  listingPda,
  placeBid,
  updateBid,
  withdrawBid,
} from './devsale/program.ts';
import { ammBuy, createConfig, curveOf, expectAnchor, feeCoin, graduate, poolOf } from './devsale/world.ts';
import * as amm from './amm.ts';
import { canonicalPool } from './amm.ts';

const PRICE = 2n * SOL;

function list(c: Coin, shareBps = 10_000) {
  const s = c.vm.send([listFee(c.creator.publicKey, c.mint, shareBps)], [c.creator]);
  expectOk(`list_fee ${shareBps}`, s);
  return s;
}

function bid(c: Coin, bidder: Keypair, amount = PRICE) {
  const s = c.vm.send([placeBid(bidder.publicKey, c.mint, amount)], [bidder]);
  expectOk('place_bid', s);
  return s;
}

function accept(c: Coin, bidder: PublicKey, current: PublicKey[], minAmount = PRICE, seller = c.creator) {
  return c.vm.send(
    [acceptFeeBid({ seller: seller.publicKey, bidder, mint: c.mint, minAmount, currentShareholders: current })],
    [c.trader, seller],
  );
}

function sale(c: Coin, opts: { shareBps?: number; current: PublicKey[]; graduated?: boolean }) {
  list(c, opts.shareBps ?? 10_000);
  bid(c, c.buyer);
  return acceptAndCheck(c, opts);
}

function acceptAndCheck(c: Coin, opts: { current: PublicKey[]; graduated?: boolean }) {
  const shareBps = Number(listingOf(c.vm, c.mint)!.share_bps);
  const listing = listingPda(c.mint);
  const bidKey = bidPda(listing, c.buyer.publicKey);
  const sc = sharingConfig(c.mint);
  const ixn = acceptFeeBid({ seller: c.creator.publicKey, bidder: c.buyer.publicKey, mint: c.mint, minAmount: PRICE, currentShareholders: opts.current });
  const keys = [...new Set([c.trader.publicKey, ...ixn.keys.map((k) => k.pubkey)].map((k) => k.toBase58()))].map((k) => new PublicKey(k));
  const snapshot = () => new Map(keys.map((k) => [k.toBase58(), c.vm.lamports(k)]));
  const before = snapshot();
  const bidLamports = c.vm.lamports(bidKey);
  const listingRent = c.vm.lamports(listing);
  const s = c.vm.send([ixn], [c.trader, c.creator]);
  expectOk('accept_fee_bid', s);
  const after = snapshot();
  const delta = (k: PublicKey) => after.get(k.toBase58())! - before.get(k.toBase58())!;

  const fee = PRICE / 10n;
  const ours = new Set([c.creator.publicKey, c.buyer.publicKey, bidKey, listing, FEE_RECIPIENT, c.trader.publicKey].map((k) => k.toBase58()));
  const pumpNet = -keys.filter((k) => !ours.has(k.toBase58())).reduce((sum, k) => sum + delta(k), 0n);
  console.log(`[accept_fee_bid] cu=${s.cu}; pump-side net to the seller ${pumpNet} (pending fees paid out minus rent he paid)`);
  assert.equal(delta(FEE_RECIPIENT), fee, 'fee recipient gets exactly 10%');
  assert.equal(delta(c.buyer.publicKey), bidLamports - PRICE, 'bidder gets back exactly the bid rent');
  assert.equal(delta(c.creator.publicKey), PRICE - fee + listingRent + pumpNet, 'seller gets exactly 90% plus the listing rent');
  assert.equal(c.vm.account(bidKey), null, 'bid closed');
  assert.equal(c.vm.account(listing), null, 'listing closed');

  const cfg = c.config();
  const expected: [string, number][] = [[c.buyer.publicKey.toBase58(), shareBps]];
  if (shareBps < 10_000) expected.push([c.creator.publicKey.toBase58(), 10_000 - shareBps]);
  assert.deepEqual(cfg.shareholders.map((h) => [h.address.toBase58(), h.bps]), expected);
  assert.equal(cfg.adminRevoked, true);
  assert.equal(curveOf(c.vm, c.mint).creator, sc.toBase58());
  if (opts.graduated) assert.equal(poolOf(c.vm, c.mint).coin_creator, sc.toBase58());

  const [sold] = events('Sold', s.payloads);
  assert.ok(sold, 'Sold event');
  assert.equal(sold.listing, listing.toBase58());
  assert.equal(sold.kind, KIND_FEE);
  assert.equal(sold.asset, c.mint.toBase58());
  assert.equal(sold.seller, c.creator.publicKey.toBase58());
  assert.equal(sold.buyer, c.buyer.publicKey.toBase58());
  assert.equal(sold.price, PRICE);
  assert.equal(sold.fee, fee);
  assert.equal(sold.share_bps, shareBps);
  return s;
}

function distributeToBuyer(c: Coin, holders: PublicKey[], graduated: boolean) {
  const sc = sharingConfig(c.mint);
  if (graduated) {
    expectOk('PumpSwap buy after the sale', ammBuy(c));
    expectOk('transfer_creator_fees_to_pump', c.vm.send([amm.transferCreatorFeesToPump(sc)], [c.trader]));
  } else {
    expectOk('curve buy after the sale', c.buy());
  }
  const vault = c.vm.lamports(creatorVault(sc));
  const before = holders.map((h) => c.vm.lamports(h));
  expectOk('distribute_creator_fees', c.vm.send([ix.distributeCreatorFees(c.mint, holders)], [c.trader]));
  const gains = holders.map((h, i) => c.vm.lamports(h) - before[i]!);
  console.log(`[distribute] vault ${vault}; gains ${gains.join(', ')}`);
  for (const g of gains) assert.ok(g > 0n);
  return gains;
}

test('fee sale on the bonding curve, no SharingConfig yet: buyer gets 10000 bps and is paid by distribution', () => {
  const c = feeCoin();
  expectOk('pre-sale buy', c.buy());
  const s = list(c);
  const l = listingOf(c.vm, c.mint)!;
  assert.equal(l.kind, KIND_FEE);
  assert.equal(l.seller, c.creator.publicKey.toBase58());
  assert.equal(l.asset, c.mint.toBase58());
  assert.equal(l.share_bps, 10_000);
  assert.deepEqual(
    events('Listed', s.payloads).map((e) => [e.listing, e.kind, e.asset, e.seller, e.share_bps]),
    [[listingPda(c.mint).toBase58(), KIND_FEE, c.mint.toBase58(), c.creator.publicKey.toBase58(), 10_000]],
  );
  bid(c, c.buyer);
  acceptAndCheck(c, { current: [c.creator.publicKey] });
  distributeToBuyer(c, [c.buyer.publicKey], false);
});

test('fee sale with an existing, unrevoked SharingConfig', () => {
  const c = feeCoin();
  createConfig(c);
  expectOk('pre-sale buy', c.buy());
  sale(c, { current: [c.creator.publicKey] });
  distributeToBuyer(c, [c.buyer.publicKey], false);
});

test('partial fee sale 7000/3000: buyer first, seller keeps the rest, both paid', () => {
  const c = feeCoin();
  expectOk('pre-sale buy', c.buy());
  sale(c, { shareBps: 7_000, current: [c.creator.publicKey] });
  const [buyer, seller] = distributeToBuyer(c, [c.buyer.publicKey, c.creator.publicKey], false);
  const ratio = Number(buyer!) / Number(buyer! + seller!);
  assert.ok(Math.abs(ratio - 0.7) < 0.001, `ratio ${ratio}`);
});

test('fee sale on a graduated coin without a SharingConfig', () => {
  const c = feeCoin();
  graduate(c);
  assert.equal(poolOf(c.vm, c.mint).coin_creator, c.creator.publicKey.toBase58());
  sale(c, { current: [c.creator.publicKey], graduated: true });
  distributeToBuyer(c, [c.buyer.publicKey], true);
});

test('fee sale on a graduated coin whose SharingConfig predates graduation', () => {
  const c = feeCoin();
  createConfig(c);
  graduate(c);
  assert.equal(poolOf(c.vm, c.mint).coin_creator, sharingConfig(c.mint).toBase58());
  sale(c, { shareBps: 5_000, current: [c.creator.publicKey], graduated: true });
  distributeToBuyer(c, [c.buyer.publicKey, c.creator.publicKey], true);
});

const code = errorCode;

test('refusal: share_bps outside 1..10000', () => {
  const c = feeCoin();
  for (const bps of [0, 10_001]) {
    expectAnchor(`list_fee ${bps}`, c.vm.send([listFee(c.creator.publicKey, c.mint, bps)], [c.creator]), code('InvalidShare'));
  }
});

test('refusal: a wallet that is not the creator cannot list, with or without a SharingConfig', () => {
  const c = feeCoin();
  expectAnchor('list by non-creator', c.vm.send([listFee(c.trader.publicKey, c.mint, 10_000)], [c.trader]), code('NotCreator'));
  createConfig(c);
  expectAnchor('list by non-admin', c.vm.send([listFee(c.trader.publicKey, c.mint, 10_000)], [c.trader]), code('NotSharingAdmin'));
  assert.equal(listingOf(c.vm, c.mint), null);
});

test('refusal: holder-reward coin', () => {
  const c = feeCoin({ isHolderReward: true });
  expectAnchor('list holder-reward coin', c.vm.send([listFee(c.creator.publicKey, c.mint, 10_000)], [c.creator]), code('HolderRewardCoin'));
});

test('refusal: a right sells once; relisting after a sale hits the revoked SharingConfig', () => {
  const c = feeCoin();
  sale(c, { current: [c.creator.publicKey] });
  c.vm.warp(5);
  expectAnchor('relist after sale', c.vm.send([listFee(c.creator.publicKey, c.mint, 10_000)], [c.creator]), code('SharingAdminRevoked'));
});

test('refusal: seller sells the right elsewhere after listing; accept fails and the bid is fully refundable', () => {
  const c = feeCoin();
  list(c);
  bid(c, c.buyer);
  createConfig(c);
  const other = Keypair.generate().publicKey;
  expectOk(
    'dev writes shares directly',
    c.vm.send([ix.updateFeeShares(1, c.creator.publicKey, c.mint, [c.creator.publicKey], [{ address: other, bps: 10_000 }])], [c.creator]),
  );
  expectAnchor('accept after the right is gone', accept(c, c.buyer.publicKey, [other]), code('SharingAdminRevoked'));
  const bidKey = bidPda(listingPda(c.mint), c.buyer.publicKey);
  const held = c.vm.lamports(bidKey);
  const before = c.vm.lamports(c.buyer.publicKey);
  expectOk('withdraw', c.vm.send([withdrawBid(c.buyer.publicKey, c.mint)], [c.trader, c.buyer]));
  assert.equal(c.vm.lamports(c.buyer.publicKey) - before, held);
});

test('refusal: stale bid terms after delist and relist at another share', () => {
  const c = feeCoin();
  list(c, 10_000);
  bid(c, c.buyer);
  expectOk('delist', c.vm.send([delist(c.creator.publicKey, c.mint)], [c.creator]));
  c.vm.warp(5);
  list(c, 5_000);
  expectAnchor('accept stale bid', accept(c, c.buyer.publicKey, [c.creator.publicKey]), code('StaleBid'));
  expectAnchor('update stale bid', c.vm.send([updateBid(c.buyer.publicKey, c.mint, 3n * SOL)], [c.buyer]), code('StaleBid'));
  expectOk('withdraw stale bid', c.vm.send([withdrawBid(c.buyer.publicKey, c.mint)], [c.buyer]));
  bid(c, c.buyer);
  assert.equal(Number(bidOf(c.vm, c.mint, c.buyer.publicKey)!.share_bps), 5_000);
  acceptAndCheck(c, { current: [c.creator.publicKey] });
});

test('refusal: delist and relist in one transaction does not revive old bids', () => {
  const c = feeCoin();
  list(c, 10_000);
  bid(c, c.buyer);
  const first = listingOf(c.vm, c.mint)!;
  expectOk(
    'delist and relist at the same share in one transaction',
    c.vm.send([delist(c.creator.publicKey, c.mint), listFee(c.creator.publicKey, c.mint, 10_000)], [c.creator]),
  );
  expectAnchor('accept the bid from the first listing', accept(c, c.buyer.publicKey, [c.creator.publicKey]), code('StaleBid'));
  const second = listingOf(c.vm, c.mint)!;
  assert.equal(second.created_at, first.created_at, 'same timestamp: only the nonce tells the listings apart');
  assert.equal(second.nonce, first.nonce + 1n);
  expectAnchor('update the bid from the first listing', c.vm.send([updateBid(c.buyer.publicKey, c.mint, 3n * SOL)], [c.buyer]), code('StaleBid'));
  expectOk('withdraw it', c.vm.send([withdrawBid(c.buyer.publicKey, c.mint)], [c.buyer]));
});

test('refusal: min_amount guards the seller against a bid lowered before his accept lands', () => {
  const c = feeCoin();
  list(c);
  bid(c, c.buyer);
  expectOk('bidder lowers the bid', c.vm.send([updateBid(c.buyer.publicKey, c.mint, SOL)], [c.buyer]));
  expectAnchor('accept with the old min_amount', accept(c, c.buyer.publicKey, [c.creator.publicKey], PRICE), code('BidBelowMinAmount'));
  assert.ok(listingOf(c.vm, c.mint));
});

test('refusal: accept by anyone but the listing seller, a wrong fee recipient, or a self bid', () => {
  const c = feeCoin();
  list(c);
  bid(c, c.buyer);
  expectAnchor('accept signed by a stranger', accept(c, c.buyer.publicKey, [c.creator.publicKey], PRICE, c.trader), ANCHOR.ConstraintHasOne);
  const wrongFee = acceptFeeBid({
    seller: c.creator.publicKey,
    bidder: c.buyer.publicKey,
    mint: c.mint,
    minAmount: PRICE,
    currentShareholders: [c.creator.publicKey],
    feeRecipient: c.trader.publicKey,
  });
  expectAnchor('accept paying a wrong fee recipient', c.vm.send([wrongFee], [c.trader, c.creator]), ANCHOR.ConstraintAddress);
  expectAnchor('seller bids on his own listing', c.vm.send([placeBid(c.creator.publicKey, c.mint, PRICE)], [c.creator]), code('SelfBid'));
  assert.ok(listingOf(c.vm, c.mint));
  assert.equal(bidOf(c.vm, c.mint, c.buyer.publicKey)!.amount, PRICE);
});

test('refusal: double accept, and a second bid on a sold listing stays withdrawable', () => {
  const c = feeCoin();
  const second = Keypair.generate();
  c.vm.airdrop(second.publicKey, 10n * SOL);
  list(c);
  bid(c, c.buyer);
  bid(c, second, 3n * SOL);
  acceptAndCheck(c, { current: [c.creator.publicKey] });
  c.vm.warp(1);
  expectAnchor('accept the same bid again', accept(c, c.buyer.publicKey, [c.buyer.publicKey]), ANCHOR.AccountNotInitialized);
  expectAnchor('accept another bid after the sale', accept(c, second.publicKey, [c.buyer.publicKey], 3n * SOL), ANCHOR.AccountNotInitialized);
  const bidKey = bidPda(listingPda(c.mint), second.publicKey);
  const held = c.vm.lamports(bidKey);
  assert.equal(held, 3n * SOL + c.vm.svm.minimumBalanceForRentExemption(BigInt(c.vm.account(bidKey)!.data.length)));
  const before = c.vm.lamports(second.publicKey);
  const s = c.vm.send([withdrawBid(second.publicKey, c.mint)], [c.trader, second]);
  expectOk('withdraw after the sale', s);
  assert.equal(c.vm.lamports(second.publicKey) - before, held);
  assert.equal(c.vm.account(bidKey), null);
  assert.deepEqual(
    events('BidWithdrawn', s.payloads).map((e) => [e.listing, e.bidder, e.amount]),
    [[listingPda(c.mint).toBase58(), second.publicKey.toBase58(), 3n * SOL]],
  );
});

test('refusal: graduated coin whose pool does not route fees to the right', () => {
  const c = feeCoin();
  graduate(c);
  expectCustom('pump refuses a post-graduation SharingConfig without the pool', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]), 6019);
  const pool = canonicalPool(c.mint);
  const a = c.vm.account(pool)!;
  const data = Buffer.from(a.data);
  Keypair.generate().publicKey.toBuffer().copy(data, 211);
  c.vm.setAccount(pool, { lamports: a.lamports, owner: a.owner, data });
  expectAnchor('list with a pool paying someone else', c.vm.send([listFee(c.creator.publicKey, c.mint, 10_000)], [c.creator]), code('PoolCreatorMismatch'));
});

test('withdraw_bid touches only the bidder, the bid and the event accounts', () => {
  const def = idl.instructions.find((i) => i.name === 'withdraw_bid')!;
  assert.deepEqual(def.accounts.map((a) => a.name), ['bidder', 'bid', 'event_authority', 'program']);
});
