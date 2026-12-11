import type { FeeCursor, Store } from './db.js';
import { AMM_EVENTS, PUMP_EVENTS, bondingCurveAddress, canonicalPoolAddress, extractEvents } from './programs.js';
import { HOUR, feeSamples } from './fees.js';
import type { Rpc, SigInfo } from './rpc.js';

export async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export interface FeeSyncOptions {
  maxBackfillTx: number;
  concurrency: number;
  chunk?: number;
}

type Bucket = Map<number, { fee: bigint; trades: number; volume: bigint }>;

export class FeeSync {
  private readonly chunk: number;
  constructor(
    private readonly rpc: Rpc,
    private readonly store: Store,
    private readonly o: FeeSyncOptions,
  ) {
    this.chunk = o.chunk ?? 250;
  }

  private async processChunk(mint: string, cursor: FeeCursor, sigs: SigInfo[]): Promise<{ bucket: Bucket; missingTs: number | null; oldestTs: number | null }> {
    const live = sigs.filter((s) => !s.err);
    const txs = await mapPool(live, this.o.concurrency, (s) => this.rpc.getTransaction(s.signature));
    const bucket: Bucket = new Map();
    let missingTs: number | null = null;
    let oldestTs: number | null = null;
    const events = cursor.source === 'curve' ? PUMP_EVENTS : AMM_EVENTS;
    txs.forEach((tx, i) => {
      const sig = live[i]!;
      const blockTime = tx?.blockTime ?? sig.blockTime;
      if (blockTime !== null && (oldestTs === null || blockTime < oldestTs)) oldestTs = blockTime;
      if (!tx) {
        if (blockTime !== null) missingTs = Math.max(missingTs ?? 0, blockTime);
        return;
      }
      for (const s of feeSamples(extractEvents(tx, [events]), tx.blockTime)) {
        if (s.key !== (cursor.source === 'curve' ? mint : cursor.addr)) continue;
        const hour = Math.floor(s.ts / HOUR);
        const b = bucket.get(hour) ?? { fee: 0n, trades: 0, volume: 0n };
        b.fee += s.creatorFee;
        b.trades += 1;
        b.volume += s.volume;
        bucket.set(hour, b);
      }
    });
    for (const s of sigs) if (s.blockTime !== null && (oldestTs === null || s.blockTime < oldestTs)) oldestTs = s.blockTime;
    return { bucket, missingTs, oldestTs };
  }

  private commit(mint: string, cursor: FeeCursor, bucket: Bucket) {
    this.store.tx(() => {
      this.store.addFees(mint, bucket);
      this.store.saveCursor(cursor);
    });
  }

  private async forward(mint: string, cursor: FeeCursor): Promise<number> {
    const all: SigInfo[] = [];
    let before: string | undefined;
    for (;;) {
      const page = await this.rpc.getSignatures(cursor.addr, { until: cursor.newestSig!, before, limit: 1000 });
      all.push(...page);
      if (page.length < 1000) break;
      before = page[page.length - 1]!.signature;
    }
    let done = 0;
    for (let end = all.length; end > 0; end -= this.chunk) {
      const part = all.slice(Math.max(0, end - this.chunk), end);
      const r = await this.processChunk(mint, cursor, part);
      cursor = {
        ...cursor,
        newestSig: part[0]!.signature,
        processed: cursor.processed + part.length,
        partialSince: r.missingTs === null ? cursor.partialSince : Math.max(cursor.partialSince ?? 0, r.missingTs),
      };
      this.commit(mint, cursor, r.bucket);
      done += part.length;
    }
    return done;
  }

  private async backward(mint: string, cursor: FeeCursor): Promise<number> {
    const page = await this.rpc.getSignatures(cursor.addr, { before: cursor.oldestSig ?? undefined, limit: 1000 });
    if (page.length === 0 && cursor.newestSig === null) return 0;
    let done = 0;
    for (let i = 0; i < page.length; i += this.chunk) {
      const part = page.slice(i, i + this.chunk);
      const r = await this.processChunk(mint, cursor, part);
      cursor = {
        ...cursor,
        newestSig: cursor.newestSig ?? part[0]!.signature,
        oldestSig: part[part.length - 1]!.signature,
        oldestTs: r.oldestTs === null ? cursor.oldestTs : Math.min(cursor.oldestTs ?? r.oldestTs, r.oldestTs),
        processed: cursor.processed + part.length,
        partialSince: r.missingTs === null ? cursor.partialSince : Math.max(cursor.partialSince ?? 0, r.missingTs),
      };
      const last = i + this.chunk >= page.length;
      if (last && page.length < 1000) cursor = { ...cursor, done: true };
      else if (cursor.processed >= this.o.maxBackfillTx) cursor = { ...cursor, done: true, partialSince: Math.max(cursor.partialSince ?? 0, cursor.oldestTs ?? 0) || null };
      this.commit(mint, cursor, r.bucket);
      done += part.length;
      if (cursor.done) break;
    }
    if (page.length === 0) {
      cursor = { ...cursor, done: true };
      this.commit(mint, cursor, new Map());
    }
    return done;
  }

  async syncMint(mint: string): Promise<{ processed: number; backlog: boolean }> {
    let processed = 0;
    let backlog = false;
    const targets: ['curve' | 'amm', string][] = [
      ['curve', bondingCurveAddress(mint)],
      ['amm', canonicalPoolAddress(mint)],
    ];
    for (const [source, addr] of targets) {
      let cursor = this.store.feeCursor(mint, addr) ?? {
        mint, addr, source, newestSig: null, oldestSig: null, done: false, partialSince: null, oldestTs: null, processed: 0,
      };
      if (cursor.newestSig) {
        processed += await this.forward(mint, cursor);
        cursor = this.store.feeCursor(mint, addr)!;
      }
      if (!cursor.done) {
        processed += await this.backward(mint, cursor);
        cursor = this.store.feeCursor(mint, addr) ?? cursor;
      }
      if (!cursor.done && cursor.newestSig) backlog = true;
    }
    return { processed, backlog };
  }
}
