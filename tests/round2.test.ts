import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { PUMP, bondingCurve, creatorVault, pumpGlobal, sharingConfig } from '../scripts/pump.ts';
import { Vm, fixtures } from './harness.ts';
import { decode, idls, show } from './idl.ts';
import * as ix from './ix.ts';
import { SOL, expectOk, launch, report } from './coin.ts';
import { TransactionInstruction } from '@solana/web3.js';
import { disc, u64 } from './harness.ts';
import { findEvents } from './idl.ts';
import { ammCreatorVaultAuthority as ammCreatorVaultAuthorityKey, pumpEventAuthority } from '../scripts/pump.ts';

const holderRewardsPda = (mint: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('holder-rewards'), mint.toBuffer()], PUMP)[0];

const curveOf = (vm: Vm, mint: PublicKey) => decode(idls.pump, 'BondingCurve', vm.account(bondingCurve(mint))!.data) as Record<string, any>;
const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const CURVE_KEYS = ['creator', 'creator_fee_bps', 'can_edit_creator_fee', 'is_holder_reward', 'tax_exempt_creator', 'quote_mint', 'complete', '__truncatedAt', '__length'];

test('globals', () => {
  const vm = new Vm();
  const g = decode(idls.pump, 'Global', vm.account(pumpGlobal)!.data);
  console.log(`[globals] fixtures slot ${fixtures.slot}: pump Global ${show(pick(g, ['creator_fee_configurable', 'min_configurable_creator_fee_bps', 'max_configurable_creator_fee_bps', 'is_holder_reward_enabled', 'creator_fee_basis_points', 'fee_basis_points', 'admin_set_creator_authority']))}`);
});

test('R1: holder-reward coin', () => {
  for (const variant of [
    { label: 'holder_reward, creator_fee_bps omitted(0)', creatorFeeBps: 0n },
    { label: 'holder_reward, creator_fee_bps=50 (inside live 30..100)', creatorFeeBps: 50n },
    { label: 'holder_reward, creator_fee_bps=500 (above live max 100)', creatorFeeBps: 500n },
  ]) {
    const vm = new Vm();
    const dev = Keypair.generate();
    const mintKp = Keypair.generate();
    vm.airdrop(dev.publicKey, 10n * SOL);
    const s = vm.send([ix.createV2(mintKp.publicKey, dev.publicKey, dev.publicKey, { isHolderReward: true, creatorFeeBps: variant.creatorFeeBps })], [dev, mintKp]);
    report(`R1 create_v2 ${variant.label}`, s);
    if (!s.ok) continue;
    const c = curveOf(vm, mintKp.publicKey);
    console.log(`[R1 ${variant.label}] curve ${show(pick(c, CURVE_KEYS))} holderRewardsPda=${holderRewardsPda(mintKp.publicKey).toBase58()} dev=${dev.publicKey.toBase58()}`);
  }
});

test('R1: holder-reward coin fees and fee sharing', () => {
  const c = launch({ isHolderReward: true });
  const hr = holderRewardsPda(c.mint);
  const devVault = creatorVault(c.creator.publicKey);
  const hrVault = creatorVault(hr);
  const before = { dev: c.vm.lamports(c.creator.publicKey), devVault: c.vm.lamports(devVault), hrVault: c.vm.lamports(hrVault) };
  expectOk('R1 buy on holder-reward coin', c.buy());
  console.log(`[R1 fees] after one buy: creator_vault(holder-rewards PDA ${hr.toBase58()}) ${before.hrVault} -> ${c.vm.lamports(hrVault)}; creator_vault(dev) ${before.devVault} -> ${c.vm.lamports(devVault)}; dev wallet ${before.dev} -> ${c.vm.lamports(c.creator.publicKey)}`);
  assert.ok(c.vm.lamports(hrVault) > before.hrVault);
  assert.equal(c.vm.lamports(devVault), 0n);

  const s = c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]);
  report('R1 create_fee_sharing_config payer=dev on holder-reward coin', s);
  assert.equal(s.ok, false);
  assert.equal(c.vm.account(sharingConfig(c.mint)), null);
});

export function patchPumpAdmin(vm: Vm, admin: PublicKey) {
  const acc = vm.account(pumpGlobal)!;
  const data = Buffer.from(acc.data);
  admin.toBuffer().copy(data, 418);
  vm.setAccount(pumpGlobal, { lamports: acc.lamports, owner: acc.owner, data });
  const g = decode(idls.pump, 'Global', data);
  assert.equal(g.admin_set_creator_authority, admin.toBase58());
}

test('R1 (simulated pump.fun admin): admin_set_creator_authority creates a SharingConfig on a holder-reward coin', () => {
  const c = launch({ isHolderReward: true });
  const admin = Keypair.generate();
  c.vm.airdrop(admin.publicKey, SOL);
  patchPumpAdmin(c.vm, admin.publicKey);
  const s = c.vm.send([ix.createFeeSharingConfig(admin.publicKey, c.mint)], [admin]);
  report('R1 create_fee_sharing_config payer=patched admin_set_creator_authority on holder-reward coin', s);
  if (s.ok) console.log(`[R1 admin] sharing config ${show(ix.decodeSharingConfig(c.vm.account(sharingConfig(c.mint))!.data))}`);
});

import * as amm from './amm.ts';
import { TOKEN, TOKEN_2022, WSOL, ata, ammGlobalConfig } from '../scripts/pump.ts';
import type { Coin } from './coin.ts';

export function ammGlobals(vm: Vm) {
  return decode(idls.amm, 'GlobalConfig', vm.account(ammGlobalConfig)!.data) as Record<string, any>;
}

export function graduate(c: Coin) {
  const curve = curveOf(c.vm, c.mint);
  c.vm.airdrop(c.trader.publicKey, 1000n * SOL);
  const s1 = c.buy(500n * SOL, BigInt(curve.real_token_reserves));
  report('graduate: buy remaining curve', s1);
  const after = curveOf(c.vm, c.mint);
  console.log(`[graduate] complete=${after.complete} real_token_reserves=${after.real_token_reserves} real_quote_reserves=${after.real_quote_reserves}`);
  const g = decode(idls.pump, 'Global', c.vm.account(pumpGlobal)!.data) as Record<string, any>;
  const withdraw = new PublicKey(g.withdraw_authority);
  c.vm.airdrop(withdraw, SOL);
  c.vm.warp(2);
  const s2 = c.vm.send([amm.migrateV2(c.mint, c.trader.publicKey, withdraw)], [c.trader]);
  report('graduate: migrate_v2', s2);
  return { buy: s1, migrate: s2 };
}

export function poolOf(vm: Vm, mint: PublicKey) {
  return decode(idls.amm, 'Pool', vm.account(amm.canonicalPool(mint))!.data) as Record<string, any>;
}

const tokenAmount = (vm: Vm, account: PublicKey) => {
  const a = vm.account(account);
  return a ? a.data.readBigUInt64LE(64) : null;
};

function sellToBuyer(c: Coin, price: bigint) {
  expectOk('create_fee_sharing_config (dev)', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]));
  const keys = ix.updateFeeSharesKeys(c.creator.publicKey, c.mint, [c.creator.publicKey]);
  const accept = viaProbe(c, Buffer.from([1]), keys, { tag: 1, buyer: c.buyer, seller: c.creator.publicKey, price });
  expectOk('sale: buyer pays dev, dev-signed update_fee_shares -> buyer 10000', c.vm.send([accept], [c.buyer, c.creator]));
  const cfg = c.config();
  assert.ok(cfg.shareholders[0]!.address.equals(c.buyer.publicKey) && cfg.adminRevoked);
}

function ammSetup(c: Coin) {
  const ag = ammGlobals(c.vm);
  const protocol = new PublicKey(ag.protocol_fee_recipients[0]);
  const buyback = new PublicKey(ag.buyback_fee_recipients[0]);
  const ixs = [protocol, buyback].map((o) => ix.createAta(c.trader.publicKey, o, WSOL, TOKEN));
  expectOk('amm setup: fee recipient WSOL ATAs + trader WSOL', c.vm.send([...ixs, ...amm.wrapSol(c.trader.publicKey, 100n * SOL)], [c.trader]));
  return { protocol, buyback };
}

function ammBuyOnce(c: Coin, fees: { protocol: PublicKey; buyback: PublicKey }, baseOut: bigint) {
  const pool = poolOf(c.vm, c.mint);
  const s = c.vm.send(
    [amm.ammBuy({ mint: c.mint, user: c.trader.publicKey, coinCreator: new PublicKey(pool.coin_creator), protocolFeeRecipient: fees.protocol, buybackFeeRecipient: fees.buyback, baseOut, maxQuoteIn: 50n * SOL })],
    [c.trader],
  );
  return s;
}

function tierFor(mcap: bigint) {
  const fc = decode(idls.fees, 'FeeConfig', c0.vm.account(ammFeeConfigKey)!.data) as Record<string, any>;
  const tiers = fc.fee_tiers as { market_cap_lamports_threshold: bigint; fees: Record<string, bigint> }[];
  let pickT = tiers[0]!;
  for (const t of tiers) if (mcap >= t.market_cap_lamports_threshold) pickT = t;
  return { tier: pickT, index: tiers.indexOf(pickT), count: tiers.length };
}

import { ammFeeConfig as ammFeeConfigKey } from '../scripts/pump.ts';
import { viaProbe } from './coin.ts';
const c0 = { vm: new Vm() };

test('R2 + R3: after the sale, fee-rate changes, graduation, PumpSwap fees to the buyer', () => {
  const c = launch();
  const curve0 = curveOf(c.vm, c.mint);
  console.log(`[R2 default create_v2] curve ${show(pick(curve0, CURVE_KEYS))}`);
  expectOk('pre-sale buy', c.buy());
  sellToBuyer(c, 2n * SOL);
  const sc = sharingConfig(c.mint);

  const ucfc = (signer: Keypair) =>
    new TransactionInstruction({
      programId: PUMP,
      data: Buffer.concat([disc('update_creator_fee_config'), Buffer.from([1]), u64(300n), u64(1n)]),
      keys: [
        { pubkey: pumpGlobal, isSigner: false, isWritable: true },
        { pubkey: signer.publicKey, isSigner: true, isWritable: true },
        { pubkey: pumpEventAuthority, isSigner: false, isWritable: false },
        { pubkey: PUMP, isSigner: false, isWritable: false },
      ],
    });
  for (const [who, kp] of [['dev', c.creator], ['buyer', c.buyer]] as const) {
    report(`R2 curve: pump update_creator_fee_config signed by ${who}`, c.vm.send([ucfc(kp)], [kp]));
  }
  console.log(`[R2 curve after attempts] ${show(pick(curveOf(c.vm, c.mint), CURVE_KEYS))}`);

  const g = graduate(c);
  assert.ok(g.migrate.ok);
  const pool0 = poolOf(c.vm, c.mint);
  console.log(`[R3 pool after migrate_v2] coin_creator=${pool0.coin_creator} sharing_config=${sc.toBase58()} creator_fee_bps=${pool0.creator_fee_bps} can_edit_creator_fee=${pool0.can_edit_creator_fee} is_holder_reward=${pool0.is_holder_reward} virtual_quote_reserves=${pool0.virtual_quote_reserves}`);
  const mpc = c.vm.send([amm.migratePoolCoinCreator(c.mint)], [c.trader]);
  report('R2 migrate_pool_coin_creator', mpc);
  console.log(`[R2 pool.coin_creator after migrate_pool_coin_creator] ${poolOf(c.vm, c.mint).coin_creator}`);

  for (const [who, kp, withSc] of [['dev', c.creator, true], ['dev', c.creator, false], ['buyer', c.buyer, true], ['buyer', c.buyer, false]] as const) {
    const s = c.vm.send([amm.setCoinCreatorFeeBps(kp.publicKey, c.mint, 250n, withSc ? sc : undefined)], [kp]);
    report(`R2 set_coin_creator_fee_bps(250) signed by ${who}${withSc ? ' + sharing_config remaining' : ''}`, s);
  }
  const adm = c.vm.send([amm.adminSetCoinCreatorFeeEditable(c.creator.publicKey, c.mint)], [c.creator]);
  report('R2 admin_set_coin_creator_fee_editable signed by dev', adm);
  console.log(`[R2 pool after set attempts] creator_fee_bps=${poolOf(c.vm, c.mint).creator_fee_bps} can_edit=${poolOf(c.vm, c.mint).can_edit_creator_fee}`);

  const fees = ammSetup(c);
  const cvaAta = ata(ammCreatorVaultAuthorityKey(sc), WSOL, TOKEN);
  for (let i = 0; i < 3; i++) {
    const before = { cva: tokenAmount(c.vm, cvaAta), pool: poolOf(c.vm, c.mint).creator_fees };
    const s = ammBuyOnce(c, fees, 2_000_000_000_000n);
    report(`R3 PumpSwap buy #${i + 1}`, s);
    assert.ok(s.ok, s.logs.join('\n'));
    const ev = findEvents(idls.amm, 'BuyEvent', s.payloads)[0] as Record<string, any>;
    assert.equal(ev.coin_creator, sc.toBase58());
    const after = poolOf(c.vm, c.mint);
    const supply = BigInt(ev.base_supply ?? 0);
    const q = BigInt(ev.pool_quote_token_reserves);
    const b = BigInt(ev.pool_base_token_reserves);
    const vq = BigInt(ev.virtual_quote_reserves ?? 0);
    const mcapReal = (q * supply) / b;
    const mcapVirt = ((q + vq) * supply) / b;
    const tReal = tierFor(mcapReal);
    const tVirt = tierFor(mcapVirt);
    console.log(`[R3 buy #${i + 1}] event coin_creator_fee_basis_points=${ev.coin_creator_fee_basis_points} coin_creator_fee=${ev.coin_creator_fee} lp_bps=${ev.lp_fee_basis_points} protocol_bps=${ev.protocol_fee_basis_points} buyback_bps=${ev.buyback_fee_basis_points} quote_in=${ev.quote_amount_in} creator_fee_unclaimed=${ev.creator_fee_unclaimed} coin_creator=${ev.coin_creator}`);
    console.log(`[R3 buy #${i + 1}] mcap(real quote)=${mcapReal} -> tier ${tReal.index}/${tReal.count} ${show(tReal.tier)}; mcap(real+virtual quote)=${mcapVirt} -> tier ${tVirt.index}/${tVirt.count} ${show(tVirt.tier)}`);
    console.log(`[R3 buy #${i + 1}] coin_creator_vault_ata WSOL ${before.cva} -> ${tokenAmount(c.vm, cvaAta)}; pool.creator_fees ${before.pool} -> ${after.creator_fees}`);
  }

  const pumpVault = creatorVault(sc);
  const pv0 = c.vm.lamports(pumpVault);
  const t = c.vm.send([amm.transferCreatorFeesToPump(sc)], [c.trader]);
  report('R3 transfer_creator_fees_to_pump', t);
  console.log(`[R3 transfer] pump creator_vault(sharing_config) ${pv0} -> ${c.vm.lamports(pumpVault)}; cva ATA now ${tokenAmount(c.vm, cvaAta)}; pool.creator_fees ${poolOf(c.vm, c.mint).creator_fees}`);
  const b0 = c.vm.lamports(c.buyer.publicKey);
  const d = c.vm.send([ix.distributeCreatorFees(c.mint, [c.buyer.publicKey])], [c.trader]);
  report('R3 distribute_creator_fees', d);
  console.log(`[R3 distribute] buyer +${c.vm.lamports(c.buyer.publicKey) - b0}; pump vault now ${c.vm.lamports(pumpVault)}`);
  assert.ok(t.ok && d.ok && c.vm.lamports(c.buyer.publicKey) > b0);
});

test('R2: admin_cto after the sale (bonding curve)', () => {
  const c = launch();
  expectOk('pre-sale buy', c.buy());
  sellToBuyer(c, 2n * SOL);
  const sc = sharingConfig(c.mint);
  const hr = holderRewardsPda(c.mint);
  const cto = (admin: Keypair, o: { creatorFeeBps?: bigint; newCreator?: PublicKey }) =>
    c.vm.send([amm.adminCto({ admin: admin.publicKey, mint: c.mint, currentCreator: sc, holderRewardsPda: hr, ...o })], [admin]);
  report('R2 admin_cto(creator_fee_bps=50) signed by dev', cto(c.creator, { creatorFeeBps: 50n }));
  report('R2 admin_cto(creator_fee_bps=50) signed by buyer', cto(c.buyer, { creatorFeeBps: 50n }));
  const admin = Keypair.generate();
  c.vm.airdrop(admin.publicKey, SOL);
  patchPumpAdmin(c.vm, admin.publicKey);
  report('R2 admin_cto(creator_fee_bps=50) signed by SIMULATED admin_set_creator_authority', cto(admin, { creatorFeeBps: 50n }));
  console.log(`[R2 curve after fee attempts] ${show(pick(curveOf(c.vm, c.mint), CURVE_KEYS))}`);
  const thief = Keypair.generate().publicKey;
  report('R2 admin_cto(creator_fee_bps=50, new_creator=X) signed by SIMULATED admin_set_creator_authority', cto(admin, { creatorFeeBps: 50n, newCreator: thief }));
  const s = cto(admin, { newCreator: thief });
  report('R2 admin_cto(new_creator=X) signed by SIMULATED admin_set_creator_authority', s);
  if (s.ok) {
    const cfg = c.config();
    console.log(`[R2 after simulated CTO] sharing_config shareholders=${cfg.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)} admin=${cfg.admin.toBase58()} admin_revoked=${cfg.adminRevoked} version=${cfg.version}; X=${thief.toBase58()} buyer=${c.buyer.publicKey.toBase58()}; curve creator=${curveOf(c.vm, c.mint).creator}`);
  }
});

test('R4: partial split buyer 7000 / dev 3000 written by our CPI', () => {
  const c = launch();
  expectOk('create_fee_sharing_config (dev)', c.vm.send([ix.createFeeSharingConfig(c.creator.publicKey, c.mint)], [c.creator]));
  expectOk('pre-sale buy', c.buy());
  const keys = ix.updateFeeSharesKeys(c.creator.publicKey, c.mint, [c.creator.publicKey]);
  const payload = Buffer.concat([Buffer.from([1]), Buffer.from([0x58, 0x1b]), c.creator.publicKey.toBuffer()]);
  const accept = viaProbe(c, payload, keys, { tag: 2, buyer: c.buyer, seller: c.creator.publicKey, price: SOL });
  const s = c.vm.send([accept], [c.buyer, c.creator]);
  expectOk('R4 accept with 7000/3000', s);
  const cfg = c.config();
  console.log(`[R4 config] ${cfg.shareholders.map((h) => `${h.address.toBase58()}:${h.bps}`)} admin_revoked=${cfg.adminRevoked} (buyer ${c.buyer.publicKey.toBase58()}, dev ${c.creator.publicKey.toBase58()})`);
  assert.deepEqual(cfg.shareholders.map((h) => [h.address.toBase58(), h.bps]), [[c.buyer.publicKey.toBase58(), 7000], [c.creator.publicKey.toBase58(), 3000]]);
  expectOk('post-sale buy', c.buy());
  const vault = c.vault();
  const b0 = c.vm.lamports(c.buyer.publicKey);
  const d0 = c.vm.lamports(c.creator.publicKey);
  const d = c.vm.send([ix.distributeCreatorFees(c.mint, [c.buyer.publicKey, c.creator.publicKey])], [c.trader]);
  expectOk('R4 distribute_creator_fees', d);
  const gb = c.vm.lamports(c.buyer.publicKey) - b0;
  const gd = c.vm.lamports(c.creator.publicKey) - d0;
  console.log(`[R4 distribute] vault ${vault} -> ${c.vault()}; buyer +${gb}, dev +${gd}, ratio buyer/(buyer+dev) = ${Number(gb) / Number(gb + gd)}`);
  assert.ok(gb > 0n && gd > 0n);
  const wrongOrder = c.vm.send([ix.distributeCreatorFees(c.mint, [c.creator.publicKey, c.buyer.publicKey])], [c.trader]);
  report('R4 distribute with shareholders in the wrong order', wrongOrder);
});
