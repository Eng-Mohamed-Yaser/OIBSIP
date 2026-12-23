import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { Logger } from 'pino';
import type { OutboxEvent } from '../types/outbox.types.js';
import { OutboxClaimLostError, OutboxHandlerError } from '../errors/outbox-processing.error.js';
import { OutboxWorker, type OutboxWorkerOptions } from './outbox.worker.js';

const now = new Date('2026-12-23T12:00:00.000Z');

function event(overrides: Partial<OutboxEvent> = {}): OutboxEvent {
  return {
    _id: new Types.ObjectId(),
    eventType: 'payment.captured',
    aggregateType: 'order',
    aggregateId: new Types.ObjectId(),
    payload: {},
    status: 'processing',
    attempts: 1,
    maxAttempts: 5,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function silentLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn()
  } as unknown as Logger;
}

function setup(
  overrides: Partial<OutboxWorkerOptions> = {},
  options: { due?: OutboxEvent | null } = {}
) {
  const dueEvent = options.due === undefined ? event() : options.due;
  const claimed = dueEvent ? { ...dueEvent, attempts: dueEvent.attempts, status: 'processing' as const } : null;
  const mocks = {
    findDuePendingEvents: vi.fn(async () => (dueEvent ? [dueEvent] : [])),
    claimOutboxEvent: vi.fn(async () => claimed),
    renewOutboxClaim: vi.fn(async () => claimed),
    completeOutboxEvent: vi.fn(async () => claimed),
    scheduleOutboxRetry: vi.fn(async () => claimed),
    failOutboxEvent: vi.fn(async () => claimed),
    recoverExpiredClaims: vi.fn(async () => []),
    deleteExpiredOutboxEvents: vi.fn(async () => ({ deletedProcessed: 0, deletedFailed: 0 })),
    getOutboxOperationalStats: vi.fn(async () => ({
      statusCounts: { pending: 0, processing: 0, processed: 0, failed: 0 },
      total: 0,
      ambiguousFailedCount: 0,
      oldestPendingAgeMs: null
    })),
    logger: silentLogger()
  };
  const handler = vi.fn(
    (overrides.handler ?? (async () => undefined)) as (context: unknown) => Promise<unknown>
  );
  const worker = new OutboxWorker({
    leaseDurationMs: 30_000,
    pollIntervalMs: 1_000,
    batchSize: 10,
    maintenanceIntervalMs: 60 * 60 * 1000,
    now: () => now,
    random: () => 0,
    enableLeaseHeartbeat: false,
    ...mocks,
    ...overrides,
    handler
  } as unknown as OutboxWorkerOptions);
  return { worker, mocks, handler };
}

describe('OutboxWorker', () => {
  it('claims due events, runs the handler with the fencing attempt, and completes them', async () => {
    const due = event();
    const { worker, mocks, handler } = setup({}, { due });

    await worker.runOnce();

    expect(mocks.findDuePendingEvents).toHaveBeenCalledWith(now, 10);
    expect(mocks.claimOutboxEvent).toHaveBeenCalledWith(due._id, now);
    expect(handler).toHaveBeenCalledWith({
      event: expect.objectContaining({ _id: due._id, attempts: 1 }),
      claim: { eventId: due._id, attempt: 1 }
    });
    expect(mocks.completeOutboxEvent).toHaveBeenCalledWith({ eventId: due._id, attempt: 1 }, now);
    expect(mocks.scheduleOutboxRetry).not.toHaveBeenCalled();
    expect(mocks.failOutboxEvent).not.toHaveBeenCalled();
  });

  it('schedules a transient failure using the approved jittered delay and never double-increments', async () => {
    const due = event({ attempts: 1 });
    const { worker, mocks } = setup(
      {
        handler: async () => {
          throw new OutboxHandlerError('rate limited', {
            kind: 'transient',
            code: 'EMAIL_RATE_LIMITED',
            retryAfterMs: 120_000
          });
        }
      },
      { due }
    );

    await worker.runOnce();

    expect(mocks.scheduleOutboxRetry).toHaveBeenCalledWith(
      { eventId: due._id, attempt: 1 },
      {
        now,
        nextAttemptAt: new Date(now.getTime() + 120_000),
        lastError: 'TRANSIENT_ERROR: EMAIL_RATE_LIMITED',
        delivery: undefined
      }
    );
    expect(mocks.failOutboxEvent).not.toHaveBeenCalled();
    expect(mocks.completeOutboxEvent).not.toHaveBeenCalled();
  });

  it('terminally fails on retry exhaustion without scheduling a sixth attempt', async () => {
    const due = event({ attempts: 5, maxAttempts: 5 });
    const { worker, mocks } = setup(
      {
        handler: async () => {
          throw new OutboxHandlerError('still failing', { kind: 'transient', code: 'EMAIL_PROVIDER_UNAVAILABLE' });
        }
      },
      { due }
    );

    await worker.runOnce();

    expect(mocks.scheduleOutboxRetry).not.toHaveBeenCalled();
    expect(mocks.failOutboxEvent).toHaveBeenCalledWith(
      { eventId: due._id, attempt: 5 },
      expect.objectContaining({
        failedAt: now,
        lastError: 'RETRY_EXHAUSTED: EMAIL_PROVIDER_UNAVAILABLE after 5 attempts'
      })
    );
  });

  it('terminally fails permanent and ambiguous outcomes immediately with distinct markers', async () => {
    for (const [kind, code, marker] of [
      ['permanent', 'EMAIL_PROVIDER_REJECTED', 'PERMANENT_ERROR'],
      ['ambiguous', 'EMAIL_TIMEOUT', 'AMBIGUOUS_OUTCOME']
    ] as const) {
      const due = event();
      const { worker, mocks } = setup(
        {
          handler: async () => {
            throw new OutboxHandlerError('failure', {
              kind,
              code,
              delivery: { idempotencyKey: 'notif:v1:abc' }
            });
          }
        },
        { due }
      );

      await worker.runOnce();

      expect(mocks.scheduleOutboxRetry).not.toHaveBeenCalled();
      expect(mocks.failOutboxEvent).toHaveBeenCalledWith(
        { eventId: due._id, attempt: 1 },
        expect.objectContaining({
          failedAt: now,
          lastError: `${marker}: ${code}`,
          delivery: expect.objectContaining({
            idempotencyKey: 'notif:v1:abc',
            phase: kind === 'ambiguous' ? 'ambiguous' : 'failed',
            ...(kind === 'ambiguous' ? { ambiguous: true } : {})
          })
        })
      );
    }
  });

  it('leaves state untouched when the worker no longer owns the claim', async () => {
    const due = event();
    const { worker, mocks, handler } = setup({}, { due });
    mocks.completeOutboxEvent.mockResolvedValueOnce(null as never);
    await worker.runOnce();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleOutboxRetry).not.toHaveBeenCalled();
    expect(mocks.failOutboxEvent).not.toHaveBeenCalled();

    const failedSetup = setup(
      {
        handler: async () => {
          throw new OutboxClaimLostError();
        }
      },
      { due }
    );
    await failedSetup.worker.runOnce();
    expect(failedSetup.mocks.failOutboxEvent).not.toHaveBeenCalled();
  });

  it('handles unexpected handler errors as transient', async () => {
    const due = event();
    const { worker, mocks } = setup(
      {
        handler: async () => {
          throw new Error('database blip');
        }
      },
      { due }
    );
    await worker.runOnce();
    expect(mocks.scheduleOutboxRetry).toHaveBeenCalledWith(
      { eventId: due._id, attempt: 1 },
      expect.objectContaining({ lastError: 'TRANSIENT_ERROR: UNEXPECTED_HANDLER_ERROR' })
    );
    expect(
      JSON.stringify((mocks.logger.warn as unknown as { mock: { calls: unknown[] } }).mock.calls)
    ).not.toContain('database blip');
  });

  it('dispatches due events to BullMQ without claiming, then claims atomically when processing a job', async () => {
    const due = event({ status: 'pending', attempts: 0 });
    const enqueue = vi.fn(async () => undefined);
    const start = vi.fn(async () => undefined);
    const stop = vi.fn(async () => undefined);
    const jobQueue = { isAvailable: () => true, enqueue, start, stop };
    const { worker, mocks, handler } = setup({ jobQueue }, { due });

    await worker.runOnce();
    expect(enqueue).toHaveBeenCalledWith(due._id);
    expect(mocks.claimOutboxEvent).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();

    await worker.processEventById(due._id);
    expect(mocks.claimOutboxEvent).toHaveBeenCalledWith(due._id, now);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(mocks.completeOutboxEvent).toHaveBeenCalledTimes(1);
  });

  it('keeps events pending and logs when BullMQ publishing fails during a Redis outage', async () => {
    const due = event({ status: 'pending', attempts: 0 });
    const jobQueue = {
      isAvailable: () => false,
      enqueue: vi.fn(async () => {
        throw new Error('Redis down');
      }),
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined)
    };
    const { worker, mocks } = setup({ jobQueue }, { due });

    await worker.runOnce();

    expect(jobQueue.enqueue).toHaveBeenCalledWith(due._id);
    expect(mocks.claimOutboxEvent).not.toHaveBeenCalled();
    expect(mocks.failOutboxEvent).not.toHaveBeenCalled();
    expect(mocks.scheduleOutboxRetry).not.toHaveBeenCalled();
    expect(
      (mocks.logger.warn as unknown as { mock: { calls: unknown[] } }).mock.calls.flat()
    ).toContainEqual(expect.objectContaining({ eventId: due._id.toString() }));
  });

  it('starts and stops the BullMQ consumer with graceful lifecycle', async () => {
    const start = vi.fn(async () => undefined);
    const stop = vi.fn(async () => undefined);
    const jobQueue = {
      isAvailable: () => true,
      enqueue: vi.fn(async () => undefined),
      start,
      stop
    };
    const { worker, mocks } = setup({ jobQueue }, { due: null });

    await worker.start();
    expect(start).toHaveBeenCalledTimes(1);
    await worker.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(mocks.recoverExpiredClaims).toHaveBeenCalled();
  });

  it('runs maintenance safely and starts/stops without processing after stop', async () => {
    const { worker, mocks } = setup();
    await worker.runMaintenance();
    expect(mocks.recoverExpiredClaims).toHaveBeenCalled();
    expect(mocks.deleteExpiredOutboxEvents).toHaveBeenCalledWith(now);
    expect(mocks.getOutboxOperationalStats).toHaveBeenCalledWith(now);
    await worker.stop();
  });

  it('propagates injected random into expired-claim recovery and retry jitter', async () => {
    const random = vi.fn(() => 1);
    const due = event({ attempts: 1, maxAttempts: 5 });
    const { worker, mocks } = setup(
      {
        random,
        handler: async () => {
          throw new OutboxHandlerError('temporary', {
            kind: 'transient',
            code: 'EMAIL_PROVIDER_UNAVAILABLE'
          });
        }
      },
      { due }
    );

    await worker.runOnce();

    expect(mocks.recoverExpiredClaims).toHaveBeenCalledWith(
      expect.objectContaining({
        now,
        leaseDurationMs: 30_000,
        limit: 10,
        random
      })
    );
    expect(mocks.scheduleOutboxRetry).toHaveBeenCalledWith(
      { eventId: due._id, attempt: 1 },
      expect.objectContaining({
        nextAttemptAt: new Date(now.getTime() + 72_000)
      })
    );
  });

  it('logs claim loss and does not report success when failure updates are rejected by fencing', async () => {
    const cases = [
      {
        name: 'permanent',
        attempts: 1,
        error: new OutboxHandlerError('permanent', {
          kind: 'permanent' as const,
          code: 'EMAIL_PROVIDER_REJECTED'
        }),
        method: 'failOutboxEvent' as const,
        rejectedOutcome: 'failed_permanent'
      },
      {
        name: 'ambiguous',
        attempts: 1,
        error: new OutboxHandlerError('ambiguous', {
          kind: 'ambiguous' as const,
          code: 'EMAIL_TIMEOUT'
        }),
        method: 'failOutboxEvent' as const,
        rejectedOutcome: 'failed_ambiguous_manual_review'
      },
      {
        name: 'retry exhausted',
        attempts: 5,
        maxAttempts: 5,
        error: new OutboxHandlerError('transient', {
          kind: 'transient' as const,
          code: 'EMAIL_PROVIDER_UNAVAILABLE'
        }),
        method: 'failOutboxEvent' as const,
        rejectedOutcome: 'failed_retry_exhausted'
      },
      {
        name: 'transient retry',
        attempts: 1,
        error: new OutboxHandlerError('transient', {
          kind: 'transient' as const,
          code: 'EMAIL_PROVIDER_UNAVAILABLE'
        }),
        method: 'scheduleOutboxRetry' as const,
        rejectedOutcome: 'scheduled_retry'
      }
    ];

    for (const testCase of cases) {
      const due = event({
        attempts: testCase.attempts,
        ...(testCase.maxAttempts === undefined ? {} : { maxAttempts: testCase.maxAttempts })
      });
      const { worker, mocks } = setup(
        {
          handler: async () => {
            throw testCase.error;
          }
        },
        { due }
      );
      mocks[testCase.method].mockResolvedValueOnce(null as never);

      await worker.runOnce();

      const errorCalls = (mocks.logger.error as unknown as { mock: { calls: unknown[] } }).mock.calls;
      const warnCalls = (mocks.logger.warn as unknown as { mock: { calls: unknown[] } }).mock.calls;
      expect(JSON.stringify(errorCalls)).not.toContain(testCase.rejectedOutcome);
      expect(JSON.stringify(warnCalls)).not.toContain(testCase.rejectedOutcome);
      expect(
        warnCalls.some((call) => {
          const args = call as unknown[];
          const payload = args[0];
          return (
            typeof payload === 'object' &&
            payload !== null &&
            (payload as Record<string, unknown>).outcome === 'claim_lost_on_failure_update'
          );
        })
      ).toBe(true);
    }
  });
});
