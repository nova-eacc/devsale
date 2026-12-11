import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { TOKEN, ata } from '../scripts/pump.ts';
import { OFFSET, STREAMFLOW_TREASURY, decodeContract, escrowTokens } from '../scripts/streamflow.ts';
import { SOL, expectOk, report } from './coin.ts';
import type { Vm } from './harness.ts';
import {
  type LockFlags,
  NO_FLAGS,
  acceptIx,
  bidEscrow,
  bidIx,
  cancelIx,
  createLockIx,
  updateIx,
  putMint,
  putTokenAccount,
  sfFixtures,
  streamflowVm,
  tokenBalance,
  transferRecipientIx,
  withdrawIx,
} from './streamflow.ts';

const AMOUNT = 1_000_000_000n;
const LOCK_SECONDS = 1000n;

interface Lock {
  vm: Vm;
  sender: Keypair;
  seller: Keypair;
  buyer: Keypair;
  fee: PublicKey;
  mint: PublicKey;
  contract: PublicKey;
  unlockAt: bigint;
}

function makeLock(flags: LockFlags, label: string): Lock {
  const vm = streamflowVm();
  const sender = Keypair.generate();
  const seller = Keypair.generate();
  const buyer = Keypair.generate();
  const fee = Keypair.generate().publicKey;
  const mint = Keypair.generate().publicKey;
  const metadata = Keypair.generate();
  vm.airdrop(sender.publicKey, 10n * SOL);
  vm.airdrop(seller.publicKey, 1n * SOL);
  vm.airdrop(buyer.publicKey, 10n * SOL);
  putMint(vm, mint, sender.publicKey, 2n * AMOUNT);
  putTokenAccount(vm, sender.publicKey, mint, 2n * AMOUNT);
  const unlockAt = vm.svm.getClock().unixTimestamp + LOCK_SECONDS;
  const before = { sender: vm.lamports(sender.publicKey), treasury: vm.lamports(STREAMFLOW_TREASURY) };
  const s = vm.send(
    [createLockIx({ sender: sender.publicKey, recipient: seller.publicKey, metadata: metadata.publicKey, mint, amount: AMOUNT, unlockAt, flags })],
    [sender, metadata],
  );
  expectOk(`create ${label}`, s);
  const len = vm.account(metadata.publicKey)!.data.length;
  console.log(
    `[create ${label}] contract len=${len}; sender lamports -${before.sender - vm.lamports(sender.publicKey)}; treasury lamports +${vm.lamports(STREAMFLOW_TREASURY) - before.treasury}; sender tokens ${2n * AMOUNT} -> ${tokenBalance(vm, ata(sender.publicKey, mint, TOKEN))}; escrow tokens=${tokenBalance(vm, escrowTokens(metadata.publicKey))}; fee log: ${s.logs.find((x) => x.includes('Streamflow fees'))}`,
  );
  return { vm, sender, seller, buyer, fee, mint, contract: metadata.publicKey, unlockAt };
}

const FLAG_FIELDS: [keyof LockFlags, string][] = [
  ['cancelableBySender', 'cancelable_by_sender'],
  ['cancelableByRecipient', 'cancelable_by_recipient'],
  ['automaticWithdrawal', 'automatic_withdrawal'],
  ['transferableBySender', 'transferable_by_sender'],
  ['transferableByRecipient', 'transferable_by_recipient'],
  ['canTopup', 'can_topup'],
];

test('layout: every flag offset matches the SDK layout on contracts the real binary wrote', () => {
  console.log(`[fixtures] streamflow.so sha256=${sfFixtures.program.sha256} lastDeploySlot=${sfFixtures.program.lastDeploySlot} accounts slot=${sfFixtures.slot}`);
  for (const [flag, field] of FLAG_FIELDS) {
    const l = makeLock({ ...NO_FLAGS, [flag]: 1 }, `one-hot ${field}`);
    const d = l.vm.account(l.contract)!.data;
    const window = [...d.subarray(457, 463)];
    console.log(`[layout] one-hot ${field}: bytes 457..462 = ${window.join(',')}; SDK offset ${OFFSET[field]}`);
    assert.equal(d[OFFSET[field]!], 1);
    assert.equal(window.reduce((a, b) => a + b, 0), 1);
    const c = decodeContract(d);
    assert.ok(c.recipient.equals(l.seller.publicKey));
    assert.ok(c.sender.equals(l.sender.publicKey));
    assert.ok(c.mint.equals(l.mint));
    assert.equal(c.cliff, l.unlockAt);
  }
  const sample = sfFixtures.accounts.sampleContractAllFlagsZero!;
  const sd = Buffer.from(sample.data, 'base64');
  console.log(`[layout] mainnet ${sample.address} len=${sd.length} flags 457..462=${[...sd.subarray(457, 463)].join(',')} closed=${sd[OFFSET.closed!]}`);
});

function sell(l: Lock, price: bigint, guard: boolean) {
  expectOk('bid', l.vm.send([bidIx(l.buyer.publicKey, l.contract, price)], [l.buyer]));
  const escrow = bidEscrow(l.contract, l.buyer.publicKey);
  const before = {
    seller: l.vm.lamports(l.seller.publicKey),
    fee: l.vm.lamports(l.fee),
    escrow: l.vm.lamports(escrow),
    buyer: l.vm.lamports(l.buyer.publicKey),
    treasury: l.vm.lamports(STREAMFLOW_TREASURY),
  };
  const s = l.vm.send(
    [acceptIx({ seller: l.seller.publicKey, buyer: l.buyer.publicKey, fee: l.fee, contract: l.contract, mint: l.mint, minPrice: price, guard })],
    [l.seller],
  );
  return { s, before, escrow };
}

test('sale: transferable_by_recipient=1, cancelable_by_sender=0', () => {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1 }, 'sellable');
  const price = 2n * SOL;
  const { s, before, escrow } = sell(l, price, true);
  expectOk('accept (seller signs alone)', s);
  console.log(`[sale] logs:\n  ${s.logs.join('\n  ')}`);
  const c = decodeContract(l.vm.account(l.contract)!.data);
  const buyerTokens = ata(l.buyer.publicKey, l.mint, TOKEN);
  const sellerDelta = l.vm.lamports(l.seller.publicKey) - before.seller;
  console.log(
    `[sale] recipient=${c.recipient.toBase58()} (buyer=${l.buyer.publicKey.toBase58()}); recipient_tokens=${c.recipientTokens.toBase58()} buyerATA=${buyerTokens.toBase58()} exists=${l.vm.account(buyerTokens) !== null}; seller +${sellerDelta} (90%=${(price * 9n) / 10n}, rest is fees the seller paid); fee +${l.vm.lamports(l.fee) - before.fee}; escrow ${before.escrow} -> ${l.vm.lamports(escrow)}; buyer lamports ${before.buyer} -> ${l.vm.lamports(l.buyer.publicKey)}; treasury lamports delta ${l.vm.lamports(STREAMFLOW_TREASURY) - before.treasury}`,
  );
  assert.ok(c.recipient.equals(l.buyer.publicKey));
  assert.equal(l.vm.lamports(l.fee) - before.fee, price / 10n);
  assert.equal(l.vm.lamports(escrow), 0n);

  const sellerBack = l.vm.send([transferRecipientIx(l.seller.publicKey, l.seller.publicKey, l.contract, l.mint)], [l.seller]);
  report('seller transfer_recipient back to himself after sale', sellerBack);
  assert.match(sellerBack.err, /Custom\(103\)/);

  const early = l.vm.send([withdrawIx(l.vm, l.buyer.publicKey, l.contract)], [l.buyer]);
  report('buyer withdraw before unlock', early);
  assert.match(early.err, /Custom\(116\)/);

  l.vm.warp(Number(LOCK_SECONDS) + 10);
  const bySeller = l.vm.send([withdrawIx(l.vm, l.seller.publicKey, l.contract, l.seller.publicKey)], [l.seller]);
  report('seller withdraw naming himself after unlock', bySeller);
  assert.match(bySeller.err, /Custom\(99\)/);

  const byBuyer = l.vm.send([withdrawIx(l.vm, l.buyer.publicKey, l.contract)], [l.buyer]);
  expectOk('buyer withdraw after unlock', byBuyer);
  const acc = l.vm.account(l.contract);
  const after = acc ? decodeContract(acc.data) : null;
  console.log(
    `[sale] after buyer withdraw: buyer tokens=${tokenBalance(l.vm, buyerTokens)} seller ATA=${tokenBalance(l.vm, ata(l.seller.publicKey, l.mint, TOKEN))} escrow=${tokenBalance(l.vm, c.escrowTokens)} treasury tokens=${tokenBalance(l.vm, ata(STREAMFLOW_TREASURY, l.mint, TOKEN))} withdrawn=${after?.withdrawn} closed=${after?.closed}`,
  );
  assert.equal(tokenBalance(l.vm, buyerTokens), AMOUNT);
});

test('third party withdraw after unlock pays the current recipient', () => {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1 }, 'crank');
  expectOk('recipient transfer_recipient to buyer', l.vm.send([transferRecipientIx(l.seller.publicKey, l.buyer.publicKey, l.contract, l.mint)], [l.seller]));
  l.vm.warp(Number(LOCK_SECONDS) + 10);
  const s = l.vm.send([withdrawIx(l.vm, l.seller.publicKey, l.contract)], [l.seller]);
  expectOk('former recipient signs withdraw naming the buyer', s);
  console.log(`[crank] buyer tokens=${tokenBalance(l.vm, ata(l.buyer.publicKey, l.mint, TOKEN))} seller ATA=${tokenBalance(l.vm, ata(l.seller.publicKey, l.mint, TOKEN))}`);
  assert.equal(tokenBalance(l.vm, ata(l.buyer.publicKey, l.mint, TOKEN)), AMOUNT);
});

test('sender powers after the sale: update can only revoke, transferable_by_sender=1 lets him take the lock', () => {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1 }, 'update probe');
  expectOk('sale', sell(l, 2n * SOL, true).s);
  for (const [label, fields] of [
    ['sender sets cancelable_by_sender=1 after the sale', { cancelableBySender: 1 }],
    ['sender sets transferable_by_sender=1 after the sale', { transferableBySender: 1 }],
    ['sender sets transferable_by_recipient=0 after the sale', { transferableByRecipient: 0 }],
  ] as const) {
    const r = l.vm.send([updateIx(l.sender.publicKey, l.contract, fields)], [l.sender]);
    report(label, r);
    console.log(`[update] ${label}: ${r.logs.filter((x) => /Checking metadata|ProgramError/.test(x)).join(' | ')}; flags 457..462 now ${[...l.vm.account(l.contract)!.data.subarray(457, 463)].join(',')}`);
    assert.equal(r.ok, false);
    assert.ok(r.logs.some((x) => x.includes('Checking metadata for correctness')));
  }
  const d = l.vm.account(l.contract)!.data;
  assert.deepEqual([...d.subarray(457, 463)], [0, 0, 0, 0, 1, 0]);

  const t = makeLock({ ...NO_FLAGS, transferableByRecipient: 1, transferableBySender: 1 }, 'sender-transferable');
  const guarded = sell(t, 2n * SOL, true);
  report('accept with devsale guard on a sender-transferable lock', guarded.s);
  assert.match(guarded.s.err, /Custom\(8\)/);
  expectOk('accept without guard', t.vm.send(
    [acceptIx({ seller: t.seller.publicKey, buyer: t.buyer.publicKey, fee: t.fee, contract: t.contract, mint: t.mint, minPrice: 2n * SOL, guard: false })],
    [t.seller],
  ));
  const grab = t.vm.send([transferRecipientIx(t.sender.publicKey, t.sender.publicKey, t.contract, t.mint)], [t.sender]);
  expectOk('sender transfer_recipient to himself after the sale', grab);
  assert.ok(decodeContract(t.vm.account(t.contract)!.data).recipient.equals(t.sender.publicKey));
});

test('sender can revoke cancel and transfer powers, which makes the lock sellable', () => {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1, transferableBySender: 1, cancelableBySender: 1 }, 'revocable');
  expectOk('sender revokes cancelable_by_sender and transferable_by_sender', l.vm.send(
    [updateIx(l.sender.publicKey, l.contract, { cancelableBySender: 0, transferableBySender: 0 })],
    [l.sender],
  ));
  assert.deepEqual([...l.vm.account(l.contract)!.data.subarray(457, 463)], [0, 0, 0, 0, 1, 0]);
  expectOk('guarded sale after revocation', sell(l, 2n * SOL, true).s);
  assert.ok(decodeContract(l.vm.account(l.contract)!.data).recipient.equals(l.buyer.publicKey));
});

test('direct transfer_recipient: who may call it', () => {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1 }, 'direct');
  const byBuyer = l.vm.send([transferRecipientIx(l.buyer.publicKey, l.buyer.publicKey, l.contract, l.mint)], [l.buyer]);
  report('buyer calls transfer_recipient on a lock he does not hold', byBuyer);
  assert.equal(byBuyer.ok, false);
  const bySender = l.vm.send([transferRecipientIx(l.sender.publicKey, l.buyer.publicKey, l.contract, l.mint)], [l.sender]);
  report('sender calls transfer_recipient (transferable_by_sender=0)', bySender);
  assert.equal(bySender.ok, false);
  const before = { seller: l.vm.lamports(l.seller.publicKey), treasury: l.vm.lamports(STREAMFLOW_TREASURY) };
  const bySeller = l.vm.send([transferRecipientIx(l.seller.publicKey, l.buyer.publicKey, l.contract, l.mint)], [l.seller]);
  expectOk('recipient alone calls transfer_recipient', bySeller);
  console.log(
    `[direct] seller lamports -${before.seller - l.vm.lamports(l.seller.publicKey)} (tx fee + buyer ATA rent if created); treasury delta ${l.vm.lamports(STREAMFLOW_TREASURY) - before.treasury}; buyer ATA exists=${l.vm.account(ata(l.buyer.publicKey, l.mint, TOKEN)) !== null}`,
  );
});

test('refusal: transferable_by_recipient=0', () => {
  const l = makeLock(NO_FLAGS, 'not transferable');
  const guarded = sell(l, 2n * SOL, true);
  report('accept with devsale guard', guarded.s);
  assert.match(guarded.s.err, /Custom\(2\)/);
  const raw = l.vm.send(
    [acceptIx({ seller: l.seller.publicKey, buyer: l.buyer.publicKey, fee: l.fee, contract: l.contract, mint: l.mint, minPrice: 2n * SOL, guard: false })],
    [l.seller],
  );
  report('accept without guard (Streamflow decides)', raw);
  console.log(`[not transferable] streamflow logs:\n  ${raw.logs.filter((x) => /strmRq|Error|error|failed/.test(x)).join('\n  ')}`);
  assert.equal(raw.ok, false);
  assert.ok(decodeContract(l.vm.account(l.contract)!.data).recipient.equals(l.seller.publicKey));
});

function soldCancelable(): Lock {
  const l = makeLock({ ...NO_FLAGS, transferableByRecipient: 1, cancelableBySender: 1 }, 'sender-cancelable');
  const raw = l.vm.send(
    [acceptIx({ seller: l.seller.publicKey, buyer: l.buyer.publicKey, fee: l.fee, contract: l.contract, mint: l.mint, minPrice: 0n, guard: false })],
    [l.seller],
  );
  assert.equal(raw.ok, false);
  expectOk('bid', l.vm.send([bidIx(l.buyer.publicKey, l.contract, 2n * SOL)], [l.buyer]));
  return l;
}

const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

test('hazard: cancelable_by_sender=1 lock, sender cancels after the sale', () => {
  const g = makeLock({ ...NO_FLAGS, transferableByRecipient: 1, cancelableBySender: 1 }, 'sender-cancelable guarded');
  const guarded = sell(g, 2n * SOL, true);
  report('accept with devsale guard', guarded.s);
  assert.match(guarded.s.err, /Custom\(3\)/);

  for (const [label, warp] of [
    ['before unlock', 10],
    ['after unlock, buyer has not withdrawn', Number(LOCK_SECONDS) + 10],
  ] as const) {
    const l = soldCancelable();
    const vm = l.vm;
    const sale = vm.send(
      [acceptIx({ seller: l.seller.publicKey, buyer: l.buyer.publicKey, fee: l.fee, contract: l.contract, mint: l.mint, minPrice: 2n * SOL, guard: false })],
      [l.seller],
    );
    expectOk(`accept without guard (${label})`, sale);
    assert.ok(decodeContract(vm.account(l.contract)!.data).recipient.equals(l.buyer.publicKey));
    vm.warp(warp);
    const c = decodeContract(vm.account(l.contract)!.data);
    const keys = {
      sender: ata(c.sender, l.mint, TOKEN),
      buyer: ata(l.buyer.publicKey, l.mint, TOKEN),
      seller: ata(l.seller.publicKey, l.mint, TOKEN),
      escrow: c.escrowTokens,
      treasury: ata(STREAMFLOW_TREASURY, l.mint, TOKEN),
    };
    const bal = () => Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, tokenBalance(vm, v)]));
    const b = bal();
    const s = vm.send([cancelIx(vm, l.sender.publicKey, l.contract)], [l.sender]);
    expectOk(`sender cancel ${label}`, s);
    const a = bal();
    if (label === 'before unlock') {
      assert.equal(a.sender, 2n * AMOUNT);
      assert.equal(a.buyer, 0n);
    } else {
      assert.equal(a.buyer, AMOUNT);
      assert.equal(a.sender, b.sender);
    }
    const acc = vm.account(l.contract);
    const after = acc && acc.data.length >= 819 ? decodeContract(acc.data) : null;
    console.log(
      `[cancel ${label}] token balances before ${JSON.stringify(b, big)} after ${JSON.stringify(a, big)}; contract len=${acc?.data.length ?? 'gone'} canceledAt=${after?.canceledAt} closed=${after?.closed}`,
    );
  }
});
