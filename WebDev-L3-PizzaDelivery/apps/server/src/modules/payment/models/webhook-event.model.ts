import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  PAYMENT_PROVIDERS,
  WEBHOOK_PROCESSING_STATUSES
} from '../types/payment.types.js';
import type { WebhookEvent } from '../types/payment.types.js';

const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true, enum: PAYMENT_PROVIDERS },
    providerEventId: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    eventType: { type: String, required: true, trim: true, minlength: 1, maxlength: 150 },
    payload: { type: Schema.Types.Mixed, required: true },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    signatureVerified: { type: Boolean, required: true, default: false },
    processingStatus: {
      type: String,
      required: true,
      enum: WEBHOOK_PROCESSING_STATUSES,
      default: 'received'
    },
    processedAt: { type: Date },
    failureReason: { type: String, trim: true, maxlength: 1000 }
  },
  {
    timestamps: true,
    collection: 'webhookEvents',
    versionKey: false,
    strict: 'throw'
  }
);

webhookEventSchema.pre('validate', function validateWebhookEventRules() {
  if (this.processingStatus === 'processed' && !this.processedAt) {
    throw new Error('Processed webhook events require processedAt');
  }
  if (!this.signatureVerified && this.processingStatus !== 'received' && this.processingStatus !== 'failed') {
    throw new Error('Unverified webhook events cannot be processed');
  }
});

webhookEventSchema.index({ provider: 1, providerEventId: 1 }, { unique: true });

export type WebhookEventDocument = HydratedDocument<WebhookEvent>;
export const WebhookEventModel = model<WebhookEvent>('WebhookEvent', webhookEventSchema);
export { webhookEventSchema };
