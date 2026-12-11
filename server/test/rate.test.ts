import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TokenBucket } from '../src/rate.js';

describe('TokenBucket', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const run = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  it('serves a burst of `capacity` immediately, then paces at `rate`', async () => {
    const bucket = new TokenBucket(10);
    let served = 0;
    for (let i = 0; i < 30; i++) void bucket.take().then(() => served++);
    await run(0);
    expect(served).toBe(10);
    await run(1000);
    expect(served).toBe(20);
    await run(1000);
    expect(served).toBe(30);
  });

  it('never exceeds the configured rate over a long window', async () => {
    const bucket = new TokenBucket(50);
    const stamps: number[] = [];
    for (let i = 0; i < 400; i++) void bucket.take().then(() => stamps.push(performance.now()));
    await run(10_000);
    expect(stamps.length).toBe(400);
    for (let i = 0; i + 100 < stamps.length; i++) {
      expect(stamps[i + 100]! - stamps[i]!).toBeGreaterThanOrEqual(990);
    }
    expect(stamps[stamps.length - 1]!).toBeGreaterThanOrEqual(6900);
  });

  it('serves high priority before queued low priority', async () => {
    const bucket = new TokenBucket(1, 1);
    await bucket.take();
    const order: string[] = [];
    void bucket.take('low').then(() => order.push('low1'));
    void bucket.take('low').then(() => order.push('low2'));
    void bucket.take('high').then(() => order.push('high'));
    await run(3500);
    expect(order).toEqual(['high', 'low1', 'low2']);
  });

  it('uses the public-endpoint rate of 5 rps', async () => {
    const bucket = new TokenBucket(5);
    let served = 0;
    for (let i = 0; i < 20; i++) void bucket.take().then(() => served++);
    await run(0);
    expect(served).toBe(5);
    await run(1000);
    expect(served).toBe(10);
  });
});
