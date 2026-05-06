import { logger } from './logger';

interface WindowEntry {
  count: number;
  windowStart: number;
}

/**
 * Simple in-memory sliding-window rate limiter.
 * Keyed by arbitrary strings (IP, user ID, etc.).
 */
export class RateLimiter {
  private windows = new Map<string, WindowEntry>();

  constructor(
    private readonly limit: number,      // max requests
    private readonly windowMs: number    // window size in ms
  ) {}

  /**
   * Returns true if the key is within the allowed rate.
   */
  isAllowed(key: string): boolean {
    const now = Date.now();
    const entry = this.windows.get(key);

    if (!entry || now - entry.windowStart >= this.windowMs) {
      this.windows.set(key, { count: 1, windowStart: now });
      return true;
    }

    if (entry.count < this.limit) {
      entry.count++;
      return true;
    }

    logger.warn('Rate limit exceeded', { key, count: entry.count, limit: this.limit });
    return false;
  }

  reset(key?: string): void {
    if (key) this.windows.delete(key);
    else this.windows.clear();
  }
}

// Default: 100 requests per minute
export const defaultRateLimiter = new RateLimiter(100, 60_000);
