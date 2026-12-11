import { toBase58 } from './base58.js';
import type { Priority, TokenBucket } from './rate.js';

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

export interface RpcAccount {
  lamports: number;
  owner: string;
  executable: boolean;
  data: Buffer;
}

export interface TxInstruction {
  programIdIndex: number;
  accounts: number[];
  data: string;
}

export interface RpcTx {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    innerInstructions?: { index: number; instructions: TxInstruction[] }[];
    loadedAddresses?: { writable: string[]; readonly: string[] };
    logMessages?: string[] | null;
  } | null;
  transaction: {
    signatures: string[];
    message: { accountKeys: string[]; instructions: TxInstruction[] };
  };
}

export interface SigInfo {
  signature: string;
  slot: number;
  err: unknown;
  blockTime: number | null;
}

export type Commitment = 'confirmed' | 'finalized';

interface RpcAccountRaw {
  lamports: number;
  owner: string;
  executable: boolean;
  data: [string, string];
}

const toAccount = (a: RpcAccountRaw): RpcAccount => ({
  lamports: a.lamports,
  owner: a.owner,
  executable: a.executable,
  data: Buffer.from(a.data[0], 'base64'),
});

export interface RpcOptions {
  urls: string[];
  bucket: TokenBucket;
  fetchImpl?: typeof fetch;
  retries?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface RpcShared {
  n: number;
  id: number;
  calls: number;
  failures: number;
}

export class Rpc {
  private readonly fetchImpl: typeof fetch;
  private readonly retries: number;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly o: RpcOptions,
    private readonly priority: Priority = 'high',
    private readonly shared: RpcShared = { n: 0, id: 1, calls: 0, failures: 0 },
  ) {
    this.fetchImpl = o.fetchImpl ?? fetch;
    this.retries = o.retries ?? 5;
    this.timeoutMs = o.timeoutMs ?? 30_000;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  low(): Rpc {
    return new Rpc(this.o, 'low', this.shared);
  }

  get calls() {
    return this.shared.calls;
  }

  get failures() {
    return this.shared.failures;
  }

  async call<T>(method: string, params: unknown[]): Promise<T> {
    let lastErr = 'unknown';
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      await this.o.bucket.take(this.priority);
      const url = this.o.urls[this.shared.n++ % this.o.urls.length]!;
      this.shared.calls++;
      try {
        const res = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: this.shared.id++, method, params }),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (res.status === 429 || res.status >= 500) {
          lastErr = `http ${res.status}`;
        } else if (!res.ok) {
          throw new RpcError(`${method}: http ${res.status}`);
        } else {
          const body = (await res.json()) as { result?: T; error?: { code: number; message: string } };
          if (body.error) {
            const retryable = [-32005, -32004, -32603].includes(body.error.code);
            if (!retryable) throw new RpcError(`${method}: ${body.error.message}`, body.error.code);
            lastErr = `rpc ${body.error.code}`;
          } else return body.result as T;
        }
      } catch (e) {
        if (e instanceof RpcError) throw e;
        lastErr = e instanceof Error && e.name ? e.name : 'network error';
      }
      this.shared.failures++;
      await this.sleep(Math.min(8000, 250 * 2 ** attempt) + Math.floor(Math.random() * 200));
    }
    throw new RpcError(`${method}: failed after retries (${lastErr})`);
  }

  getSlot(commitment: Commitment = 'confirmed') {
    return this.call<number>('getSlot', [{ commitment }]);
  }

  async getAccount(key: string, commitment: Commitment = 'confirmed'): Promise<RpcAccount | null> {
    const r = await this.call<{ value: RpcAccountRaw | null }>('getAccountInfo', [key, { encoding: 'base64', commitment }]);
    return r.value ? toAccount(r.value) : null;
  }

  async getMultipleAccounts(keys: string[], commitment: Commitment = 'confirmed'): Promise<(RpcAccount | null)[]> {
    const out: (RpcAccount | null)[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      const r = await this.call<{ value: (RpcAccountRaw | null)[] }>('getMultipleAccounts', [
        keys.slice(i, i + 100),
        { encoding: 'base64', commitment },
      ]);
      out.push(...r.value.map((v) => (v ? toAccount(v) : null)));
    }
    return out;
  }

  async getProgramAccounts(
    program: string,
    filters: ({ dataSize: number } | { memcmp: { offset: number; bytes: string } })[],
    commitment: Commitment = 'confirmed',
    dataSlice?: { offset: number; length: number },
  ): Promise<{ pubkey: string; account: RpcAccount }[]> {
    const r = await this.call<{ pubkey: string; account: RpcAccountRaw }[]>('getProgramAccounts', [
      program,
      { encoding: 'base64', commitment, filters, ...(dataSlice ? { dataSlice } : {}) },
    ]);
    return r.map((x) => ({ pubkey: x.pubkey, account: toAccount(x.account) }));
  }

  getSignatures(
    address: string,
    opts: { before?: string; until?: string; limit?: number; commitment?: Commitment } = {},
  ): Promise<SigInfo[]> {
    return this.call<SigInfo[]>('getSignaturesForAddress', [
      address,
      {
        limit: opts.limit ?? 1000,
        commitment: opts.commitment ?? 'finalized',
        ...(opts.before ? { before: opts.before } : {}),
        ...(opts.until ? { until: opts.until } : {}),
      },
    ]);
  }

  getTransaction(signature: string, commitment: Commitment = 'finalized'): Promise<RpcTx | null> {
    return this.call<RpcTx | null>('getTransaction', [
      signature,
      { encoding: 'json', maxSupportedTransactionVersion: 1, commitment },
    ]);
  }

  async getTokenAccountMints(owner: string, tokenProgram: string): Promise<string[]> {
    const r = await this.call<{ value: { account: { data: [string, string] } }[] }>('getTokenAccountsByOwner', [
      owner,
      { programId: tokenProgram },
      { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 32 } },
    ]);
    return r.value.map((v) => toBase58(Buffer.from(v.account.data[0], 'base64')));
  }
}
