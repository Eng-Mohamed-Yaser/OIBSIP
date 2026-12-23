import type { ClientSession, Types } from 'mongoose';
import { OutboxEventModel, type OutboxEventDocument } from '../models/outbox-event.model.js';
import {
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
  type OutboxAggregateType
} from '../types/outbox.types.js';

export interface OutboxEventCreateData {
  eventType: string;
  aggregateType: OutboxAggregateType;
  aggregateId: Types.ObjectId;
  payload: Record<string, unknown>;
  maxAttempts?: number | undefined;
  nextAttemptAt?: Date | undefined;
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
