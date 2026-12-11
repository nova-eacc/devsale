import { writeFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { listFee, placeBid } from '../../tests/devsale/program.ts';
import { FEE_RECIPIENT } from '../../tests/devsale/program.ts';
import { SOL, airdrop, buyOnCurve, createCoin, createLock, createSplMint, fundPumpRecipients, graduate, seedOf, send, transfer } from './chain.ts';

export interface Seed {
  rpc: string;
  wallets: Record<'seller' | 'bidder' | 'bidder2' | 'trader' | 'sender', { address: string; seed: string }>;
  coins: { curve: string; grad: string; holderReward: string; cashback: string | null; cashbackError: string | null };
  lockMint: string;
  locks: { safe: string; cancelable: string; notTransferable: string; pausable: string | null };
  lockAmount: string;
  feeRecipient: string;
}

/**
 * Creates the local world through real instructions only: pump coins (one on its curve, one
 * graduated to PumpSwap, one holder-reward, one cashback if pump allows it), trades that pay
 * creator fees, a classic SPL token locked in Streamflow under safe and unsafe flags, and one
 * graduated listing with a bid already on it.
 */
export async function seed(rpc: string, out: string, log: (s: string) => void = console.log): Promise<Seed> {
  const conn = new Connection(rpc, 'confirmed');
  const [seller, bidder, bidder2, trader, sender] = [0, 1, 2, 3, 4].map(() => Keypair.generate()) as [Keypair, Keypair, Keypair, Keypair, Keypair];
  for (const [kp, sol] of [[seller, 20n], [bidder, 50n], [bidder2, 50n], [trader, 2000n], [sender, 20n]] as const) await airdrop(conn, kp.publicKey, sol * SOL);
  await send(conn, [transfer(trader.publicKey, FEE_RECIPIENT, SOL)], [trader], 'fund the placeholder fee recipient');
  await fundPumpRecipients(conn, trader);
  log('wallets funded');

  const curve = await createCoin(conn, seller, { name: 'devsale curve', symbol: 'CURVE' });
  for (let i = 0; i < 3; i++) await buyOnCurve(conn, trader, curve);
  log(`curve coin ${curve.toBase58()}`);

  const grad = await createCoin(conn, seller, { name: 'devsale graduate', symbol: 'GRAD' });
  await buyOnCurve(conn, trader, grad);
  await graduate(conn, trader, grad);
  log(`graduated coin ${grad.toBase58()}`);

  const holderReward = await createCoin(conn, seller, { name: 'holder reward', symbol: 'HOLDR', holderReward: true });
  log(`holder-reward coin ${holderReward.toBase58()}`);

  let cashback: PublicKey | null = null;
  let cashbackError: string | null = null;
  try {
    cashback = await createCoin(conn, seller, { name: 'cashback coin', symbol: 'CASHB', cashback: true });
    log(`cashback coin ${cashback.toBase58()}`);
  } catch (e) {
    const lines = (e as Error).message.split('\n');
    cashbackError = (lines.find((l) => /Error Message|custom program error|AnchorError/.test(l)) ?? lines[0]!).trim().slice(0, 300);
    log(`cashback coin not creatable locally: ${cashbackError}`);
  }

  const lockAmount = 5_000_000_000_000n;
  const lockMint = await createSplMint(conn, sender, 6, lockAmount * 5n);
  const month = 30 * 86400;
  const safe = await createLock(conn, { sender, recipient: seller.publicKey, mint: lockMint, amount: lockAmount, seconds: month, flags: { transferableByRecipient: 1 }, name: 'team lock' });
  const cancelable = await createLock(conn, { sender, recipient: seller.publicKey, mint: lockMint, amount: lockAmount, seconds: month, flags: { transferableByRecipient: 1, cancelableBySender: 1 }, name: 'cancelable' });
  const notTransferable = await createLock(conn, { sender, recipient: seller.publicKey, mint: lockMint, amount: lockAmount, seconds: month, flags: {}, name: 'stuck' });
  let pausable: PublicKey | null = null;
  try {
    pausable = (await createLock(conn, { sender, recipient: seller.publicKey, mint: lockMint, amount: lockAmount, seconds: month, flags: { transferableByRecipient: 1 }, pausable: true, name: 'pausable' })).contract;
  } catch (e) {
    log(`pausable lock not creatable: ${(e as Error).message.split('\n')[0]}`);
  }
  log(`locks: safe ${safe.contract.toBase58()}`);

  await send(conn, [listFee(seller.publicKey, grad, 10_000)], [seller], 'list graduated coin');
  await send(conn, [placeBid(bidder2.publicKey, grad, 100_000_000n)], [bidder2], 'bid on graduated coin');
  log('graduated coin listed with one bid');

  const w = (k: Keypair) => ({ address: k.publicKey.toBase58(), seed: seedOf(k) });
  const result: Seed = {
    rpc,
    wallets: { seller: w(seller), bidder: w(bidder), bidder2: w(bidder2), trader: w(trader), sender: w(sender) },
    coins: { curve: curve.toBase58(), grad: grad.toBase58(), holderReward: holderReward.toBase58(), cashback: cashback?.toBase58() ?? null, cashbackError },
    lockMint: lockMint.toBase58(),
    locks: { safe: safe.contract.toBase58(), cancelable: cancelable.contract.toBase58(), notTransferable: notTransferable.contract.toBase58(), pausable: pausable?.toBase58() ?? null },
    lockAmount: lockAmount.toString(),
    feeRecipient: FEE_RECIPIENT.toBase58(),
  };
  writeFileSync(out, JSON.stringify(result, null, 2));
  return result;
}
