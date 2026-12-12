// Exponential backoff plus up to 10% jitter, capped at maxDelayMs.
export function computeRetryDelayMs(
  baseDelayMs: number,
  maxDelayMs: number,
  attemptNumber: number,
  jitterFn: () => number = Math.random,
): number {
  const exponential = baseDelayMs * 2 ** (attemptNumber - 1);
  const base = Math.min(maxDelayMs, exponential);
  const jitter = base * 0.1 * jitterFn();
  return Math.round(Math.min(maxDelayMs, base + jitter));
}
