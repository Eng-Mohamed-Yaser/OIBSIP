import type { ClientSession, Types } from 'mongoose';
import { OutboxEventModel, type OutboxEventDocument } from '../models/outbox-event.model.js';
import { computeOutboxRetryDelayMs } from '../services/outbox-retry-policy.js';
import {
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
  OUTBOX_PROCESSED_RETENTION_DAYS,
  OUTBOX_RESOLVED_FAILURE_RETENTION_DAYS,
  type OutboxAggregateType,
  type OutboxDeliveryMetadata,
  type OutboxEventStatus
} from '../types/outbox.types.js';

export interface OutboxEventCreateData {
  eventType: string;
  aggregateType: OutboxAggregateType;
  aggregateId: Types.ObjectId;
  payload: Record<string, unknown>;
  maxAttempts?: number | undefined;
  nextAttemptAt?: Date | undefined;
}

export interface OutboxClaimInput {
  eventId: Types.ObjectId;
  attempt: number;
}

export interface OutboxRecoveryInput {
  now: Date;
  leaseDurationMs: number;
  limit?: number | undefined;
  random?: (() => number) | undefined;
}

export interface OutboxRetryInput {
  now: Date;
  nextAttemptAt: Date;
  lastError: string;
  delivery?: OutboxDeliveryMetadata | undefined;
}

export interface OutboxFailureInput {
  failedAt: Date;
  lastError: string;
  delivery?: OutboxDeliveryMetadata | undefined;
}

export interface OutboxRetentionResult {
  deletedProcessed: number;
  deletedFailed: number;
}

export interface OutboxOperationalStats {
  statusCounts: Record<OutboxEventStatus, number>;
  total: number;
  ambiguousFailedCount: number;
  oldestPendingAgeMs: number | null;
}

function deliveryMetadataOf(payload: unknown): OutboxDeliveryMetadata | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const delivery = (payload as Record<string, unknown>).delivery;
  if (typeof delivery !== 'object' || delivery === null || Array.isArray(delivery)) return undefined;
  return delivery as OutboxDeliveryMetadata;
}

function hasCompleteAcceptanceEvidence(delivery: OutboxDeliveryMetadata): boolean {
  if (delivery.phase !== 'accepted' || delivery.ambiguous === true) return false;
  if (typeof delivery.providerMessageId !== 'string' || delivery.providerMessageId.length === 0) {
    return false;
  }
  const deliveries = delivery.recipientDeliveries;
  if (!Array.isArray(deliveries) || deliveries.length === 0) return false;
  return deliveries.every(
    (entry) =>
      typeof entry.recipientId === 'string' &&
      entry.recipientId.length > 0 &&
      typeof entry.idempotencyKey === 'string' &&
      entry.idempotencyKey.length > 0 &&
      typeof entry.providerMessageId === 'string' &&
      entry.providerMessageId.length > 0
  );
}

// Must be called with the same MongoDB session as the business change so the outbox record and
// the state transition commit or roll back together (database-schema.md section 15).
export async function createOutboxEvent(
  input: OutboxEventCreateData,
  session?: ClientSession
): Promise<OutboxEventDocument> {
  const document = {
    eventType: input.eventType,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: input.payload,
    status: 'pending' as const,
    attempts: 0,
    maxAttempts: input.maxAttempts ?? OUTBOX_DEFAULT_MAX_ATTEMPTS,
    ...(input.nextAttemptAt === undefined ? {} : { nextAttemptAt: input.nextAttemptAt })
  };
  const [created] = await OutboxEventModel.create(
    [document],
    session ? { session } : {}
  );
  if (!created) throw new Error('Outbox event creation returned no document');
  return created;
}

// Lease mechanics reuse the approved schema: `updatedAt` records when the current processing
// claim was taken or last renewed, and `attempts` is a monotonic fencing token. Adding separate
// lease fields is intentionally avoided because the approved Group 6 outbox contract has none.
// The lease duration is always supplied explicitly by the caller and configured operationally
// through validated environment settings; this repository chooses no implicit production value.
export function validateLeaseDurationMs(leaseDurationMs: number): void {
  if (!Number.isInteger(leaseDurationMs) || leaseDurationMs <= 0) {
    throw new RangeError('Outbox lease duration must be a positive integer number of milliseconds');
  }
}

function validateLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new RangeError('Outbox query limit must be a positive integer');
  }
}

function sessionOptions(session?: ClientSession): { session?: ClientSession } {
  return session ? { session } : {};
}

function dueFilter(now: Date): Record<string, unknown> {
  return {
    status: 'pending',
    $expr: { $lt: ['$attempts', '$maxAttempts'] },
    $or: [{ nextAttemptAt: { $exists: false } }, { nextAttemptAt: null }, { nextAttemptAt: { $lte: now } }]
  };
}

// Returns eligible pending events ordered by the approved outbox index
// { status: 1, nextAttemptAt: 1, createdAt: 1 }. Read-only: claiming is a separate atomic step.
export async function findDuePendingEvents(
  now: Date = new Date(),
  limit = 50,
  session?: ClientSession
): Promise<OutboxEventDocument[]> {
  validateLimit(limit);
  const query = OutboxEventModel.find(dueFilter(now))
    .sort({ nextAttemptAt: 1, createdAt: 1 })
    .limit(limit);
  if (session) query.session(session);
  return query.exec();
}

// Atomically claims one eligible pending event. Two concurrent callers can never both succeed:
// the conditional update requires status 'pending', a due nextAttemptAt, and attempts < maxAttempts.
// A successful claim increments attempts and marks processing; the returned attempt is the fence.
export async function claimOutboxEvent(
  eventId: Types.ObjectId,
  now: Date = new Date(),
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  return OutboxEventModel.findOneAndUpdate(
    { _id: eventId, ...dueFilter(now) },
    { $set: { status: 'processing', updatedAt: now }, $inc: { attempts: 1 } },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Renews the lease of an active claim. Fails when the claim is no longer processing or when the
// event has been reclaimed (attempts advanced), so a stale owner cannot extend a newer claim.
export async function renewOutboxClaim(
  claim: OutboxClaimInput,
  now: Date = new Date(),
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  return OutboxEventModel.findOneAndUpdate(
    { _id: claim.eventId, status: 'processing', attempts: claim.attempt },
    { $set: { updatedAt: now } },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Marks a claimed event processed only when the caller still owns the current claim. A stale
// worker whose claim expired and was recovered/reclaimed has an older attempt count and fails.
// Terminal states are never reopened because the filter requires status 'processing'.
export async function completeOutboxEvent(
  claim: OutboxClaimInput,
  processedAt: Date = new Date(),
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  return OutboxEventModel.findOneAndUpdate(
    { _id: claim.eventId, status: 'processing', attempts: claim.attempt },
    {
      $set: { status: 'processed', processedAt, updatedAt: processedAt },
      $unset: { lastError: 1, nextAttemptAt: 1 }
    },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Persists delivery metadata using the caller's fencing token. It cannot overwrite metadata
// after another worker has reclaimed the event.
export async function updateOutboxDeliveryMetadata(
  claim: OutboxClaimInput,
  delivery: OutboxDeliveryMetadata,
  now: Date = new Date(),
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  return OutboxEventModel.findOneAndUpdate(
    { _id: claim.eventId, status: 'processing', attempts: claim.attempt },
    { $set: { 'payload.delivery': delivery, updatedAt: now } },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Schedules a transient failure for a later attempt without incrementing attempts again.
// The increment already happened atomically when the event was claimed.
export async function scheduleOutboxRetry(
  claim: OutboxClaimInput,
  input: OutboxRetryInput,
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  const set: Record<string, unknown> = {
    status: 'pending',
    nextAttemptAt: input.nextAttemptAt,
    lastError: input.lastError,
    updatedAt: input.now
  };
  if (input.delivery !== undefined) set['payload.delivery'] = input.delivery;
  return OutboxEventModel.findOneAndUpdate(
    { _id: claim.eventId, status: 'processing', attempts: claim.attempt },
    { $set: set },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Moves a claimed event to the terminal failed state. Used for permanent recipient/auth/config
// errors, retry exhaustion, and ambiguous delivery outcomes that must not be retried automatically.
export async function failOutboxEvent(
  claim: OutboxClaimInput,
  input: OutboxFailureInput,
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  const set: Record<string, unknown> = {
    status: 'failed',
    lastError: input.lastError,
    updatedAt: input.failedAt
  };
  if (input.delivery !== undefined) set['payload.delivery'] = input.delivery;
  return OutboxEventModel.findOneAndUpdate(
    { _id: claim.eventId, status: 'processing', attempts: claim.attempt },
    { $set: set, $unset: { nextAttemptAt: 1 } },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Finds another outbox event that already owns the same logical notification idempotency key.
//
// Conflict coordination is durable in MongoDB and does not depend on query timing or on a
// particular event being claimed first:
// - Terminal events (processed or failed) always suppress a duplicate so accepted, permanent,
//   and ambiguous outcomes stay distinguishable and are never resent as a new notification.
// - For still-active duplicates, the deterministic canonical order is creation time and then
//   _id as a tie-breaker. The later duplicate suppresses itself even when the earlier event is
//   still pending, while the earlier event ignores later duplicates. Since duplicate outbox rows
//   exist before either worker can deliver, concurrent workers still elect exactly one sender
//   regardless of which event is claimed or queried first.
export async function findConflictingDeliveryEvent(
  eventId: Types.ObjectId,
  idempotencyKey: string
): Promise<OutboxEventDocument | null> {
  const current = await OutboxEventModel.findById(eventId).exec();
  if (!current) return null;

  // Match by the persisted idempotency key and, for the approved order events, by the same
  // logical event identity. The latter closes the race where a duplicate starts processing
  // before the canonical row has persisted its key; duplicate rows already exist before either
  // worker can deliver, so creation order elects exactly one sender regardless of query timing.
  const payload =
    typeof current.payload === 'object' &&
    current.payload !== null &&
    !Array.isArray(current.payload)
      ? (current.payload as Record<string, unknown>)
      : {};
  const identityQueries: Record<string, unknown>[] = [];
  if (current.eventType === 'payment.captured' && typeof payload.orderId === 'string') {
    identityQueries.push({
      eventType: 'payment.captured',
      aggregateType: current.aggregateType,
      aggregateId: current.aggregateId,
      'payload.orderId': payload.orderId
    });
  } else if (
    current.eventType === 'order.status_changed' &&
    typeof payload.orderId === 'string' &&
    typeof payload.fromStatus === 'string' &&
    typeof payload.toStatus === 'string'
  ) {
    identityQueries.push({
      eventType: 'order.status_changed',
      aggregateType: current.aggregateType,
      aggregateId: current.aggregateId,
      'payload.orderId': payload.orderId,
      'payload.fromStatus': payload.fromStatus,
      'payload.toStatus': payload.toStatus
    });
  }

  const others = await OutboxEventModel.find({
    _id: { $ne: eventId },
    ...(identityQueries.length > 0
      ? {
          $or: [
            { 'payload.delivery.idempotencyKey': idempotencyKey },
            ...identityQueries
          ]
        }
      : { 'payload.delivery.idempotencyKey': idempotencyKey })
  })
    .sort({ createdAt: 1, _id: 1 })
    .exec();

  const terminal = others.find((candidate) => {
    if (candidate.status !== 'processed' && candidate.status !== 'failed') return false;
    // A suppressed duplicate is processed for bookkeeping only; it must never suppress the
    // canonical earlier event or be mistaken for provider acceptance.
    return deliveryMetadataOf(candidate.payload)?.phase !== 'suppressed';
  });
  if (terminal) return terminal;

  const currentCreatedAt = current.createdAt instanceof Date
    ? current.createdAt.getTime()
    : new Date(current.createdAt).getTime();
  const earlierActive = others.find((candidate) => {
    if (candidate.status !== 'pending' && candidate.status !== 'processing') return false;
    const candidateCreatedAt = candidate.createdAt instanceof Date
      ? candidate.createdAt.getTime()
      : new Date(candidate.createdAt).getTime();
    if (candidateCreatedAt !== currentCreatedAt) return candidateCreatedAt < currentCreatedAt;
    return candidate._id.toString() < eventId.toString();
  });
  return earlierActive ?? null;
}

// Detects processing claims whose lease anchor is older than the explicit lease duration.
export async function findExpiredProcessingClaims(
  now: Date,
  leaseDurationMs: number,
  limit = 50,
  session?: ClientSession
): Promise<OutboxEventDocument[]> {
  validateLeaseDurationMs(leaseDurationMs);
  validateLimit(limit);
  const cutoff = new Date(now.getTime() - leaseDurationMs);
  const query = OutboxEventModel.find({ status: 'processing', updatedAt: { $lte: cutoff } })
    .sort({ updatedAt: 1, createdAt: 1 })
    .limit(limit);
  if (session) query.session(session);
  return query.exec();
}

// Atomically recovers expired processing claims. Each update is conditional on the observed
// attempt count and the still-expired updatedAt, so a concurrent renewal wins.
//
// Recovery ordering is deliberate:
// 1. Persisted suppressed phases complete as processed bookkeeping, preserving suppression
//    metadata and never resending.
// 2. Persisted failed phases stay terminally failed, preserving permanent-failure
//    classification/error metadata and never becoming an ordinary RETRY_EXHAUSTED retry.
// 3. Provider-delivery or prior ambiguous phases always become distinguishable manual-review
//    failures, including on the final attempt. They are never resent automatically.
// 4. Accepted-phase claims complete only when complete durable recipient acceptance evidence is
//    present; otherwise they become ambiguous manual-review failures (safe, no automatic resend).
// 5. Other expired claims at maxAttempts become RETRY_EXHAUSTED failures.
// 6. Other expired claims return to pending with the approved C6 delay for their next attempt
//    (1m/5m/15m/60m with up to 20% jitter), preserving attempts and lease fencing.
export async function recoverExpiredClaims(
  input: OutboxRecoveryInput,
  session?: ClientSession
): Promise<OutboxEventDocument[]> {
  validateLeaseDurationMs(input.leaseDurationMs);
  validateLimit(input.limit ?? 50);
  const cutoff = new Date(input.now.getTime() - input.leaseDurationMs);
  const expiredQuery = OutboxEventModel.find({
    status: 'processing',
    updatedAt: { $lte: cutoff }
  })
    .sort({ updatedAt: 1, createdAt: 1 })
    .limit(input.limit ?? 50);
  if (session) expiredQuery.session(session);
  const expired = await expiredQuery.exec();

  const recovered: OutboxEventDocument[] = [];
  for (const event of expired) {
    const delivery = deliveryMetadataOf(event.payload);
    const observations = {
      _id: event._id,
      status: 'processing' as const,
      attempts: event.attempts,
      updatedAt: { $lte: cutoff }
    };
    const updateOptions = {
      returnDocument: 'after' as const,
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    };

    const deliveringOrAmbiguous =
      delivery?.phase === 'delivering' ||
      delivery?.phase === 'ambiguous' ||
      delivery?.ambiguous === true;

    let updated: OutboxEventDocument | null;
    if (delivery?.phase === 'suppressed') {
      // The handler already persisted suppression evidence before the crash. Complete the
      // bookkeeping transition only; suppressed events are never resent or reopened.
      updated = await OutboxEventModel.findOneAndUpdate(
        observations,
        {
          $set: {
            status: 'processed',
            processedAt: input.now,
            updatedAt: input.now
          },
          $unset: { lastError: 1, nextAttemptAt: 1 }
        },
        updateOptions
      ).exec();
    } else if (delivery?.phase === 'failed') {
      // The handler already persisted a permanent failure classification. Keep it terminal and
      // preserve that classification instead of replacing it with ordinary retry exhaustion.
      const permanentError =
        typeof event.lastError === 'string' &&
        event.lastError.startsWith('PERMANENT_ERROR:')
          ? event.lastError
          : 'PERMANENT_ERROR: Persisted failed delivery phase recovered after lease expiry';
      updated = await OutboxEventModel.findOneAndUpdate(
        observations,
        {
          $set: {
            status: 'failed',
            lastError: permanentError,
            updatedAt: input.now
          },
          $unset: { nextAttemptAt: 1 }
        },
        updateOptions
      ).exec();
    } else if (deliveringOrAmbiguous) {
      const ambiguousDelivery: OutboxDeliveryMetadata = {
        ...(delivery ?? {}),
        phase: 'ambiguous',
        ambiguous: true
      };
      updated = await OutboxEventModel.findOneAndUpdate(
        observations,
        {
          $set: {
            status: 'failed',
            lastError: 'AMBIGUOUS_OUTCOME: Processing lease expired after provider delivery started',
            'payload.delivery': ambiguousDelivery,
            updatedAt: input.now
          },
          $unset: { nextAttemptAt: 1 }
        },
        updateOptions
      ).exec();
    } else if (delivery?.phase === 'accepted') {
      if (hasCompleteAcceptanceEvidence(delivery)) {
        updated = await OutboxEventModel.findOneAndUpdate(
          observations,
          {
            $set: {
              status: 'processed',
              processedAt: input.now,
              updatedAt: input.now
            },
            $unset: { lastError: 1, nextAttemptAt: 1 }
          },
          updateOptions
        ).exec();
      } else {
        const ambiguousDelivery: OutboxDeliveryMetadata = {
          ...(delivery ?? {}),
          phase: 'ambiguous',
          ambiguous: true
        };
        updated = await OutboxEventModel.findOneAndUpdate(
          observations,
          {
            $set: {
              status: 'failed',
              lastError:
                'AMBIGUOUS_OUTCOME: Accepted delivery metadata lacks complete recipient acceptance evidence',
              'payload.delivery': ambiguousDelivery,
              updatedAt: input.now
            },
            $unset: { nextAttemptAt: 1 }
          },
          updateOptions
        ).exec();
      }
    } else if (event.attempts >= event.maxAttempts) {
      updated = await OutboxEventModel.findOneAndUpdate(
        observations,
        {
          $set: {
            status: 'failed',
            lastError: 'RETRY_EXHAUSTED: Processing lease expired at final attempt',
            updatedAt: input.now
          },
          $unset: { nextAttemptAt: 1 }
        },
        updateOptions
      ).exec();
    } else {
      const delayMs = computeOutboxRetryDelayMs({
        nextAttemptNumber: event.attempts + 1,
        random: input.random
      });
      const nextAttemptAt = new Date(input.now.getTime() + delayMs);
      updated = await OutboxEventModel.findOneAndUpdate(
        observations,
        { $set: { status: 'pending', nextAttemptAt, updatedAt: input.now } },
        updateOptions
      ).exec();
    }
    if (updated) recovered.push(updated);
  }
  return recovered;
}

// Marks a failed event as manually resolved so it becomes eligible for retention deletion 90
// days after resolution. Unresolved failed events (including ambiguous ones) are never deleted.
export async function markFailedOutboxEventResolved(
  eventId: Types.ObjectId,
  resolvedAt: Date = new Date(),
  session?: ClientSession
): Promise<OutboxEventDocument | null> {
  const existing = await OutboxEventModel.findOne({ _id: eventId, status: 'failed' })
    .session(session ?? null)
    .exec();
  if (!existing) return null;
  const delivery: OutboxDeliveryMetadata = {
    ...(deliveryMetadataOf(existing.payload) ?? {}),
    resolved: true,
    resolvedAt: resolvedAt.toISOString()
  };
  return OutboxEventModel.findOneAndUpdate(
    { _id: eventId, status: 'failed' },
    { $set: { 'payload.delivery': delivery, updatedAt: resolvedAt } },
    {
      returnDocument: 'after',
      runValidators: true,
      timestamps: false,
      ...sessionOptions(session)
    }
  ).exec();
}

// Deletes only retention-eligible records: processed events older than 90 days, and failed
// events manually marked resolved more than 90 days ago. Pending, processing, and unresolved
// failed/ambiguous events are never deleted by retention.
export async function deleteExpiredOutboxEvents(
  now: Date = new Date(),
  options: {
    processedRetentionDays?: number;
    resolvedFailureRetentionDays?: number;
  } = {}
): Promise<OutboxRetentionResult> {
  const processedRetentionDays =
    options.processedRetentionDays ?? OUTBOX_PROCESSED_RETENTION_DAYS;
  const resolvedFailureRetentionDays =
    options.resolvedFailureRetentionDays ?? OUTBOX_RESOLVED_FAILURE_RETENTION_DAYS;
  if (!Number.isInteger(processedRetentionDays) || processedRetentionDays < 1) {
    throw new RangeError('Processed retention days must be a positive integer');
  }
  if (!Number.isInteger(resolvedFailureRetentionDays) || resolvedFailureRetentionDays < 1) {
    throw new RangeError('Resolved failure retention days must be a positive integer');
  }
  const processedCutoff = new Date(now.getTime() - processedRetentionDays * 86_400_000);
  const resolvedCutoff = new Date(
    now.getTime() - resolvedFailureRetentionDays * 86_400_000
  ).toISOString();

  const processedResult = await OutboxEventModel.deleteMany({
    status: 'processed',
    processedAt: { $lte: processedCutoff }
  }).exec();
  const failedResult = await OutboxEventModel.deleteMany({
    status: 'failed',
    'payload.delivery.resolved': true,
    'payload.delivery.resolvedAt': { $lte: resolvedCutoff }
  }).exec();

  return {
    deletedProcessed: processedResult.deletedCount ?? 0,
    deletedFailed: failedResult.deletedCount ?? 0
  };
}

// Operational snapshot for worker logging/monitoring. Contains counts and the age of the oldest
// pending event only; never includes payloads, recipients, or provider content.
export async function getOutboxOperationalStats(
  now: Date = new Date()
): Promise<OutboxOperationalStats> {
  const counts = await OutboxEventModel.aggregate<{ _id: OutboxEventStatus; count: number }>([
    { $group: { _id: '$status', count: { $sum: 1 } } }
  ]).exec();
  const statusCounts: Record<OutboxEventStatus, number> = {
    pending: 0,
    processing: 0,
    processed: 0,
    failed: 0
  };
  let total = 0;
  for (const entry of counts) {
    if (entry._id in statusCounts) {
      statusCounts[entry._id] = entry.count;
      total += entry.count;
    }
  }
  const [oldestPending, ambiguousFailedCount] = await Promise.all([
    OutboxEventModel.findOne({ status: 'pending' })
      .sort({ createdAt: 1 })
      .select({ createdAt: 1 })
      .lean()
      .exec(),
    OutboxEventModel.countDocuments({
      status: 'failed',
      'payload.delivery.ambiguous': true,
      'payload.delivery.resolved': { $ne: true }
    }).exec()
  ]);
  return {
    statusCounts,
    total,
    ambiguousFailedCount,
    oldestPendingAgeMs:
      oldestPending && oldestPending.createdAt instanceof Date
        ? Math.max(0, now.getTime() - oldestPending.createdAt.getTime())
        : null
  };
}
