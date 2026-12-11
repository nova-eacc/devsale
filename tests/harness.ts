import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import { Clock, FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { PUMP, PUMP_AMM, PUMP_FEES } from '../scripts/pump.ts';

export const PROBE = Keypair.fromSeed(
  createHash('sha256').update('devsale-fee-probe').digest(),
).publicKey;

type Addr = Parameters<LiteSVM['getAccount']>[0];
const addr = (k: PublicKey) => k.toBase58() as Addr;

export interface Fixtures {
  fetchedAt: string;
  slot: number;
  accounts: Record<string, { address: string; lamports: number; owner: string; executable: boolean; data: string }>;
}

export const fixtures: Fixtures = JSON.parse(readFileSync('fixtures/accounts.json', 'utf8'));

export interface Sent {
  ok: boolean;
  logs: string[];
  err: string;
  cu: bigint;
  payloads: Buffer[];
}

export class Vm {
  readonly svm: LiteSVM;
  #nonce = 0;

  constructor() {
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(addr(PUMP), `fixtures/programs/${PUMP.toBase58()}.so`);
    this.svm.addProgramFromFile(addr(PUMP_AMM), `fixtures/programs/${PUMP_AMM.toBase58()}.so`);
    this.svm.addProgramFromFile(addr(PUMP_FEES), `fixtures/programs/${PUMP_FEES.toBase58()}.so`);
    this.svm.addProgramFromFile(addr(PROBE), 'target/deploy/fee_probe.so');
    for (const a of Object.values(fixtures.accounts)) {
      this.setAccount(new PublicKey(a.address), {
        lamports: BigInt(a.lamports),
        owner: new PublicKey(a.owner),
        data: Buffer.from(a.data, 'base64'),
        executable: a.executable,
      });
    }
    const now = BigInt(Math.floor(Date.parse(fixtures.fetchedAt) / 1000));
    this.svm.setClock(new Clock(BigInt(fixtures.slot), now - 100n, 1100n, 1101n, now));
    this.svm.withBlockhashCheck(false);
    this.svm.withTransactionHistory(0n);
  }

  setAccount(key: PublicKey, a: { lamports: bigint; owner: PublicKey; data: Buffer; executable?: boolean }) {
    this.svm.setAccount({
      address: addr(key),
      lamports: a.lamports,
      programAddress: addr(a.owner),
      executable: a.executable ?? false,
      data: new Uint8Array(a.data),
      space: BigInt(a.data.length),
    } as unknown as Parameters<LiteSVM['setAccount']>[0]);
  }

  account(key: PublicKey) {
    const a = this.svm.getAccount(addr(key));
    if (!a.exists) return null;
    return {
      lamports: BigInt(a.lamports),
      owner: new PublicKey(a.programAddress),
      data: Buffer.from(a.data),
    };
  }

  lamports(key: PublicKey): bigint {
    return this.account(key)?.lamports ?? 0n;
  }

  airdrop(key: PublicKey, lamports: bigint) {
    const r = this.svm.airdrop(addr(key), lamports as never);
    if (r instanceof FailedTransactionMetadata) throw new Error(`airdrop failed ${r.err()}`);
  }

  warp(slots: number) {
    const c = this.svm.getClock();
    this.svm.setClock(
      new Clock(c.slot + BigInt(slots), c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, c.unixTimestamp + BigInt(slots)),
    );
  }

  send(ixs: TransactionInstruction[], signers: Keypair[]): Sent {
    this.#nonce += 1;
    const blockhash = new PublicKey(createHash('sha256').update(`bh${this.#nonce}`).digest()).toBase58();
    const msg = new TransactionMessage({
      payerKey: signers[0]!.publicKey,
      recentBlockhash: blockhash,
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs],
    }).compileToV0Message();
    const tx = new VersionedTransaction(msg);
    tx.sign(signers);
    const keys = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
    const signatures: Record<string, Uint8Array> = {};
    keys.forEach((k, i) => {
      signatures[k.toBase58()] = tx.signatures[i]!;
    });
    const input = { messageBytes: tx.message.serialize(), signatures } as unknown as Parameters<LiteSVM['sendTransaction']>[0];
    const r = this.svm.sendTransaction(input);
    if (r instanceof FailedTransactionMetadata) {
      return { ok: false, logs: r.meta().logs(), err: describeErr(r.err()), cu: r.meta().computeUnitsConsumed(), payloads: [] };
    }
    const payloads = [
      ...r.innerInstructions().flat().map((i) => Buffer.from(i.instruction().data())),
      ...r.logs().filter((l) => l.startsWith('Program data: ')).map((l) => Buffer.from(l.slice(14), 'base64')),
    ];
    return { ok: true, logs: r.logs(), err: '', cu: r.computeUnitsConsumed(), payloads };
  }
}

function describeErr(e: unknown): string {
  if (typeof e === 'number') return `TransactionError#${e}`;
  const anyE = e as { index?: number; err?: () => unknown; toString(): string };
  if (anyE && typeof anyE.err === 'function') {
    const inner = anyE.err() as { code?: number } | number | unknown;
    if (inner && typeof inner === 'object' && 'code' in (inner as object)) {
      return `InstructionError(index=${anyE.index}, Custom(${(inner as { code: number }).code}))`;
    }
    return `InstructionError(index=${anyE.index}, ${typeof inner === 'number' ? `InstructionErrorFieldless#${inner}` : String(inner)})`;
  }
  return String(e);
}

export function failureLine(logs: string[]): string {
  const hits = logs.filter((l) => /Error Code|error|failed|Error Message|AnchorError/i.test(l));
  return hits.join('\n');
}

export const u64 = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
export const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
export const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
export const str = (s: string) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
export const disc = (name: string) => createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
