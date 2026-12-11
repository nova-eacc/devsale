import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { TOKEN, TOKEN_2022, ata } from '../scripts/pump.ts';
import { OFFSET, decodeContract } from '../scripts/streamflow.ts';
import { SOL, expectOk } from './coin.ts';
import {
  FEE_RECIPIENT,
  KIND_LOCK,
  acceptLockBid,
  bidPda,
  delist,
  errorCode,
  events,
  listLock,
  listingOf,
  listingPda,
  placeBid,
  updateBid,
  withdrawBid,
  bidOf,
} from './devsale/program.ts';
import { type LockFlags, NO_FLAGS, tokenBalance, transferRecipientIx, withdrawIx } from './streamflow.ts';
import { LOCK_SECONDS, type Lock, expectAnchor, makeLock, patchByte, patchOwner } from './devsale/world.ts';

const PRICE = 2n * SOL;
const SELLABLE: LockFlags = { ...NO_FLAGS, transferableByRecipient: 1 };

const list = (l: Lock) => l.vm.send([listLock(l.seller.publicKey, l.contract, l.mint)], [l.payer, l.seller]);

function listAndBid(l: Lock) {
  expectOk('list_lock', list(l));
  expectOk('place_bid', l.vm.send([placeBid(l.buyer.publicKey, l.contract, PRICE, { contract: l.contract })], [l.buyer]));
}

const accept = (l: Lock, minAmount = PRICE) =>
  l.vm.send(
    [acceptLockBid({ seller: l.seller.publicKey, bidder: l.buyer.publicKey, contract: l.contract, mint: l.mint, minAmount })],
    [l.payer, l.seller],
  );

test('lock sale: recipient moves to the buyer, 90/10 exact, buyer withdraws after unlock', () => {
  const l = makeLock(SELLABLE);
  const listed = list(l);
  expectOk('list_lock', listed);
  const listing = listingPda(l.contract);
  const record = listingOf(l.vm, l.contract)!;
  assert.equal(record.kind, KIND_LOCK);
  assert.equal(record.asset, l.contract.toBase58());
  assert.equal(record.share_bps, 10_000);
  assert.deepEqual(
    events('Listed', listed.payloads).map((e) => [e.kind, e.asset, e.seller, e.share_bps]),
    [[KIND_LOCK, l.contract.toBase58(), l.seller.publicKey.toBase58(), 10_000]],
  );
  expectOk('place_bid', l.vm.send([placeBid(l.buyer.publicKey, l.contract, PRICE, { contract: l.contract })], [l.buyer]));

  const bidKey = bidPda(listing, l.buyer.publicKey);
  const buyerTokens = ata(l.buyer.publicKey, l.mint, TOKEN);
  const before = {
    seller: l.vm.lamports(l.seller.publicKey),
    buyer: l.vm.lamports(l.buyer.publicKey),
    fee: l.vm.lamports(FEE_RECIPIENT),
    bid: l.vm.lamports(bidKey),
    listing: l.vm.lamports(listing),
  };
  assert.equal(l.vm.account(buyerTokens), null);
  const s = accept(l);
  expectOk('accept_lock_bid', s);
  console.log(`[accept_lock_bid] cu=${s.cu}`);
  const ataRent = l.vm.lamports(buyerTokens);
  const fee = PRICE / 10n;
  assert.ok(decodeContract(l.vm.account(l.contract)!.data).recipient.equals(l.buyer.publicKey));
  assert.equal(l.vm.lamports(FEE_RECIPIENT) - before.fee, fee);
  assert.equal(l.vm.lamports(l.buyer.publicKey) - before.buyer, before.bid - PRICE);
  assert.equal(
    l.vm.lamports(l.seller.publicKey) - before.seller,
    PRICE - fee + before.listing - ataRent,
    'seller gets exactly 90% plus the listing rent, minus the buyer ATA rent he pays',
  );
  assert.equal(l.vm.account(bidKey), null);
  assert.equal(l.vm.account(listing), null);
  const [sold] = events('Sold', s.payloads);
  assert.deepEqual(
    [sold!.kind, sold!.asset, sold!.seller, sold!.buyer, sold!.price, sold!.fee, sold!.share_bps],
    [KIND_LOCK, l.contract.toBase58(), l.seller.publicKey.toBase58(), l.buyer.publicKey.toBase58(), PRICE, fee, 10_000],
  );

  l.vm.warp(Number(LOCK_SECONDS) + 10);
  expectOk('buyer withdraws after unlock', l.vm.send([withdrawIx(l.vm, l.buyer.publicKey, l.contract)], [l.buyer]));
  assert.equal(tokenBalance(l.vm, buyerTokens), l.amount);
});

test('refusal: unsafe lock flags, each one', () => {
  for (const [label, flags, error] of [
    ['transferable_by_recipient=0', NO_FLAGS, 'LockNotTransferable'],
    ['cancelable_by_sender=1', { ...SELLABLE, cancelableBySender: 1 }, 'LockCancelableBySender'],
    ['transferable_by_sender=1', { ...SELLABLE, transferableBySender: 1 }, 'LockTransferableBySender'],
  ] as const) {
    const l = makeLock(flags);
    expectAnchor(label, list(l), errorCode(error));
  }
  for (const [field, error] of [
    ['pausable', 'LockPausable'],
    ['can_update_rate', 'LockRateUpdatable'],
    ['is_pda', 'LockIsPda'],
    ['closed', 'LockClosed'],
  ] as const) {
    const l = makeLock(SELLABLE);
    patchByte(l.vm, l.contract, OFFSET[field]!, 1);
    expectAnchor(field, list(l), errorCode(error));
  }
});

test('refusal: wrong seller, Token-2022 mint, wrong mint, not a Streamflow contract', () => {
  const l = makeLock(SELLABLE);
  expectAnchor('listed by a non-recipient', l.vm.send([listLock(l.buyer.publicKey, l.contract, l.mint)], [l.buyer]), errorCode('NotRecipient'));
  expectAnchor('wrong mint', l.vm.send([listLock(l.seller.publicKey, l.contract, Keypair.generate().publicKey)], [l.payer, l.seller]), errorCode('InvalidLock'));
  const fake = Keypair.generate().publicKey;
  const real = l.vm.account(l.contract)!;
  l.vm.setAccount(fake, { lamports: real.lamports, owner: TOKEN, data: real.data });
  expectAnchor('not owned by Streamflow', l.vm.send([listLock(l.seller.publicKey, fake, l.mint)], [l.payer, l.seller]), errorCode('InvalidLock'));
  patchOwner(l.vm, l.mint, TOKEN_2022);
  expectAnchor('Token-2022 mint', list(l), errorCode('LockMintNotClassic'));
  assert.equal(listingOf(l.vm, l.contract), null);
});

test('refusal at accept: the seller moved the lock after listing; the bid stays refundable', () => {
  const l = makeLock(SELLABLE);
  listAndBid(l);
  const friend = Keypair.generate().publicKey;
  expectOk('seller transfers the lock elsewhere', l.vm.send([transferRecipientIx(l.seller.publicKey, friend, l.contract, l.mint)], [l.seller]));
  expectAnchor('accept after the lock moved', accept(l), errorCode('NotRecipient'));
  const bidKey = bidPda(listingPda(l.contract), l.buyer.publicKey);
  const held = l.vm.lamports(bidKey);
  const b0 = l.vm.lamports(l.buyer.publicKey);
  expectOk('withdraw', l.vm.send([withdrawBid(l.buyer.publicKey, l.contract)], [l.payer, l.buyer]));
  assert.equal(l.vm.lamports(l.buyer.publicKey) - b0, held);
});

test('refusal at accept: flags re-checked, min_amount, stale bid after relist, double accept', () => {
  const l = makeLock(SELLABLE);
  listAndBid(l);
  patchByte(l.vm, l.contract, OFFSET.cancelable_by_sender!, 1);
  expectAnchor('accept with a now-cancelable lock', accept(l), errorCode('LockCancelableBySender'));
  patchByte(l.vm, l.contract, OFFSET.cancelable_by_sender!, 0);
  expectAnchor('accept above the bid', accept(l, PRICE + 1n), errorCode('BidBelowMinAmount'));

  expectOk('delist', l.vm.send([delist(l.seller.publicKey, l.contract)], [l.payer, l.seller]));
  l.vm.warp(5);
  expectOk('relist', list(l));
  expectAnchor('accept a bid from the old listing', accept(l), errorCode('StaleBid'));
  expectOk('withdraw stale bid', l.vm.send([withdrawBid(l.buyer.publicKey, l.contract)], [l.buyer]));
  expectOk('bid again', l.vm.send([placeBid(l.buyer.publicKey, l.contract, PRICE, { contract: l.contract })], [l.buyer]));
  expectOk('accept', accept(l));
  l.vm.warp(1);
  assert.equal(accept(l).ok, false, 'second accept fails');
  assert.ok(decodeContract(l.vm.account(l.contract)!.data).recipient.equals(l.buyer.publicKey));
});

const remaining = (l: Lock) => {
  const c = decodeContract(l.vm.account(l.contract)!.data);
  return c.deposited - c.withdrawn;
};

test('refusal at accept: the seller withdrew unlocked tokens after the bid; the bidder can re-affirm at the new value', () => {
  const l = makeLock(SELLABLE, 1_000_000_000n, 900_000_000n);
  listAndBid(l);
  const full = remaining(l);
  assert.equal(full, l.amount);
  l.vm.warp(Number(LOCK_SECONDS) + 10);
  expectOk('seller withdraws the 90% cliff', l.vm.send([withdrawIx(l.vm, l.seller.publicKey, l.contract)], [l.seller]));
  const left = remaining(l);
  assert.ok(left > 0n && left <= l.amount / 10n, `left ${left}`);
  assert.equal(decodeContract(l.vm.account(l.contract)!.data).closed, 0);
  expectAnchor('accept the stale bid', accept(l), errorCode('LockValueDropped'));
  assert.equal(bidOf(l.vm, l.contract, l.buyer.publicKey)!.lock_remaining, full);

  const reaffirm = (minLockRemaining: bigint) =>
    l.vm.send([updateBid(l.buyer.publicKey, l.contract, PRICE / 10n, { contract: l.contract, minLockRemaining })], [l.buyer]);
  expectAnchor('re-affirm above what the lock holds', reaffirm(full), errorCode('LockBelowMinRemaining'));
  expectOk('re-affirm at what the lock holds', reaffirm(left));
  assert.equal(bidOf(l.vm, l.contract, l.buyer.publicKey)!.lock_remaining, left);
  expectOk('accept the re-affirmed bid', accept(l, PRICE / 10n));
  assert.ok(decodeContract(l.vm.account(l.contract)!.data).recipient.equals(l.buyer.publicKey));
});

test('refusal: a lock bid needs the listed contract and honours min_lock_remaining', () => {
  const l = makeLock(SELLABLE);
  expectOk('list_lock', list(l));
  const full = remaining(l);
  const bid = (o: Parameters<typeof placeBid>[3]) => l.vm.send([placeBid(l.buyer.publicKey, l.contract, PRICE, o)], [l.buyer]);
  expectAnchor('bid without the contract', bid({}), errorCode('LockContractMissing'));
  const other = makeLock(SELLABLE);
  const real = other.vm.account(other.contract)!;
  l.vm.setAccount(other.contract, { lamports: real.lamports, owner: real.owner, data: real.data });
  expectAnchor('bid with another contract', bid({ contract: other.contract }), errorCode('InvalidLock'));
  expectAnchor('bid above what the lock holds', bid({ contract: l.contract, minLockRemaining: full + 1n }), errorCode('LockBelowMinRemaining'));
  expectOk('bid at what the lock holds', bid({ contract: l.contract, minLockRemaining: full }));
  assert.equal(bidOf(l.vm, l.contract, l.buyer.publicKey)!.lock_remaining, full);
});

test('refusal: auto-withdraw lock at list and at accept', () => {
  const auto = makeLock({ ...SELLABLE, automaticWithdrawal: 1 });
  assert.equal(auto.vm.account(auto.contract)!.data[OFFSET.automatic_withdrawal!], 1);
  expectAnchor('list an auto-withdraw lock', list(auto), errorCode('LockAutoWithdraw'));
  const l = makeLock(SELLABLE);
  listAndBid(l);
  patchByte(l.vm, l.contract, OFFSET.automatic_withdrawal!, 1);
  expectAnchor('accept after auto-withdraw was set', accept(l), errorCode('LockAutoWithdraw'));
});
