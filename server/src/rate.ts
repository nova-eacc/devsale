export type Priority = 'high' | 'low';

export class TokenBucket {
  private tokens: number;
  private last: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly queues: Record<Priority, (() => void)[]> = { high: [], low: [] };

  constructor(
    readonly rate: number,
    readonly capacity: number = Math.max(1, rate),
    private readonly now: () => number = () => performance.now(),
  ) {
    this.tokens = this.capacity;
    this.last = this.now();
  }

  get queued(): number {
    return this.queues.high.length + this.queues.low.length;
  }

  private refill() {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.rate);
    this.last = t;
  }

  private drain() {
    this.timer = null;
    this.refill();
    while (this.tokens >= 1) {
      const next = this.queues.high.shift() ?? this.queues.low.shift();
      if (!next) return;
      this.tokens -= 1;
      next();
    }
    if (this.queued > 0) {
      this.timer = setTimeout(() => this.drain(), Math.max(1, Math.ceil(((1 - this.tokens) / this.rate) * 1000)));
    }
  }

  take(priority: Priority = 'high'): Promise<void> {
    return new Promise((resolve) => {
      this.queues[priority].push(resolve);
      if (!this.timer) this.drain();
    });
  }
}
