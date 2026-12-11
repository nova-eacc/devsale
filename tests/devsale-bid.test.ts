import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { SOL, expectOk } from './coin.ts';
import {
  ANCHOR,
  MIN_BID,
  bidOf,
  bidPda,
  delist,
  errorCode,
  events,
  listFee,
  listingOf,
  listingPda,
  placeBid,
  updateBid,
  withdrawBid,
} from './devsale/program.ts';
import { expectAnchor, feeCoin } from './devsale/world.ts';

function listed() {
  const c = feeCoin();
  expectOk('list_fee', c.vm.send([listFee(c.creator.publicKey, c.mint, 10_000)], [c.creator]));
  const bidKey = bidPda(listingPda(c.mint), c.buyer.publicKey);
  return { c, bidKey };
}

test('bid lifecycle: place, raise, lower, withdraw move exact lamports and emit events', () => {
  const { c, bidKey } = listed();
  const listing = listingPda(c.mint);
  const payer = c.trader;
  const buyer = c.buyer.publicKey;

  const b0 = c.vm.lamports(buyer);
  const placed = c.vm.send([placeBid(buyer, c.mint, MIN_BID)], [payer, c.buyer]);
  expectOk('place_bid at MIN_BID', placed);
  const rent = c.vm.svm.minimumBalanceForRentExemption(BigInt(c.vm.account(bidKey)!.data.length));
  assert.equal(c.vm.lamports(bidKey), rent + MIN_BID);
  assert.equal(b0 - c.vm.lamports(buyer), rent + MIN_BID);
  const b = bidOf(c.vm, c.mint, buyer)!;
  const l = listingOf(c.vm, c.mint)!;
  assert.equal(b.listing, listing.toBase58());
  assert.equal(b.bidder, buyer.toBase58());
  assert.equal(b.amount, MIN_BID);
  assert.equal(b.listing_nonce, l.nonce);
  assert.equal(b.lock_remaining, 0n);
  assert.equal(b.share_bps, l.share_bps);
  assert.deepEqual(events('BidPlaced', placed.payloads).map((e) => [e.listing, e.bidder, e.amount]), [[listing.toBase58(), buyer.toBase58(), MIN_BID]]);

  const raised = c.vm.send([updateBid(buyer, c.mint, 3n * SOL)], [payer, c.buyer]);
  expectOk('raise', raised);
  assert.equal(c.vm.lamports(bidKey), rent + 3n * SOL);
  assert.equal(b0 - c.vm.lamports(buyer), rent + 3n * SOL);
  assert.deepEqual(events('BidUpdated', raised.payloads).map((e) => e.amount), [3n * SOL]);

  expectOk('lower', c.vm.send([updateBid(buyer, c.mint, SOL)], [payer, c.buyer]));
  assert.equal(c.vm.lamports(bidKey), rent + SOL);
  assert.equal(b0 - c.vm.lamports(buyer), rent + SOL);
  assert.equal(bidOf(c.vm, c.mint, buyer)!.amount, SOL);

  const w = c.vm.send([withdrawBid(buyer, c.mint)], [payer, c.buyer]);
  expectOk('withdraw', w);
  assert.equal(c.vm.account(bidKey), null);
  assert.equal(c.vm.lamports(buyer), b0);
  assert.deepEqual(events('BidWithdrawn', w.payloads).map((e) => e.amount), [SOL]);
});

test('refusal: bids below MIN_BID, on a missing listing, or a second bid account', () => {
  const { c } = listed();
  const buyer = c.buyer.publicKey;
  expectAnchor('place below MIN_BID', c.vm.send([placeBid(buyer, c.mint, MIN_BID - 1n)], [c.buyer]), errorCode('BidTooLow'));
  expectOk('place', c.vm.send([placeBid(buyer, c.mint, MIN_BID)], [c.buyer]));
  expectAnchor('update below MIN_BID', c.vm.send([updateBid(buyer, c.mint, MIN_BID - 1n)], [c.buyer]), errorCode('BidTooLow'));
  c.vm.warp(1);
  assert.equal(c.vm.send([placeBid(buyer, c.mint, MIN_BID)], [c.buyer]).ok, false, 'a second place_bid cannot re-init the bid');
  const unlisted = Keypair.generate().publicKey;
  expectAnchor('bid on an unlisted asset', c.vm.send([placeBid(buyer, unlisted, MIN_BID)], [c.buyer]), ANCHOR.AccountNotInitialized);
});

test('refusal: nobody but the bidder can withdraw or change a bid', () => {
  const { c, bidKey } = listed();
  expectOk('place', c.vm.send([placeBid(c.buyer.publicKey, c.mint, 2n * SOL)], [c.buyer]));
  const held = c.vm.lamports(bidKey);
  for (const thief of [c.trader, c.creator]) {
    expectAnchor('withdraw someone else\'s bid', c.vm.send([withdrawBid(thief.publicKey, c.mint, bidKey)], [thief]), ANCHOR.ConstraintSeeds);
  }
  const lower = updateBid(c.trader.publicKey, c.mint, MIN_BID);
  lower.keys[2]!.pubkey = bidKey;
  expectAnchor('lower someone else\'s bid', c.vm.send([lower], [c.trader]), ANCHOR.ConstraintSeeds);
  assert.equal(c.vm.lamports(bidKey), held);
});

test('withdraw after delist refunds everything; delist emits Delisted and refunds the listing rent', () => {
  const { c, bidKey } = listed();
  const listing = listingPda(c.mint);
  expectOk('place', c.vm.send([placeBid(c.buyer.publicKey, c.mint, 2n * SOL)], [c.buyer]));
  const listingRent = c.vm.lamports(listing);
  const seller0 = c.vm.lamports(c.creator.publicKey);
  expectAnchor('delist by a stranger', c.vm.send([delist(c.trader.publicKey, c.mint)], [c.trader]), ANCHOR.ConstraintHasOne);
  const d = c.vm.send([delist(c.creator.publicKey, c.mint)], [c.trader, c.creator]);
  expectOk('delist', d);
  assert.equal(c.vm.lamports(c.creator.publicKey) - seller0, listingRent);
  assert.equal(c.vm.account(listing), null);
  assert.deepEqual(events('Delisted', d.payloads).map((e) => e.listing), [listing.toBase58()]);
  const held = c.vm.lamports(bidKey);
  const b0 = c.vm.lamports(c.buyer.publicKey);
  expectOk('withdraw after delist', c.vm.send([withdrawBid(c.buyer.publicKey, c.mint)], [c.trader, c.buyer]));
  assert.equal(c.vm.lamports(c.buyer.publicKey) - b0, held);
});
