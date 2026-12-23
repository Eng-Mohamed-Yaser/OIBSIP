import type { Types } from 'mongoose';

// Approved Group 6 collection contract (docs/database/database-schema.md section 15).
export const OUTBOX_EVENT_STATUSES = ['pending', 'processing', 'processed', 'failed'] as const;
export type OutboxEventStatus = (typeof OUTBOX_EVENT_STATUSES)[number];

export const OUTBOX_AGGREGATE_TYPES = ['order', 'payment', 'inventory'] as const;
export type OutboxAggregateType = (typeof OUTBOX_AGGREGATE_TYPES)[number];

export const OUTBOX_DEFAULT_MAX_ATTEMPTS = 5;

export const OUTBOX_PROCESSED_RETENTION_DAYS = 90;
export const OUTBOX_RESOLVED_FAILURE_RETENTION_DAYS = 90;
export const OUTBOX_LOG_RETENTION_DAYS = 30;

// Delivery metadata is stored under the approved `payload` field (`payload.delivery`) because
// the approved Group 6 outbox schema has no dedicated delivery/provider/idempotency columns.
// It contains identifiers and safe status information only; full recipient email addresses,
// rendered bodies, secrets, and provider response payloads are intentionally never persisted.
export type OutboxDuplicateConflictClassification =
  | 'DUPLICATE_PRIOR_ACCEPTED'
  | 'DUPLICATE_PRIOR_PERMANENT_FAILURE'
  | 'DUPLICATE_PRIOR_AMBIGUOUS'
  | 'DUPLICATE_IN_PROGRESS'
  | 'DUPLICATE_EARLIER_PENDING';

export interface OutboxDuplicateConflictMetadata {
  classification: OutboxDuplicateConflictClassification;
  eventId: string;
  priorStatus: OutboxEventStatus;
  priorPhase?: OutboxDeliveryMetadata['phase'];
  // Kept only as historical evidence; never exposed as this event's own provider acceptance.
  historicalProviderMessageId?: string;
}

export interface OutboxDuplicateRecipientConflict extends OutboxDuplicateConflictMetadata {
  recipientId: string;
  idempotencyKey: string;
}

export interface OutboxDeliveryMetadata {
  idempotencyKey?: string;
  templateId?: string;
  templateVersion?: number;
  recipientKind?: 'order_owner' | 'admin' | 'none';
  suppressionReason?: string;
  provider?: 'resend';
  providerMessageId?: string;
  recipientDeliveries?: Array<{
    recipientId: string;
    idempotencyKey: string;
    providerMessageId?: string;
  }>;
  duplicateConflict?: OutboxDuplicateConflictMetadata;
  recipientConflicts?: OutboxDuplicateRecipientConflict[];
  phase?: 'preparing' | 'delivering' | 'accepted' | 'suppressed' | 'ambiguous' | 'failed';
  ambiguous?: boolean;
  resolved?: boolean;
  resolvedAt?: string;
  resolutionNote?: string;
  lastAttemptAt?: string;
}

export type OutboxFailureDisposition = 'permanent' | 'ambiguous';

export interface OutboxEvent {
  _id: Types.ObjectId;
  eventType: string;
  aggregateType: OutboxAggregateType;
  aggregateId: Types.ObjectId;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt?: Date;
  processedAt?: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

// Internal processing interfaces. The successful claim attempt count is a monotonic fencing token:
// a worker may only renew or complete an event while its claim attempt matches the stored value.
// The approved C1-C12 notification handlers and BullMQ outbox processor use these interfaces.
export interface OutboxClaimToken {
  eventId: Types.ObjectId;
  attempt: number;
}

export interface OutboxEventProcessingContext {
  event: OutboxEvent;
  claim: OutboxClaimToken;
}

export type OutboxEventHandler = (context: OutboxEventProcessingContext) => Promise<void>;
