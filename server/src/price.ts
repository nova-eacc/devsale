import { WSOL } from './programs.js';

type Fetch = typeof fetch;

export interface SolPrice {
  usd: number;
  at: number;
  source: string;
  stale: boolean;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

const get = async (f: Fetch, url: string): Promise<any> => {
  const res = await f(url, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.json();
};

export const SOL_SOURCES: { name: string; url: string; pick: (b: any) => number | null }[] = [
  { name: 'coinbase', url: 'https://api.coinbase.com/v2/prices/SOL-USD/spot', pick: (b) => num(b?.data?.amount) },
  { name: 'coingecko', url: 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd', pick: (b) => num(b?.solana?.usd) },
  { name: 'jupiter', url: `https://lite-api.jup.ag/price/v3?ids=${WSOL}`, pick: (b) => num(b?.[WSOL]?.usdPrice) },
];

export class PriceFeed {
  private sol: SolPrice | null = null;
  private tokens = new Map<string, { usd: number; at: number }>();

  constructor(
    private readonly f: Fetch = fetch,
    private readonly now: () => number = () => Date.now(),
    private readonly ttlMs = 60_000,
    private readonly tokenTtlMs = 300_000,
  ) {}

  restore(usd: number, at: number) {
    if (!this.sol) this.sol = { usd, at, source: 'cache', stale: true };
  }

  async solUsd(): Promise<SolPrice | null> {
    const t = this.now();
    if (this.sol && !this.sol.stale && t - this.sol.at < this.ttlMs) return this.sol;
    for (const s of SOL_SOURCES) {
      try {
        const v = s.pick(await get(this.f, s.url));
        if (v) return (this.sol = { usd: v, at: t, source: s.name, stale: false });
      } catch {
        continue;
      }
    }
    if (this.sol) this.sol = { ...this.sol, stale: true };
    return this.sol;
  }

  async tokenUsd(mints: string[]): Promise<Map<string, number>> {
    const t = this.now();
    const out = new Map<string, number>();
    const need: string[] = [];
    for (const m of new Set(mints)) {
      const c = this.tokens.get(m);
      if (c && t - c.at < this.tokenTtlMs) out.set(m, c.usd);
      else need.push(m);
    }
    for (let i = 0; i < need.length; i += 50) {
      const batch = need.slice(i, i + 50);
      try {
        const body = await get(this.f, `https://lite-api.jup.ag/price/v3?ids=${batch.join(',')}`);
        for (const m of batch) {
          const v = num(body?.[m]?.usdPrice);
          if (v) this.tokens.set(m, { usd: v, at: t });
        }
      } catch {
        continue;
      }
      const missing = batch.filter((m) => !this.tokens.has(m));
      for (let j = 0; j < missing.length; j += 30) {
        const part = missing.slice(j, j + 30);
        try {
          const pairs = (await get(this.f, `https://api.dexscreener.com/tokens/v1/solana/${part.join(',')}`)) as {
            baseToken: { address: string };
            priceUsd?: string;
            liquidity?: { usd?: number };
          }[];
          const best = new Map<string, { usd: number; liq: number }>();
          for (const p of pairs) {
            const usd = num(p.priceUsd);
            const liq = p.liquidity?.usd ?? 0;
            if (usd && liq > (best.get(p.baseToken.address)?.liq ?? -1)) best.set(p.baseToken.address, { usd, liq });
          }
          for (const [m, v] of best) this.tokens.set(m, { usd: v.usd, at: t });
        } catch {
          continue;
        }
      }
    }
    for (const m of need) {
      const c = this.tokens.get(m);
      if (c) out.set(m, c.usd);
    }
    return out;
  }
}

/** A constant SOL price (SOL_USD), for local runs against a validator; token prices stay unknown. */
export class FixedPriceFeed extends PriceFeed {
  constructor(private readonly usd: number) {
    super();
  }
  override async solUsd(): Promise<SolPrice> {
    return { usd: this.usd, at: Date.now(), source: 'fixed', stale: false };
  }
  override async tokenUsd(): Promise<Map<string, number>> {
    return new Map();
  }
}
