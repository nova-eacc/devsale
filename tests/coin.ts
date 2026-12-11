import assert from 'node:assert/strict';
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { PUMP_FEES, TOKEN_2022, creatorVault, pumpGlobal, sharingConfig } from '../scripts/pump.ts';
import { Vm, type Sent } from './harness.ts';
import * as ix from './ix.ts';

export const SOL = BigInt(LAMPORTS_PER_SOL);

export function report(label: string, s: Sent) {
  const lines = s.logs.filter((l) => /AnchorError|Error Code|failed:|insufficient|uninitialized|Instruction: /i.test(l));
  console.log(`[${label}] ok=${s.ok} err=${s.err} cu=${s.cu}\n  ${lines.join('\n  ')}`);
}

export function expectOk(label: string, s: Sent) {
  report(label, s);
  assert.ok(s.ok, `${label} failed: ${s.err}\n${s.logs.join('\n')}`);
}

export function expectCustom(label: string, s: Sent, code: number) {
  report(label, s);
  assert.equal(s.ok, false, `${label} unexpectedly succeeded`);
  assert.match(s.err, new RegExp(`Custom\\(${code}\\)`), `${label}: ${s.err}`);
}

export interface Coin {
  vm: Vm;
  mint: PublicKey;
  creator: Keypair;
  trader: Keypair;
  buyer: Keypair;
  pda: PublicKey;
  buy(maxSol?: bigint, amount?: bigint): Sent;
  config(): ReturnType<typeof ix.decodeSharingConfig>;
  vault(): bigint;
}

export function launch(opts: { creatorIsPda?: boolean; creatorFeeBps?: bigint; isHolderReward?: boolean } = {}): Coin {
  const vm = new Vm();
  const creator = Keypair.generate();
  const trader = Keypair.generate();
  const buyer = Keypair.generate();
  const mintKp = Keypair.generate();
  const mint = mintKp.publicKey;
  const pda = ix.probeAuthority(mint);
  vm.airdrop(creator.publicKey, 10n * SOL);
  vm.airdrop(trader.publicKey, 1000n * SOL);
  vm.airdrop(buyer.publicKey, 10n * SOL);
  const curveCreator = opts.creatorIsPda ? pda : creator.publicKey;
  expectOk('create_v2', vm.send([ix.createV2(mint, creator.publicKey, curveCreator, opts)], [creator, mintKp]));
  vm.warp(5);
  const global = vm.account(pumpGlobal)!.data;
  vm.airdrop(ix.globalFeeRecipient(global), SOL);
  vm.airdrop(ix.globalBuybackFeeRecipient(global), SOL);
  let ataMade = false;
  const coin: Coin = {
    vm,
    mint,
    creator,
    trader,
    buyer,
    pda,
    buy(maxSol = 2n * SOL, amount = 20_000_000_000_000n) {
      const curve = vm.account(PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), mint.toBuffer()], new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'))[0])!.data;
      const ixs = [];
      if (!ataMade) {
        ixs.push(ix.createAta(trader.publicKey, trader.publicKey, mint, TOKEN_2022));
        ataMade = true;
      }
      ixs.push(
        ix.buy({
          mint,
          user: trader.publicKey,
          feeRecipient: ix.globalFeeRecipient(global),
          buybackFeeRecipient: ix.globalBuybackFeeRecipient(global),
          curveCreator: ix.curveCreator(curve),
          amount,
          maxSol,
        }),
      );
      vm.warp(1);
      return vm.send(ixs, [trader]);
    },
    config() {
      return ix.decodeSharingConfig(vm.account(sharingConfig(mint))!.data);
    },
    vault() {
      return vm.lamports(creatorVault(sharingConfig(mint)));
    },
  };
  return coin;
}

export function viaProbe(c: Coin, payload: Buffer, keys: ReturnType<typeof ix.updateFeeSharesKeys>, opts: { tag?: 0 | 1 | 2; buyer?: Keypair; seller?: PublicKey; price?: bigint; target?: PublicKey } = {}) {
  return ix.probe({
    tag: opts.tag ?? 0,
    buyer: (opts.buyer ?? c.trader).publicKey,
    buyerSigns: Boolean(opts.price && opts.price > 0n),
    seller: opts.seller ?? c.trader.publicKey,
    lamports: opts.price ?? 0n,
    mint: c.mint,
    target: opts.target ?? PUMP_FEES,
    payload,
    cpiKeys: keys,
  });
}

export function pdaCreatesSharingConfig(c: Coin) {
  c.vm.airdrop(c.pda, SOL);
  const create = ix.createFeeSharingConfig(c.pda, c.mint);
  return c.vm.send([viaProbe(c, create.data, create.keys)], [c.trader]);
}

