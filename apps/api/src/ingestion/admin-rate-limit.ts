export const ADMIN_RATE_LIMIT_MAX_REQUESTS = 5;
export const ADMIN_RATE_LIMIT_WINDOW_MS = 60_000;

export type RateLimitResult =
  { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

interface WindowState {
  readonly windowStart: number;
  count: number;
}

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, WindowState>();

  constructor(private readonly now: () => number = Date.now) {}

  consume(key: string): RateLimitResult {
    const rawTimestamp = this.now();
    const timestamp = Number.isFinite(rawTimestamp) ? rawTimestamp : 0;
    const existing = this.windows.get(key);

    if (
      existing === undefined ||
      timestamp < existing.windowStart ||
      timestamp - existing.windowStart >= ADMIN_RATE_LIMIT_WINDOW_MS
    ) {
      this.windows.set(key, { windowStart: timestamp, count: 1 });
      return { allowed: true };
    }

    if (existing.count >= ADMIN_RATE_LIMIT_MAX_REQUESTS) {
      const remainingMs = ADMIN_RATE_LIMIT_WINDOW_MS - (timestamp - existing.windowStart);
      const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      return { allowed: false, retryAfterSeconds };
    }

    existing.count += 1;
    return { allowed: true };
  }
}
