/** Fixed-window counters: simple, in memory, enough for one small instance. */
export class Limiter {
  private windows = new Map<string, { start: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  constructor(limit: number, windowMs: number, now: () => number) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
  }

  /** Counts a request that costs `n`; returns seconds to wait when it doesn't fit in the limit, else 0. */
  take(key: string, n = 1): number {
    if (this.limit <= 0) return 0;
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || t - w.start >= this.windowMs) {
      w = { start: t, count: 0 };
      this.windows.set(key, w);
      if (this.windows.size > 10_000) this.prune(t);
    }
    if (w.count + n > this.limit) return Math.ceil((w.start + this.windowMs - t) / 1000);
    w.count += n;
    return 0;
  }

  /** Requests left in the current window, or null without a limit. */
  left(key: string): number | null {
    if (this.limit <= 0) return null;
    const w = this.windows.get(key);
    return !w || this.now() - w.start >= this.windowMs ? this.limit : this.limit - w.count;
  }

  /** Gives back a request that failed before reaching Claude. */
  refund(key: string, n = 1) {
    const w = this.windows.get(key);
    if (w) w.count = Math.max(0, w.count - n);
  }

  private prune(t: number) {
    for (const [k, w] of this.windows) if (t - w.start >= this.windowMs) this.windows.delete(k);
  }
}
