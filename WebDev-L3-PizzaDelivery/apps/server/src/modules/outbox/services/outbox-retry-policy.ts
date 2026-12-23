// C6 approved retry schedule. Failure of attempt 1 waits 1m before attempt 2, then 5m, 15m,
// and 60m before attempts 3, 4, and 5 respectively. Five total attempts including the initial one.
export const OUTBOX_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;
export const OUTBOX_MAX_JITTER_RATIO = 0.2;

export interface RetryDelayInput {
  nextAttemptNumber: number;
  random?: (() => number) | undefined;
  retryAfterMs?: number | undefined;
}

// Applies up to +20% jitter to spread retries, then honors a longer provider Retry-After delay.
export function computeOutboxRetryDelayMs(input: RetryDelayInput): number {
  const index = input.nextAttemptNumber - 2;
  const baseDelay = OUTBOX_RETRY_DELAYS_MS[index];
  if (baseDelay === undefined) {
    throw new RangeError('Outbox retry delay is only defined for attempts 2 through 5');
  }
  const random = input.random ?? Math.random;
  const randomValue = random();
  const normalizedRandom = Number.isFinite(randomValue)
    ? Math.min(1, Math.max(0, randomValue))
    : 0;
  const jittered = Math.floor(baseDelay * (1 + normalizedRandom * OUTBOX_MAX_JITTER_RATIO));
  if (input.retryAfterMs !== undefined && Number.isFinite(input.retryAfterMs)) {
    const honored = Math.max(0, Math.ceil(input.retryAfterMs));
    return Math.max(jittered, honored);
  }
  return jittered;
}
