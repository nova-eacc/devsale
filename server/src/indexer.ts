import { fetchCoinState, fetchLockState, FeeConfigCache } from './coinstate.js';
import type { Config } from './config.js';
import type { ListingRow, Store } from './db.js';
import { FeeSync } from './feesync.js';
import type { PriceFeed } from './price.js';
import { scanProgramEvents, syncProgramState } from './programsync.js';
import type { Rpc } from './rpc.js';

export interface IndexerState {
  programId: string | null;
  lastProgramSyncAt: number | null;
  lastEventScanAt: number | null;
  lastAssetRefreshAt: number | null;
  lastFeePassAt: number | null;
  feeBacklog: number;
  lastError: string | null;
}

const COIN_REFRESH_MS = 60_000;
const LOCK_REFRESH_MS = 300_000;

export class Indexer {
  readonly state: IndexerState;
  private readonly feeConfigs = new FeeConfigCache();
  private readonly feeSync: FeeSync;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;
  private readonly low: Rpc;

  constructor(
    private readonly rpc: Rpc,
    private readonly store: Store,
    private readonly price: PriceFeed,
    private readonly config: Config,
    programId: string | null,
  ) {
    this.low = rpc.low();
    this.feeSync = new FeeSync(this.low, store, { maxBackfillTx: config.maxBackfillTx, concurrency: config.feeConcurrency });
    this.state = { programId, lastProgramSyncAt: null, lastEventScanAt: null, lastAssetRefreshAt: null, lastFeePassAt: null, feeBacklog: 0, lastError: null };
  }

  private fail(where: string, e: unknown) {
    this.state.lastError = `${where}: ${e instanceof Error ? e.message : 'error'}`.slice(0, 300);
  }

  private loop(name: string, everyMs: (() => number) | number, fn: () => Promise<void>) {
    const tick = async () => {
      if (this.stopped) return;
      try {
        await fn();
      } catch (e) {
        this.fail(name, e);
      }
      if (this.stopped) return;
      const t = setTimeout(() => void tick(), typeof everyMs === 'number' ? everyMs : everyMs());
      this.timers.add(t);
    };
    void tick();
  }

  start() {
    this.loop('price', 60_000, async () => {
      const p = await this.price.solUsd();
      if (p && !p.stale) this.store.setKv('price:sol', JSON.stringify({ usd: p.usd, at: p.at }));
    });
    if (!this.state.programId) return;
    const program = this.state.programId;
    this.loop('program', 5_000, async () => {
      await syncProgramState(this.rpc, this.store, program);
      this.state.lastProgramSyncAt = Date.now();
      await this.refreshMissingAssets();
    });
    this.loop('events', 8_000, async () => {
      await scanProgramEvents(this.low, this.store, program);
      this.state.lastEventScanAt = Date.now();
    });
    this.loop('assets', COIN_REFRESH_MS, async () => {
      await this.refreshAssets(false);
      this.state.lastAssetRefreshAt = Date.now();
    });
    this.loop('fees', () => (this.state.feeBacklog > 0 ? 1_000 : 20_000), async () => {
      let backlog = 0;
      for (const l of this.store.listings().filter((x) => x.kind === 'fee')) {
        if (this.stopped) return;
        try {
          if ((await this.feeSync.syncMint(l.asset)).backlog) backlog++;
        } catch (e) {
          this.fail(`fees ${l.asset.slice(0, 6)}`, e);
        }
      }
      this.state.feeBacklog = backlog;
      this.state.lastFeePassAt = Date.now();
    });
  }

  stop() {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
  }

  private async refreshAsset(l: ListingRow, now: number) {
    if (l.kind === 'fee') {
      const state = await fetchCoinState(this.low, l.asset, await this.feeConfigs.get(this.low), now);
      this.store.putAsset(l.asset, state ?? { invalid: true, updatedAt: now }, now);
    } else {
      const state = await fetchLockState(this.low, l.asset, now);
      this.store.putAsset(l.asset, state ?? { invalid: true, updatedAt: now }, now);
    }
  }

  async refreshMissingAssets() {
    const now = Math.floor(Date.now() / 1000);
    for (const l of this.store.listings()) {
      if (!this.store.asset(l.asset)) {
        try {
          await this.refreshAsset(l, now);
        } catch (e) {
          this.fail('asset', e);
        }
      }
    }
  }

  async refreshAssets(force: boolean) {
    const now = Math.floor(Date.now() / 1000);
    for (const l of this.store.listings()) {
      const cur = this.store.asset(l.asset);
      const ttl = l.kind === 'fee' ? COIN_REFRESH_MS : LOCK_REFRESH_MS;
      if (!force && cur && Date.now() - cur.updatedAt * 1000 < ttl) continue;
      try {
        await this.refreshAsset(l, now);
      } catch (e) {
        this.fail('asset', e);
      }
    }
  }
}
