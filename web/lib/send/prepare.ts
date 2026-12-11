import '../chain/polyfill';
import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from '@solana/web3.js';
import type { ChainRpc } from '../chain/rpc';
import { SendError, classifyError } from './errors';

export type Prepared = {
  tx: VersionedTransaction;
  blockhash: string;
  lastValidBlockHeight: number;
  preparedAt: number;
  unitsConsumed: number;
};

const SIM_LIMIT = 1_400_000;
const PRIORITY_MICROLAMPORTS = 5_000;

function compile(payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], units: number): VersionedTransaction {
  const budget = [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY_MICROLAMPORTS }),
  ];
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [...budget, ...instructions] });
  return new VersionedTransaction(msg.compileToLegacyMessage());
}

/**
 * Builds a tx with a fresh blockhash and checks it with a simulation. Everything here happens
 * before the tap, so the tap handler never has to wait on the network.
 */
export async function prepare(rpc: ChainRpc, payer: PublicKey, instructions: TransactionInstruction[], now = Date.now()): Promise<Prepared> {
  let bh: { blockhash: string; lastValidBlockHeight: number };
  try {
    bh = await rpc.getLatestBlockhash();
  } catch (e) {
    throw classifyError(e);
  }
  const probe = compile(payer, bh.blockhash, instructions, SIM_LIMIT);
  let sim;
  try {
    sim = await rpc.simulate(probe);
  } catch (e) {
    throw classifyError(e);
  }
  if (sim.err) {
    const logs = sim.logs.join(' ');
    const e = classifyError(`${JSON.stringify(sim.err)} ${logs}`);
    throw e.kind === 'unknown' ? new SendError('simulation', 'the network would reject this transaction.', `${JSON.stringify(sim.err)} ${logs}`.slice(0, 400)) : e;
  }
  const used = sim.unitsConsumed ?? 200_000;
  const units = Math.min(SIM_LIMIT, Math.max(50_000, Math.ceil(used * 1.2)));
  return {
    tx: compile(payer, bh.blockhash, instructions, units),
    blockhash: bh.blockhash,
    lastValidBlockHeight: bh.lastValidBlockHeight,
    preparedAt: now,
    unitsConsumed: used,
  };
}

export async function confirm(rpc: ChainRpc, signature: string, lastValidBlockHeight: number, timeoutMs = 60_000, pollMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let status;
    try {
      status = await rpc.getSignatureStatus(signature);
    } catch {
      status = null;
    }
    if (status) {
      if (status.err) throw classifyError(`transaction failed on chain: ${JSON.stringify(status.err)}`);
      if (status.confirmed) return;
    }
    let height = 0;
    try {
      height = await rpc.getBlockHeight();
    } catch {
      /* keep polling */
    }
    if (height > lastValidBlockHeight) throw new SendError('expired', 'the transaction expired before it landed. nothing was charged, tap again.');
    if (Date.now() > deadline) throw new SendError('timeout', 'we could not confirm the transaction in time. check your wallet before you try again.');
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
