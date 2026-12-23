import type { Types } from 'mongoose';

// Approved Group 6 collection contract (docs/database/database-schema.md section 15).
export const OUTBOX_EVENT_STATUSES = ['pending', 'processing', 'processed', 'failed'] as const;
export type OutboxEventStatus = (typeof OUTBOX_EVENT_STATUSES)[number];

export const OUTBOX_AGGREGATE_TYPES = ['order', 'payment', 'inventory'] as const;
export type OutboxAggregateType = (typeof OUTBOX_AGGREGATE_TYPES)[number];

export const OUTBOX_DEFAULT_MAX_ATTEMPTS = 5;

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
