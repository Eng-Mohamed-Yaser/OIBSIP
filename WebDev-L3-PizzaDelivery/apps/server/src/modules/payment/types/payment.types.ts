import type { Types } from 'mongoose';

// Group 4 collection contracts follow docs/database/database-schema.md sections 10 and 13 as a
// provisional implementation choice; the document-authority conflict for Groups 4-6 is
// unresolved and pending project-owner confirmation (see
// docs/implementation/order-checkout-decision-register.md). These fields reflect schema
// conventions: payments use signatureVerifiedAt (Date) rather than a boolean, and webhook
// processingStatus excludes `ignored`.
export const PAYMENT_PROVIDERS = ['razorpay'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_STATUSES = [
  'created',
  'pending',
  'authorized',
  'captured',
  'failed',
  'cancelled',
  'refunded'
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_CURRENCY = 'EGP';
export const PAYMENT_MINOR_UNITS = 'EGP minor units';

export const WEBHOOK_PROCESSING_STATUSES = [
  'received',
  'processing',
  'processed',
  'failed'
] as const;
export type WebhookProcessingStatus = (typeof WEBHOOK_PROCESSING_STATUSES)[number];

export interface Payment {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  provider: PaymentProvider;
  providerOrderId?: string;
  providerPaymentId?: string;
  amount: number;
  currency: typeof PAYMENT_CURRENCY;
  status: PaymentStatus;
  idempotencyKey: string;
  signatureVerifiedAt?: Date;
  failureReason?: string;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface WebhookEvent {
  _id: Types.ObjectId;
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  paymentId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  signatureVerified: boolean;
  processingStatus: WebhookProcessingStatus;
  processedAt?: Date;
  failureReason?: string;
  createdAt: Date;
  updatedAt: Date;
}
