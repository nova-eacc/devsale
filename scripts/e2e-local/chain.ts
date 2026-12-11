import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { ATA, SYSTEM, TOKEN, TOKEN_2022, ata, bondingCurve, pumpGlobal } from '../pump.ts';
import { str, u64 } from '../../tests/harness.ts';
import * as ix from '../../tests/ix.ts';
import * as amm from '../../tests/amm.ts';
import { NO_FLAGS, createLockIx, type LockFlags } from '../../tests/streamflow.ts';

export const SOL = BigInt(LAMPORTS_PER_SOL);

export const keypairFromSeed = (seed: Buffer) => Keypair.fromSeed(seed);
export const seedOf = (kp: Keypair) => Buffer.from(kp.secretKey.subarray(0, 32)).toString('base64');

export async function send(conn: Connection, ixs: TransactionInstruction[], signers: Keypair[], label: string): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: signers[0]!.publicKey,
    recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  tx.sign(signers);
  let sig: string;
  try {
    sig = await conn.sendTransaction(tx, { skipPreflight: false, preflightCommitment: 'confirmed' });
  } catch (e) {
    const err = e as { logs?: string[]; getLogs?: (c: Connection) => Promise<string[]> };
    const logs = err.logs ?? (await err.getLogs?.(conn).catch(() => [])) ?? [];
    throw new Error(`${label} failed: ${(e as Error).message}\n${logs.join('\n')}`);
  }
  const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
  if (res.value.err) throw new Error(`${label} failed on chain: ${JSON.stringify(res.value.err)}`);
  return sig;
}

export async function airdrop(conn: Connection, to: PublicKey, lamports: bigint) {
  const sig = await conn.requestAirdrop(to, Number(lamports));
  const bh = await conn.getLatestBlockhash('confirmed');
  await conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
}

export const transfer = (from: PublicKey, to: PublicKey, lamports: bigint) =>
  SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });

async function data(conn: Connection, key: PublicKey): Promise<Buffer> {
  const a = await conn.getAccountInfo(key, 'confirmed');
  if (!a) throw new Error(`account ${key.toBase58()} missing`);
  return Buffer.from(a.data);
}

/** pump `create_v2` with a chosen name and symbol; the account list comes from the proven test builder. */
export function createCoinIx(p: { mint: PublicKey; user: PublicKey; name: string; symbol: string; holderReward?: boolean; cashback?: boolean }) {
  const base = ix.createV2(p.mint, p.user, p.user, { isHolderReward: p.holderReward });
  const d = Buffer.concat([
    base.data.subarray(0, 8),
    str(p.name),
    str(p.symbol),
    str('https://example.invalid/m.json'),
    p.user.toBuffer(),
    Buffer.from([0]),
    Buffer.from([p.cashback ? 1 : 0]),
    u64(0n),
    Buffer.from([p.holderReward ? 1 : 0]),
  ]);
  return new TransactionInstruction({ programId: base.programId, keys: base.keys, data: d });
}

export async function createCoin(conn: Connection, creator: Keypair, o: { name: string; symbol: string; holderReward?: boolean; cashback?: boolean }) {
  const mint = Keypair.generate();
  await send(conn, [createCoinIx({ mint: mint.publicKey, user: creator.publicKey, ...o })], [creator, mint], `create ${o.symbol}`);
  return mint.publicKey;
}

/** Buys on the bonding curve, which pays the creator fee into the coin's creator vault. */
export async function buyOnCurve(conn: Connection, trader: Keypair, mint: PublicKey, p: { amount?: bigint; maxSol?: bigint } = {}) {
  const g = await data(conn, pumpGlobal);
  const curve = await data(conn, bondingCurve(mint));
  const ixs: TransactionInstruction[] = [];
  if (!(await conn.getAccountInfo(ata(trader.publicKey, mint, TOKEN_2022), 'confirmed'))) ixs.push(ix.createAta(trader.publicKey, trader.publicKey, mint, TOKEN_2022));
  ixs.push(
    ix.buy({
      mint,
      user: trader.publicKey,
      feeRecipient: ix.globalFeeRecipient(g),
      buybackFeeRecipient: ix.globalBuybackFeeRecipient(g),
      curveCreator: ix.curveCreator(curve),
      amount: p.amount ?? 20_000_000_000_000n,
      maxSol: p.maxSol ?? 5n * SOL,
    }),
  );
  return send(conn, ixs, [trader], `buy ${mint.toBase58().slice(0, 6)}`);
}

/** Funds the global fee recipients so the first trade's small fee transfers stay rent exempt. */
export async function fundPumpRecipients(conn: Connection, payer: Keypair) {
  const g = await data(conn, pumpGlobal);
  await send(conn, [transfer(payer.publicKey, ix.globalFeeRecipient(g), SOL), transfer(payer.publicKey, ix.globalBuybackFeeRecipient(g), SOL)], [payer], 'fund pump recipients');
}

const WITHDRAW_AUTHORITY_OFFSET = 8 + 1 + 32 + 32 + 8 * 5;

/** Buys the rest of the curve, then migrates the coin to its canonical PumpSwap pool. */
export async function graduate(conn: Connection, trader: Keypair, mint: PublicKey) {
  const curve = await data(conn, bondingCurve(mint));
  const realTokenReserves = curve.readBigUInt64LE(8 + 16);
  await buyOnCurve(conn, trader, mint, { amount: realTokenReserves, maxSol: 500n * SOL });
  const g = await data(conn, pumpGlobal);
  const withdraw = new PublicKey(g.subarray(WITHDRAW_AUTHORITY_OFFSET, WITHDRAW_AUTHORITY_OFFSET + 32));
  if (!(await conn.getAccountInfo(withdraw, 'confirmed'))) await send(conn, [transfer(trader.publicKey, withdraw, SOL)], [trader], 'fund withdraw authority');
  await send(conn, [amm.migrateV2(mint, trader.publicKey, withdraw)], [trader], 'migrate_v2');
}

export async function distribute(conn: Connection, payer: Keypair, mint: PublicKey, shareholders: PublicKey[]) {
  return send(conn, [ix.distributeCreatorFees(mint, shareholders)], [payer], 'distribute_creator_fees');
}

/** A classic SPL mint with `amount` minted to the authority's ATA. */
export async function createSplMint(conn: Connection, authority: Keypair, decimals: number, amount: bigint) {
  const mint = Keypair.generate();
  const rent = await conn.getMinimumBalanceForRentExemption(82);
  const initMint = new TransactionInstruction({
    programId: TOKEN,
    keys: [{ pubkey: mint.publicKey, isSigner: false, isWritable: true }],
    data: Buffer.concat([Buffer.from([20, decimals]), authority.publicKey.toBuffer(), Buffer.from([0])]),
  });
  const owned = ata(authority.publicKey, mint.publicKey, TOKEN);
  const createAta = ix.createAta(authority.publicKey, authority.publicKey, mint.publicKey, TOKEN);
  const mintTo = new TransactionInstruction({
    programId: TOKEN,
    keys: [
      { pubkey: mint.publicKey, isSigner: false, isWritable: true },
      { pubkey: owned, isSigner: false, isWritable: true },
      { pubkey: authority.publicKey, isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([Buffer.from([7]), u64(amount)]),
  });
  await send(
    conn,
    [SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: mint.publicKey, lamports: rent, space: 82, programId: TOKEN }), initMint, createAta, mintTo],
    [authority, mint],
    'create spl mint',
  );
  return mint.publicKey;
}

/** A Streamflow lock from `sender` to `recipient` that unlocks all at once after `seconds`. */
export async function createLock(
  conn: Connection,
  p: { sender: Keypair; recipient: PublicKey; mint: PublicKey; amount: bigint; seconds: number; flags: Partial<LockFlags>; pausable?: boolean; name: string },
) {
  const metadata = Keypair.generate();
  const slot = await conn.getSlot('confirmed');
  const now = BigInt((await conn.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000));
  const unlockAt = now + BigInt(p.seconds);
  const create = createLockIx({
    sender: p.sender.publicKey,
    recipient: p.recipient,
    metadata: metadata.publicKey,
    mint: p.mint,
    amount: p.amount,
    unlockAt,
    flags: { ...NO_FLAGS, ...p.flags },
    name: p.name,
  });
  create.data.writeBigUInt64LE(p.amount, 48);
  if (p.pausable) create.data[135] = 1;
  await send(conn, [create], [p.sender, metadata], `streamflow create ${p.name}`);
  return { contract: metadata.publicKey, unlockAt };
}

export { ATA, SYSTEM, TOKEN, TOKEN_2022, ata };
