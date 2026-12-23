import { describe, expect, it } from 'vitest';
import {
  OUTBOX_MAX_JITTER_RATIO,
  OUTBOX_RETRY_DELAYS_MS,
  computeOutboxRetryDelayMs
} from './outbox-retry-policy.js';

describe('outbox retry policy', () => {
  it('uses the approved 1m/5m/15m/60m schedule for attempts 2 through 5', () => {
    expect(OUTBOX_RETRY_DELAYS_MS).toEqual([60_000, 300_000, 900_000, 3_600_000]);
    for (let nextAttempt = 2; nextAttempt <= 5; nextAttempt += 1) {
      expect(computeOutboxRetryDelayMs({ nextAttemptNumber: nextAttempt, random: () => 0 })).toBe(
        OUTBOX_RETRY_DELAYS_MS[nextAttempt - 2]
      );
    }
  });

  it('applies at most 20% positive jitter', () => {
    expect(OUTBOX_MAX_JITTER_RATIO).toBe(0.2);
    expect(computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 1 })).toBe(72_000);
    expect(computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 0.5 })).toBe(66_000);
    expect(computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 5 })).toBe(72_000);
    expect(computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => -1 })).toBe(60_000);
    expect(computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => Number.NaN })).toBe(
      60_000
    );
  });

  it('honors a longer Retry-After delay but never shortens the jittered delay', () => {
    expect(
      computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 0, retryAfterMs: 120_000 })
    ).toBe(120_000);
    expect(
      computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 0, retryAfterMs: 1_000 })
    ).toBe(60_000);
    expect(
      computeOutboxRetryDelayMs({ nextAttemptNumber: 2, random: () => 0, retryAfterMs: -50 })
    ).toBe(60_000);
    expect(
      computeOutboxRetryDelayMs({
        nextAttemptNumber: 2,
        random: () => 0,
        retryAfterMs: Number.POSITIVE_INFINITY
      })
    ).toBe(60_000);
  });

  it('rejects attempt numbers outside the approved retry schedule', () => {
    expect(() => computeOutboxRetryDelayMs({ nextAttemptNumber: 1 })).toThrow(RangeError);
    expect(() => computeOutboxRetryDelayMs({ nextAttemptNumber: 6 })).toThrow(RangeError);
  });
});
