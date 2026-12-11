import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { PriceFeed } from '../src/price.js';
import { TokenBucket } from '../src/rate.js';
import { Rpc, RpcError } from '../src/rpc.js';
import { WSOL } from '../src/programs.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const URL_A = 'https://secret-a.example/key-AAA';
const URL_B = 'https://secret-b.example/key-BBB';

const rpcWith = (fetchImpl: typeof fetch, urls = [URL_A, URL_B], retries = 3) =>
  new Rpc({ urls, bucket: new TokenBucket(1000), fetchImpl, retries, sleep: async () => undefined });

describe('config', () => {
  it('falls back to the public endpoint at 5 rps', () => {
    const c = loadConfig({});
    expect(c.usingPublicRpc).toBe(true);
    expect(c.rpcRps).toBe(5);
    expect(c.rpcUrls).toEqual(['https://api.mainnet-beta.solana.com']);
  });
  it('reads comma separated urls and RPC_RPS (default 50)', () => {
    const c = loadConfig({ RPC_SOLANA_URL: ` ${URL_A}, ${URL_B} ,` });
    expect(c.rpcUrls).toEqual([URL_A, URL_B]);
    expect(c.rpcRps).toBe(50);
    expect(c.usingPublicRpc).toBe(false);
    expect(loadConfig({ RPC_SOLANA_URL: URL_A, RPC_RPS: '20' }).rpcRps).toBe(20);
    expect(loadConfig({ RPC_SOLANA_URL: URL_A, RPC_RPS: 'junk' }).rpcRps).toBe(50);
  });
});

describe('Rpc', () => {
  it('rotates endpoints across calls', async () => {
    const seen: string[] = [];
    const f = vi.fn(async (u: RequestInfo | URL) => (seen.push(String(u)), json({ jsonrpc: '2.0', id: 1, result: 7 })));
    const rpc = rpcWith(f as unknown as typeof fetch);
    await rpc.call('getSlot', []);
    await rpc.call('getSlot', []);
    expect(seen).toEqual([URL_A, URL_B]);
  });

  it('retries 429 and 5xx on the next endpoint, then succeeds', async () => {
    const codes = [429, 503];
    const f = vi.fn(async () => (codes.length ? json({}, codes.shift()!) : json({ jsonrpc: '2.0', id: 1, result: 'ok' })));
    const rpc = rpcWith(f as unknown as typeof fetch);
    await expect(rpc.call('getSlot', [])).resolves.toBe('ok');
    expect(f).toHaveBeenCalledTimes(3);
    expect(rpc.failures).toBe(2);
  });

  it('does not retry a definite JSON-RPC error and never leaks the URL', async () => {
    const f = vi.fn(async () => json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'invalid params' } }));
    const rpc = rpcWith(f as unknown as typeof fetch);
    const err = await rpc.call('getAccountInfo', ['x']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcError);
    expect((err as RpcError).message).not.toContain('secret');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('gives up after the retry budget with a URL-free message, even when fetch throws a URL-bearing error', async () => {
    const f = vi.fn(async () => {
      throw new TypeError(`fetch failed for ${URL_A}`);
    });
    const rpc = rpcWith(f as unknown as typeof fetch, [URL_A], 2);
    const err = (await rpc.call('getSlot', []).catch((e: unknown) => e)) as RpcError;
    expect(err.message).toContain('failed after retries');
    expect(err.message).not.toContain('secret');
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('shares counters with its low priority view', async () => {
    const f = vi.fn(async () => json({ jsonrpc: '2.0', id: 1, result: 1 }));
    const rpc = rpcWith(f as unknown as typeof fetch);
    await rpc.low().call('getSlot', []);
    await rpc.call('getSlot', []);
    expect(rpc.calls).toBe(2);
  });

  it('decodes getMultipleAccounts in batches of 100', async () => {
    const calls: number[] = [];
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const keys = JSON.parse(String(init!.body)).params[0] as string[];
      calls.push(keys.length);
      return json({ jsonrpc: '2.0', id: 1, result: { value: keys.map((_, i) => (i === 0 ? { lamports: 5, owner: 'o', executable: false, data: [Buffer.from('hi').toString('base64'), 'base64'] } : null)) } });
    });
    const out = await rpcWith(f as unknown as typeof fetch).getMultipleAccounts(Array.from({ length: 250 }, (_, i) => `k${i}`));
    expect(calls).toEqual([100, 100, 50]);
    expect(out).toHaveLength(250);
    expect(out[0]!.data.toString()).toBe('hi');
    expect(out[1]).toBeNull();
  });
});

describe('PriceFeed', () => {
  const sources = (over: Record<string, () => Response | Promise<Response>>) =>
    (async (u: RequestInfo | URL) => {
      const url = String(u);
      for (const [k, v] of Object.entries(over)) if (url.includes(k)) return v();
      return json({}, 404);
    }) as typeof fetch;

  it('falls through failing sources in order and caches for a minute', async () => {
    let t = 0;
    const f = vi.fn(
      sources({
        coinbase: () => json({}, 500),
        coingecko: () => json({ solana: { usd: 61.5 } }),
      }),
    );
    const feed = new PriceFeed(f, () => t);
    expect((await feed.solUsd())!).toMatchObject({ usd: 61.5, source: 'coingecko', stale: false });
    const calls = f.mock.calls.length;
    t = 30_000;
    await feed.solUsd();
    expect(f.mock.calls.length).toBe(calls);
    t = 61_000;
    await feed.solUsd();
    expect(f.mock.calls.length).toBeGreaterThan(calls);
  });

  it('serves the last good price flagged stale when every source fails', async () => {
    let t = 0;
    let down = false;
    const f = sources({ coinbase: () => (down ? json({}, 500) : json({ data: { amount: '58.2' } })), coingecko: () => json({}, 500), 'jup.ag': () => json({}, 500) });
    const feed = new PriceFeed(f, () => t);
    expect((await feed.solUsd())!.usd).toBe(58.2);
    down = true;
    t = 120_000;
    expect(await feed.solUsd()).toMatchObject({ usd: 58.2, stale: true });
  });

  it('returns null with no cache and no source', async () => {
    expect(await new PriceFeed(sources({})).solUsd()).toBeNull();
  });

  it('restores a persisted price as stale', async () => {
    const feed = new PriceFeed(sources({}));
    feed.restore(60, 123);
    expect(await feed.solUsd()).toMatchObject({ usd: 60, stale: true, source: 'cache' });
  });

  it('prices tokens through jupiter with a dexscreener fallback and caches them', async () => {
    const f = vi.fn(
      sources({
        'jup.ag': () => json({ MintA: { usdPrice: 0.5 } }),
        dexscreener: () =>
          json([
            { baseToken: { address: 'MintB' }, priceUsd: '2', liquidity: { usd: 10 } },
            { baseToken: { address: 'MintB' }, priceUsd: '3', liquidity: { usd: 1000 } },
          ]),
      }),
    );
    const feed = new PriceFeed(f, () => 0);
    const first = await feed.tokenUsd(['MintA', 'MintB', 'MintC']);
    expect(first.get('MintA')).toBe(0.5);
    expect(first.get('MintB')).toBe(3);
    expect(first.has('MintC')).toBe(false);
    const n = f.mock.calls.length;
    await feed.tokenUsd(['MintA', 'MintB']);
    expect(f.mock.calls.length).toBe(n);
  });

  it('knows the wrapped SOL mint', () => {
    expect(WSOL).toBe('So11111111111111111111111111111111111111112');
  });
});
