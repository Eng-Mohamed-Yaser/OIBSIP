import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  OUTBOX_AGGREGATE_TYPES,
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
  OUTBOX_EVENT_STATUSES
} from '../types/outbox.types.js';
import type { OutboxEvent } from '../types/outbox.types.js';

const outboxEventSchema = new Schema(
  {
    eventType: { type: String, required: true, trim: true, minlength: 1, maxlength: 150 },
    aggregateType: { type: String, required: true, enum: OUTBOX_AGGREGATE_TYPES },
    aggregateId: { type: Schema.Types.ObjectId, required: true },
    payload: { type: Schema.Types.Mixed, required: true, default: {} },
    status: { type: String, required: true, enum: OUTBOX_EVENT_STATUSES, default: 'pending' },
    attempts: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 0,
        message: 'Outbox attempts must be a non-negative integer'
      }
    },
    maxAttempts: {
      type: Number,
      required: true,
      default: OUTBOX_DEFAULT_MAX_ATTEMPTS,
      validate: {
        validator: (value: number) => Number.isInteger(value) && value >= 1,
        message: 'Outbox maxAttempts must be a positive integer'
      }
    },
    nextAttemptAt: { type: Date },
    processedAt: { type: Date },
    lastError: { type: String, trim: true, maxlength: 1000 }
  },
  {
    timestamps: true,
    collection: 'outboxEvents',
    versionKey: false,
    strict: 'throw'
  }
);

outboxEventSchema.pre('validate', function validateOutboxRules() {
  if (this.attempts > this.maxAttempts) {
    throw new Error('Outbox attempts must never exceed maxAttempts');
  }
  if (this.status === 'processed' && !this.processedAt) {
    throw new Error('Processed outbox events require processedAt');
  }
});

outboxEventSchema.index({ status: 1, nextAttemptAt: 1, createdAt: 1 });

export type OutboxEventDocument = HydratedDocument<OutboxEvent>;
export const OutboxEventModel = model<OutboxEvent>('OutboxEvent', outboxEventSchema);
export { outboxEventSchema };
