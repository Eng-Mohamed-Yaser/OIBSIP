import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { OutboxEventModel } from './models/outbox-event.model.js';
import * as outboxRepository from './repositories/outbox.repository.js';

const LEASE_MS = 30_000;

function baseEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    eventType: 'test.event',
    aggregateType: 'order',
    aggregateId: new Types.ObjectId(),
    payload: { marker: true },
    status: 'pending',
    attempts: 0,
    maxAttempts: 3,
    ...overrides
  };
}

async function createEvent(overrides: Record<string, unknown> = {}) {
  const event = await OutboxEventModel.create(baseEvent(overrides));
  const timestamps: Record<string, Date> = {};
  if (overrides.createdAt instanceof Date) timestamps.createdAt = overrides.createdAt;
  if (overrides.updatedAt instanceof Date) timestamps.updatedAt = overrides.updatedAt;
  if (Object.keys(timestamps).length > 0) {
    await OutboxEventModel.updateOne(
      { _id: event._id },
      { $set: timestamps },
      { timestamps: false }
    ).exec();
  }
  return event;
}

describe('outbox foundation integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await OutboxEventModel.init();
  });

  beforeEach(async () => {
    await OutboxEventModel.deleteMany({});
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('retrieves eligible due pending events in index order and excludes ineligible ones', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const dueEarlier = await createEvent({ nextAttemptAt: new Date(now.getTime() - 60_000) });
    const dueNoNext = await createEvent();
    const future = await createEvent({ nextAttemptAt: new Date(now.getTime() + 60_000) });
    await createEvent({ status: 'processing', updatedAt: new Date(now.getTime() - 60_000) });
    await createEvent({ status: 'processed', processedAt: new Date(now.getTime() - 60_000) });
    await createEvent({ status: 'failed' });
    const exhausted = await createEvent({ attempts: 3, maxAttempts: 3 });

    const due = await outboxRepository.findDuePendingEvents(now, 50);

    expect(due).toHaveLength(2);
    expect(due.map((event) => event._id.toString())).toEqual([
      dueNoNext._id.toString(),
      dueEarlier._id.toString()
    ]);
    expect(due.map((event) => event._id.toString())).not.toContain(future._id.toString());
    expect(due.map((event) => event._id.toString())).not.toContain(exhausted._id.toString());
  });

  it('allows exactly one of two concurrent workers to claim the same eligible event', async () => {
    const event = await createEvent();
    const now = new Date();

    const [first, second] = await Promise.all([
      outboxRepository.claimOutboxEvent(event._id, now),
      outboxRepository.claimOutboxEvent(event._id, now)
    ]);

    const winners = [first, second].filter((claim) => claim !== null);
    expect(winners).toHaveLength(1);
    const claimed = winners[0];
    if (!claimed) return;
    expect(claimed.status).toBe('processing');
    expect(claimed.attempts).toBe(1);

    const stored = await OutboxEventModel.findById(event._id).lean().exec();
    expect(stored?.status).toBe('processing');
    expect(stored?.attempts).toBe(1);
  });

  it('does not claim events that are not due, not pending, or at max attempts', async () => {
    const now = new Date();
    const future = await createEvent({ nextAttemptAt: new Date(now.getTime() + 60_000) });
    const processed = await createEvent({ status: 'processed', processedAt: now });
    const failed = await createEvent({ status: 'failed' });
    const exhausted = await createEvent({ attempts: 3, maxAttempts: 3 });

    for (const event of [future, processed, failed, exhausted]) {
      expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
    }
    const unchanged = await OutboxEventModel.findById(exhausted._id).lean().exec();
    expect(unchanged?.attempts).toBe(3);
    expect(unchanged?.status).toBe('pending');
  });

  it('validates claim ownership and fencing attempts for completion and renewal', async () => {
    const event = await createEvent();
    const now = new Date();
    const claimed = await outboxRepository.claimOutboxEvent(event._id, now);
    expect(claimed?.attempts).toBe(1);

    expect(
      await outboxRepository.renewOutboxClaim({ eventId: event._id, attempt: 2 }, now)
    ).toBeNull();
    expect(
      await outboxRepository.completeOutboxEvent({ eventId: event._id, attempt: 2 }, now)
    ).toBeNull();
    const stillProcessing = await OutboxEventModel.findById(event._id).lean().exec();
    expect(stillProcessing?.status).toBe('processing');
    expect(stillProcessing?.processedAt).toBeUndefined();

    const renewed = await outboxRepository.renewOutboxClaim(
      { eventId: event._id, attempt: 1 },
      new Date(now.getTime() + 1_000)
    );
    expect(renewed).not.toBeNull();

    const processedAt = new Date(now.getTime() + 2_000);
    const completed = await outboxRepository.completeOutboxEvent(
      { eventId: event._id, attempt: 1 },
      processedAt
    );
    expect(completed?.status).toBe('processed');
    expect(completed?.processedAt?.toISOString()).toBe(processedAt.toISOString());
    expect(completed?.attempts).toBe(1);

    // Terminal state cannot be reopened or completed again.
    expect(
      await outboxRepository.completeOutboxEvent({ eventId: event._id, attempt: 1 }, processedAt)
    ).toBeNull();
    expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
    expect(
      await outboxRepository.renewOutboxClaim({ eventId: event._id, attempt: 1 }, processedAt)
    ).toBeNull();
  });

  it('prevents a stale worker from completing an event after another worker reclaimed it', async () => {
    const event = await createEvent({ maxAttempts: 3 });
    const claimTime = new Date(Date.now() - 120_000);
    const claimedByA = await outboxRepository.claimOutboxEvent(event._id, claimTime);
    expect(claimedByA?.attempts).toBe(1);

    const now = new Date();
    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS
    });
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe('pending');

    const retryAt = new Date(now.getTime() + 120_000);
    const claimedByB = await outboxRepository.claimOutboxEvent(event._id, retryAt);
    expect(claimedByB?.attempts).toBe(2);
    expect(claimedByB?.status).toBe('processing');

    // Stale worker A still holds attempt 1 and must not overwrite worker B's claim/result.
    const staleComplete = await outboxRepository.completeOutboxEvent(
      { eventId: event._id, attempt: 1 },
      now
    );
    expect(staleComplete).toBeNull();
    const stillB = await OutboxEventModel.findById(event._id).lean().exec();
    expect(stillB?.status).toBe('processing');
    expect(stillB?.attempts).toBe(2);
    expect(stillB?.processedAt).toBeUndefined();

    const completedByB = await outboxRepository.completeOutboxEvent(
      { eventId: event._id, attempt: 2 },
      now
    );
    expect(completedByB?.status).toBe('processed');
    expect(completedByB?.attempts).toBe(2);
  });

  it('detects expired leases and recovers them without overwriting a renewed lease', async () => {
    const now = new Date();
    const expired = await createEvent();
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    await outboxRepository.claimOutboxEvent(expired._id, old);

    const active = await createEvent();
    const claimedActive = await outboxRepository.claimOutboxEvent(active._id, now);
    expect(claimedActive).not.toBeNull();

    const detected = await outboxRepository.findExpiredProcessingClaims(now, LEASE_MS);
    expect(detected.map((event) => event._id.toString())).toEqual([expired._id.toString()]);

    // Renew the expired claim before recovery: recovery must not overwrite the renewed lease.
    const renewed = await outboxRepository.renewOutboxClaim(
      { eventId: expired._id, attempt: 1 },
      now
    );
    expect(renewed).not.toBeNull();
    const recoveredAfterRenewal = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS
    });
    expect(recoveredAfterRenewal).toEqual([]);

    // Renew the other active claim so only the first event's lease is expired at `later`.
    const later = new Date(now.getTime() + LEASE_MS + 1);
    const renewedActive = await outboxRepository.renewOutboxClaim(
      { eventId: active._id, attempt: 1 },
      later
    );
    expect(renewedActive).not.toBeNull();

    // After the renewed lease expires, recovery returns it to pending with attempts preserved.
    const recovered = await outboxRepository.recoverExpiredClaims({
      now: later,
      leaseDurationMs: LEASE_MS,
      random: () => 0
    });
    expect(recovered.map((event) => event._id.toString())).toEqual([expired._id.toString()]);
    expect(recovered[0]?.status).toBe('pending');
    expect(recovered[0]?.attempts).toBe(1);
    expect(recovered[0]?.nextAttemptAt?.toISOString()).toBe(
      new Date(later.getTime() + 60_000).toISOString()
    );
  });

  it('schedules recovery delays for attempts 1-4 without resetting attempts or retrying immediately', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const delays = [60_000, 300_000, 900_000, 3_600_000];
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const event = await createEvent({
        status: 'processing',
        attempts: attempt,
        maxAttempts: 5,
        updatedAt: old
      });

      const recovered = await outboxRepository.recoverExpiredClaims({
        now,
        leaseDurationMs: LEASE_MS,
        random: () => 0
      });
      expect(recovered).toHaveLength(1);
      expect(recovered[0]?._id.toString()).toBe(event._id.toString());
      expect(recovered[0]?.status).toBe('pending');
      expect(recovered[0]?.attempts).toBe(attempt);
      expect(recovered[0]?.nextAttemptAt?.toISOString()).toBe(
        new Date(now.getTime() + delays[attempt - 1]!).toISOString()
      );

      await OutboxEventModel.deleteMany({});
    }

    const jittered = await createEvent({
      status: 'processing',
      attempts: 1,
      maxAttempts: 5,
      updatedAt: old
    });
    const recoveredJittered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS,
      random: () => 1
    });
    expect(recoveredJittered[0]?._id.toString()).toBe(jittered._id.toString());
    expect(recoveredJittered[0]?.nextAttemptAt?.toISOString()).toBe(
      new Date(now.getTime() + 72_000).toISOString()
    );
  });

  it('keeps concurrent lease renewal and recovery mutually exclusive', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 2 * LEASE_MS);

    for (let index = 0; index < 5; index += 1) {
      const event = await createEvent();
      await outboxRepository.claimOutboxEvent(event._id, old);
      const [renewed, recovered] = await Promise.all([
        outboxRepository.renewOutboxClaim({ eventId: event._id, attempt: 1 }, now),
        outboxRepository.recoverExpiredClaims({ now, leaseDurationMs: LEASE_MS, limit: 1 })
      ]);

      expect(renewed !== null && recovered.length > 0).toBe(false);
      const stored = await OutboxEventModel.findById(event._id).lean().exec();
      expect(stored?.attempts).toBe(1);
      if (renewed) {
        expect(stored?.status).toBe('processing');
        expect(stored?.updatedAt.toISOString()).toBe(now.toISOString());
      } else {
        expect(stored?.status).toBe('pending');
      }
    }
  });

  it('preserves maxAttempts bounds and terminally fails exhausted expired claims', async () => {
    const event = await createEvent({ maxAttempts: 2 });
    let claimTime = new Date(Date.now() - 4 * LEASE_MS);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const claimed = await outboxRepository.claimOutboxEvent(event._id, claimTime);
      expect(claimed?.attempts).toBe(attempt);
      const recoveryTime = new Date(claimTime.getTime() + 2 * LEASE_MS);
      const expired = await outboxRepository.recoverExpiredClaims({
        now: recoveryTime,
        leaseDurationMs: LEASE_MS,
        random: () => 0
      });
      expect(expired).toHaveLength(1);
      expect(expired[0]?.status).toBe(attempt === 1 ? 'pending' : 'failed');
      if (attempt === 1) {
        expect(expired[0]?.nextAttemptAt?.toISOString()).toBe(
          new Date(recoveryTime.getTime() + 60_000).toISOString()
        );
        claimTime = new Date(recoveryTime.getTime() + 60_000);
      } else {
        claimTime = recoveryTime;
      }
    }

    // attempts === maxAttempts: the expired final claim becomes terminally failed and cannot be
    // reclaimed or recovered a second time.
    const later = new Date(claimTime.getTime() + 2 * LEASE_MS);
    expect(await outboxRepository.claimOutboxEvent(event._id, later)).toBeNull();
    expect(
      await outboxRepository.recoverExpiredClaims({ now: later, leaseDurationMs: LEASE_MS })
    ).toEqual([]);
    const stored = await OutboxEventModel.findById(event._id).lean().exec();
    expect(stored?.attempts).toBe(2);
    expect(stored?.maxAttempts).toBe(2);
    expect(stored?.status).toBe('failed');
    expect(stored?.lastError).toBe('RETRY_EXHAUSTED: Processing lease expired at final attempt');
  });

  it('marks expired provider-delivery claims ambiguous and protects unresolved failures from retention', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const ambiguous = await createEvent({
      payload: { delivery: { phase: 'delivering', idempotencyKey: 'notif:v1:key' } }
    });
    await outboxRepository.claimOutboxEvent(ambiguous._id, old);

    const recovered = await outboxRepository.recoverExpiredClaims({ now, leaseDurationMs: LEASE_MS });
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe('failed');
    expect(recovered[0]?.lastError).toContain('AMBIGUOUS_OUTCOME:');
    expect(recovered[0]?.payload).toMatchObject({
      delivery: { phase: 'ambiguous', ambiguous: true, idempotencyKey: 'notif:v1:key' }
    });

    // Unresolved failures are not deleted; resolved failures older than 90 days are.
    const oldDate = new Date(now.getTime() - 91 * 86_400_000);
    const resolvedFailed = await createEvent({
      status: 'failed',
      updatedAt: oldDate,
      payload: { delivery: { resolved: true, resolvedAt: oldDate.toISOString() } }
    });
    const oldProcessed = await createEvent({ status: 'processed', processedAt: oldDate });
    const retention = await outboxRepository.deleteExpiredOutboxEvents(now);
    expect(retention).toEqual({ deletedProcessed: 1, deletedFailed: 1 });
    expect(await OutboxEventModel.findById(ambiguous._id).lean().exec()).not.toBeNull();
    expect(await OutboxEventModel.findById(resolvedFailed._id).lean().exec()).toBeNull();
    expect(await OutboxEventModel.findById(oldProcessed._id).lean().exec()).toBeNull();

    const stats = await outboxRepository.getOutboxOperationalStats(now);
    expect(stats.statusCounts.failed).toBe(1);
    expect(stats.ambiguousFailedCount).toBe(1);
  });

  it('validates explicit lease duration and limit inputs', async () => {
    const now = new Date();
    expect(() => outboxRepository.validateLeaseDurationMs(0)).toThrow(RangeError);
    expect(() => outboxRepository.validateLeaseDurationMs(-1)).toThrow(RangeError);
    expect(() => outboxRepository.validateLeaseDurationMs(1.5)).toThrow(RangeError);
    expect(() => outboxRepository.validateLeaseDurationMs(Number.NaN)).toThrow(RangeError);
    await expect(
      outboxRepository.recoverExpiredClaims({ now, leaseDurationMs: 0 })
    ).rejects.toThrow(RangeError);
    await expect(
      outboxRepository.findDuePendingEvents(now, 0)
    ).rejects.toThrow(RangeError);
  });

  it('rolls back claim state transitions when a MongoDB transaction aborts', async () => {
    const event = await createEvent();
    const now = new Date();
    const session = await mongoose.startSession();
    try {
      session.startTransaction();
      const claimed = await outboxRepository.claimOutboxEvent(event._id, now, session);
      expect(claimed?.status).toBe('processing');
      expect(claimed?.attempts).toBe(1);
      await session.abortTransaction();
    } finally {
      await session.endSession();
    }

    const afterAbort = await OutboxEventModel.findById(event._id).lean().exec();
    expect(afterAbort?.status).toBe('pending');
    expect(afterAbort?.attempts).toBe(0);

    const secondSession = await mongoose.startSession();
    try {
      secondSession.startTransaction();
      const claimed = await outboxRepository.claimOutboxEvent(event._id, now, secondSession);
      expect(claimed?.attempts).toBe(1);
      const completed = await outboxRepository.completeOutboxEvent(
        { eventId: event._id, attempt: 1 },
        now,
        secondSession
      );
      expect(completed?.status).toBe('processed');
      await secondSession.commitTransaction();
    } finally {
      await secondSession.endSession();
    }

    const afterCommit = await OutboxEventModel.findById(event._id).lean().exec();
    expect(afterCommit?.status).toBe('processed');
    expect(afterCommit?.attempts).toBe(1);
  });

  it('recovers expired delivering claims as manual-review ambiguity even on the final attempt', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const event = await createEvent({
      status: 'processing',
      attempts: 5,
      maxAttempts: 5,
      updatedAt: old,
      payload: { delivery: { phase: 'delivering', idempotencyKey: 'notif:v1:key' } }
    });

    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS,
      random: () => 0
    });

    expect(recovered).toHaveLength(1);
    expect(recovered[0]?._id.toString()).toBe(event._id.toString());
    expect(recovered[0]?.status).toBe('failed');
    expect(recovered[0]?.lastError).toContain('AMBIGUOUS_OUTCOME:');
    expect(recovered[0]?.nextAttemptAt).toBeUndefined();
    expect(recovered[0]?.payload).toMatchObject({
      delivery: { phase: 'ambiguous', ambiguous: true, idempotencyKey: 'notif:v1:key' }
    });
    expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
  });

  it('keeps prior ambiguous claims ambiguous and never schedules an automatic retry', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const event = await createEvent({
      status: 'processing',
      attempts: 2,
      maxAttempts: 5,
      updatedAt: old,
      payload: { delivery: { phase: 'ambiguous', ambiguous: true } }
    });

    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS
    });

    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe('failed');
    expect(recovered[0]?.attempts).toBe(2);
    expect(recovered[0]?.lastError).toContain('AMBIGUOUS_OUTCOME:');
    expect(recovered[0]?.payload).toMatchObject({
      delivery: { phase: 'ambiguous', ambiguous: true }
    });
    expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
  });

  it('completes accepted-phase recovery only with complete durable recipient evidence', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const complete = await createEvent({
      status: 'processing',
      attempts: 2,
      maxAttempts: 5,
      updatedAt: old,
      payload: {
        delivery: {
          phase: 'accepted',
          providerMessageId: 'msg_1',
          recipientDeliveries: [
            { recipientId: 'user_1', idempotencyKey: 'key_1', providerMessageId: 'msg_1' }
          ]
        }
      }
    });
    const incomplete = await createEvent({
      status: 'processing',
      attempts: 2,
      maxAttempts: 5,
      updatedAt: old,
      payload: {
        delivery: {
          phase: 'accepted',
          providerMessageId: 'msg_2',
          recipientDeliveries: [
            { recipientId: 'user_2', idempotencyKey: 'key_2' }
          ]
        }
      }
    });

    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS
    });
    const byId = new Map(recovered.map((entry) => [entry._id.toString(), entry]));

    const completeRecovered = byId.get(complete._id.toString());
    expect(completeRecovered?.status).toBe('processed');
    expect(completeRecovered?.processedAt?.toISOString()).toBe(now.toISOString());
    expect(completeRecovered?.lastError).toBeUndefined();

    const incompleteRecovered = byId.get(incomplete._id.toString());
    expect(incompleteRecovered?.status).toBe('failed');
    expect(incompleteRecovered?.lastError).toContain('AMBIGUOUS_OUTCOME:');
    expect(incompleteRecovered?.payload).toMatchObject({
      delivery: { phase: 'ambiguous', ambiguous: true }
    });
    expect(incompleteRecovered?.nextAttemptAt).toBeUndefined();
    expect(await outboxRepository.claimOutboxEvent(incomplete._id, now)).toBeNull();
  });

  it('completes persisted suppressed phases as processed, preserving metadata and never resending', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const suppressedMetadata = {
      phase: 'suppressed',
      suppressionReason: 'DUPLICATE_EARLIER_PENDING',
      idempotencyKey: 'notif:v1:suppressed',
      duplicateConflict: {
        classification: 'DUPLICATE_EARLIER_PENDING',
        eventId: new Types.ObjectId().toString(),
        priorStatus: 'pending'
      },
      recipientConflicts: [
        {
          recipientId: 'user_1',
          idempotencyKey: 'notif:v1:suppressed',
          classification: 'DUPLICATE_EARLIER_PENDING',
          eventId: new Types.ObjectId().toString(),
          priorStatus: 'pending'
        }
      ],
      recipientDeliveries: []
    };
    const event = await createEvent({
      status: 'processing',
      attempts: 2,
      maxAttempts: 5,
      updatedAt: old,
      payload: { delivery: suppressedMetadata }
    });

    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS,
      random: () => 0
    });

    expect(recovered).toHaveLength(1);
    const result = recovered[0]!;
    expect(result._id.toString()).toBe(event._id.toString());
    expect(result.status).toBe('processed');
    expect(result.processedAt?.toISOString()).toBe(now.toISOString());
    expect(result.attempts).toBe(2);
    expect(result.nextAttemptAt).toBeUndefined();
    expect(result.lastError).toBeUndefined();
    expect(result.payload).toMatchObject({ delivery: suppressedMetadata });

    // Idempotent repeated recovery, no retry/reclaim, and stale claim updates are rejected.
    expect(
      await outboxRepository.recoverExpiredClaims({ now, leaseDurationMs: LEASE_MS })
    ).toEqual([]);
    expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
    expect(
      await outboxRepository.completeOutboxEvent({ eventId: event._id, attempt: 2 }, now)
    ).toBeNull();
    expect(
      await outboxRepository.failOutboxEvent(
        { eventId: event._id, attempt: 2 },
        { failedAt: now, lastError: 'PERMANENT_ERROR: STALE_WORKER' }
      )
    ).toBeNull();
  });

  it('terminalizes persisted failed phases with permanent metadata below and at maxAttempts', async () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const old = new Date(now.getTime() - 2 * LEASE_MS);
    const belowMax = await createEvent({
      status: 'processing',
      attempts: 2,
      maxAttempts: 5,
      updatedAt: old,
      lastError: 'PERMANENT_ERROR: EMAIL_PROVIDER_REJECTED',
      payload: {
        delivery: {
          phase: 'failed',
          idempotencyKey: 'notif:v1:failed',
          suppressionReason: undefined
        }
      }
    });
    const atMax = await createEvent({
      status: 'processing',
      attempts: 5,
      maxAttempts: 5,
      updatedAt: old,
      payload: { delivery: { phase: 'failed', idempotencyKey: 'notif:v1:failed-max' } }
    });

    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS,
      random: () => 0
    });
    const byId = new Map(recovered.map((entry) => [entry._id.toString(), entry]));

    const below = byId.get(belowMax._id.toString());
    expect(below?.status).toBe('failed');
    expect(below?.attempts).toBe(2);
    expect(below?.lastError).toBe('PERMANENT_ERROR: EMAIL_PROVIDER_REJECTED');
    expect(below?.lastError).not.toContain('RETRY_EXHAUSTED');
    expect(below?.nextAttemptAt).toBeUndefined();
    expect(below?.payload).toMatchObject({
      delivery: { phase: 'failed', idempotencyKey: 'notif:v1:failed' }
    });

    const max = byId.get(atMax._id.toString());
    expect(max?.status).toBe('failed');
    expect(max?.attempts).toBe(5);
    expect(max?.lastError).toContain('PERMANENT_ERROR:');
    expect(max?.lastError).not.toContain('RETRY_EXHAUSTED');
    expect(max?.payload).toMatchObject({
      delivery: { phase: 'failed', idempotencyKey: 'notif:v1:failed-max' }
    });

    expect(
      await outboxRepository.recoverExpiredClaims({ now, leaseDurationMs: LEASE_MS })
    ).toEqual([]);
    for (const event of [belowMax, atMax]) {
      expect(await outboxRepository.claimOutboxEvent(event._id, now)).toBeNull();
      expect(
        await outboxRepository.failOutboxEvent(
          { eventId: event._id, attempt: event.attempts },
          { failedAt: now, lastError: 'PERMANENT_ERROR: STALE_WORKER' }
        )
      ).toBeNull();
    }
  });

  it('recovers crash-window claims where suppressed or failed phase was persisted before lease recovery', async () => {
    const claimTime = new Date('2026-12-23T11:00:00.000Z');
    const now = new Date('2026-12-23T12:00:00.000Z');
    const suppressed = await createEvent({ maxAttempts: 5 });
    const failed = await createEvent({ maxAttempts: 5 });

    const suppressedClaim = await outboxRepository.claimOutboxEvent(suppressed._id, claimTime);
    expect(suppressedClaim?.attempts).toBe(1);
    const persistedSuppressed = await outboxRepository.updateOutboxDeliveryMetadata(
      { eventId: suppressed._id, attempt: 1 },
      {
        phase: 'suppressed',
        suppressionReason: 'ORDER_OWNER_EMAIL_MISSING',
        idempotencyKey: 'notif:v1:crash-suppressed'
      },
      claimTime
    );
    expect(persistedSuppressed).not.toBeNull();

    const failedClaim = await outboxRepository.claimOutboxEvent(failed._id, claimTime);
    expect(failedClaim?.attempts).toBe(1);
    const persistedFailed = await outboxRepository.updateOutboxDeliveryMetadata(
      { eventId: failed._id, attempt: 1 },
      { phase: 'failed', idempotencyKey: 'notif:v1:crash-failed' },
      claimTime
    );
    expect(persistedFailed).not.toBeNull();
    // The handler's terminal failure update was not persisted before the crash.
    const recovered = await outboxRepository.recoverExpiredClaims({
      now,
      leaseDurationMs: LEASE_MS,
      random: () => 0
    });
    const byId = new Map(recovered.map((entry) => [entry._id.toString(), entry]));

    const suppressedResult = byId.get(suppressed._id.toString());
    expect(suppressedResult?.status).toBe('processed');
    expect(suppressedResult?.processedAt?.toISOString()).toBe(now.toISOString());
    expect(suppressedResult?.payload).toMatchObject({
      delivery: {
        phase: 'suppressed',
        suppressionReason: 'ORDER_OWNER_EMAIL_MISSING',
        idempotencyKey: 'notif:v1:crash-suppressed'
      }
    });

    const failedResult = byId.get(failed._id.toString());
    expect(failedResult?.status).toBe('failed');
    expect(failedResult?.lastError).toContain('PERMANENT_ERROR:');
    expect(failedResult?.lastError).not.toContain('RETRY_EXHAUSTED');
    expect(failedResult?.payload).toMatchObject({
      delivery: { phase: 'failed', idempotencyKey: 'notif:v1:crash-failed' }
    });

    // The crashed worker's stale attempt-1 updates cannot overwrite recovered state.
    expect(
      await outboxRepository.completeOutboxEvent({ eventId: suppressed._id, attempt: 1 }, now)
    ).toBeNull();
    expect(
      await outboxRepository.failOutboxEvent(
        { eventId: failed._id, attempt: 1 },
        { failedAt: now, lastError: 'PERMANENT_ERROR: STALE_WORKER' }
      )
    ).toBeNull();
    expect(await outboxRepository.claimOutboxEvent(failed._id, now)).toBeNull();
    expect(await outboxRepository.claimOutboxEvent(suppressed._id, now)).toBeNull();
  });
});
