import assert from 'node:assert/strict';
import { Keypair, PublicKey } from '@solana/web3.js';
import { TOKEN, WSOL, ammGlobalConfig, ata, bondingCurve, pumpGlobal } from '../../scripts/pump.ts';
import { decodeContract } from '../../scripts/streamflow.ts';
import * as amm from '../amm.ts';
import { type Coin, SOL, expectOk, launch } from '../coin.ts';
import { Vm, type Sent } from '../harness.ts';
import { decode, idls } from '../idl.ts';
import * as ix from '../ix.ts';
import { type LockFlags, createLockIx, putMint, putTokenAccount } from '../streamflow.ts';
import { addDevsale, addStreamflow } from './program.ts';

export const curveOf = (vm: Vm, mint: PublicKey) =>
  decode(idls.pump, 'BondingCurve', vm.account(bondingCurve(mint))!.data) as Record<string, any>;

export const poolOf = (vm: Vm, mint: PublicKey) =>
  decode(idls.amm, 'Pool', vm.account(amm.canonicalPool(mint))!.data) as Record<string, any>;

export function expectAnchor(label: string, s: Sent, code: number) {
  assert.equal(s.ok, false, `${label} unexpectedly succeeded`);
  assert.match(s.err, new RegExp(`Custom\\(${code}\\)`), `${label}: ${s.err}\n${s.logs.filter((l) => /Error/.test(l)).join('\n')}`);
}

export function feeCoin(opts: { isHolderReward?: boolean } = {}): Coin {
  const c = launch(opts);
  addDevsale(c.vm);
  return c;
}

export function createConfig(c: Coin) {
  expectOk('dev creates SharingConfig', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]));
}

export function graduate(c: Coin) {
  const curve = curveOf(c.vm, c.mint);
  c.vm.airdrop(c.trader.publicKey, 1000n * SOL);
  expectOk('graduate: buy the rest of the curve', c.buy(500n * SOL, BigInt(curve.real_token_reserves)));
  assert.equal(curveOf(c.vm, c.mint).complete, true);
  const g = decode(idls.pump, 'Global', c.vm.account(pumpGlobal)!.data) as Record<string, any>;
  const withdraw = new PublicKey(g.withdraw_authority);
  c.vm.airdrop(withdraw, SOL);
  c.vm.warp(2);
  expectOk('graduate: migrate_v2', c.vm.send([amm.migrateV2(c.mint, c.trader.publicKey, withdraw)], [c.trader]));
}

export function ammBuy(c: Coin) {
  const ag = decode(idls.amm, 'GlobalConfig', c.vm.account(ammGlobalConfig)!.data) as Record<string, any>;
  const protocol = new PublicKey(ag.protocol_fee_recipients[0]);
  const buyback = new PublicKey(ag.buyback_fee_recipients[0]);
  const setup = [protocol, buyback]
    .filter((o) => !c.vm.account(ata(o, WSOL, TOKEN)))
    .map((o) => ix.createAta(c.trader.publicKey, o, WSOL, TOKEN));
  if (!c.vm.account(ata(c.trader.publicKey, WSOL, TOKEN))) setup.push(...amm.wrapSol(c.trader.publicKey, 100n * SOL));
  if (setup.length) expectOk('amm setup', c.vm.send(setup, [c.trader]));
  const pool = poolOf(c.vm, c.mint);
  c.vm.warp(1);
  return c.vm.send(
    [
      amm.ammBuy({
        mint: c.mint,
        user: c.trader.publicKey,
        coinCreator: new PublicKey(pool.coin_creator),
        protocolFeeRecipient: protocol,
        buybackFeeRecipient: buyback,
        baseOut: 2_000_000_000_000n,
        maxQuoteIn: 50n * SOL,
      }),
    ],
    [c.trader],
  );
}

export interface Lock {
  vm: Vm;
  sender: Keypair;
  seller: Keypair;
  buyer: Keypair;
  payer: Keypair;
  mint: PublicKey;
  contract: PublicKey;
  amount: bigint;
  unlockAt: bigint;
}

export const LOCK_SECONDS = 1000n;

export function makeLock(flags: LockFlags, amount = 1_000_000_000n, cliffAmount = amount): Lock {
  const vm = new Vm();
  addStreamflow(vm);
  addDevsale(vm);
  const [sender, seller, buyer, payer, metadata] = [0, 0, 0, 0, 0].map(() => Keypair.generate()) as [Keypair, Keypair, Keypair, Keypair, Keypair];
  const mint = Keypair.generate().publicKey;
  vm.airdrop(sender.publicKey, 10n * SOL);
  vm.airdrop(seller.publicKey, SOL);
  vm.airdrop(buyer.publicKey, 10n * SOL);
  vm.airdrop(payer.publicKey, 10n * SOL);
  putMint(vm, mint, sender.publicKey, 2n * amount);
  putTokenAccount(vm, sender.publicKey, mint, 2n * amount);
  const unlockAt = vm.svm.getClock().unixTimestamp + LOCK_SECONDS;
  const create = createLockIx({ sender: sender.publicKey, recipient: seller.publicKey, metadata: metadata.publicKey, mint, amount, unlockAt, flags });
  create.data.writeBigUInt64LE(cliffAmount, 48);
  expectOk('streamflow create', vm.send([create], [sender, metadata]));
  assert.ok(decodeContract(vm.account(metadata.publicKey)!.data).recipient.equals(seller.publicKey));
  return { vm, sender, seller, buyer, payer, mint, contract: metadata.publicKey, amount, unlockAt };
}

export function patchByte(vm: Vm, key: PublicKey, offset: number, value: number) {
  const a = vm.account(key)!;
  const data = Buffer.from(a.data);
  data[offset] = value;
  vm.setAccount(key, { lamports: a.lamports, owner: a.owner, data });
}

export function patchOwner(vm: Vm, key: PublicKey, owner: PublicKey) {
  const a = vm.account(key)!;
  vm.setAccount(key, { lamports: a.lamports, owner, data: a.data });
}
