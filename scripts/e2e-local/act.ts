import { readFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { creatorVault, sharingConfig } from '../pump.ts';
import { buyOnCurve, distribute } from './chain.ts';
import type { Seed } from './seed.ts';

/**
 * On-chain steps the browser flow cannot take itself, run against the local validator only:
 *   trade-distribute <mint> <shareholder...>  a trader buys on the curve, then anyone distributes the creator vault.
 * Prints one JSON line with the lamport balances before and after.
 */
const [cmd, ...args] = process.argv.slice(2);
const seed = JSON.parse(readFileSync(process.env.E2E_SEED!, 'utf8')) as Seed;
const conn = new Connection(seed.rpc, 'confirmed');
const kp = (name: keyof Seed['wallets']) => Keypair.fromSeed(Buffer.from(seed.wallets[name].seed, 'base64'));

if (cmd === 'trade-distribute') {
  const mint = new PublicKey(args[0]!);
  const holders = args.slice(1).map((a) => new PublicKey(a));
  const trader = kp('trader');
  const balances = async () => Object.fromEntries(await Promise.all(holders.map(async (h) => [h.toBase58(), await conn.getBalance(h, 'confirmed')])));
  const before = await balances();
  await buyOnCurve(conn, trader, mint);
  const vault = await conn.getBalance(creatorVault(sharingConfig(mint)), 'confirmed');
  await distribute(conn, trader, mint, holders);
  const after = await balances();
  console.log(JSON.stringify({ before, after, vaultBeforeDistribute: vault }));
  process.exit(0);
} else {
  console.error(`unknown command ${cmd}`);
  process.exit(2);
}
