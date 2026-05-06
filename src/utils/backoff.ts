/**
 * Returns the delay in milliseconds for a given retry attempt
 * using full-jitter exponential backoff.
 *
 * delay = random(0, min(cap, base * 2^attempt))
 *
 * @param attempt  – 0-indexed attempt number
 * @param baseMs   – base delay in ms (default 500 ms)
 * @param capMs    – maximum delay in ms (default 30 s)
 */
export function exponentialBackoff(
  attempt: number,
  baseMs = 500,
  capMs = 30_000
): number {
  const ceiling = Math.min(capMs, baseMs * Math.pow(2, attempt));
  return Math.floor(Math.random() * ceiling);
}

/**
 * Promise-based sleep helper.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
