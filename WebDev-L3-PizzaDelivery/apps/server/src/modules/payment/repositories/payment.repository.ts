import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { PaymentModel, type PaymentDocument } from '../models/payment.model.js';
import { WebhookEventModel, type WebhookEventDocument } from '../models/webhook-event.model.js';
import {
  PAYMENT_CURRENCY,
  type PaymentProvider,
  type PaymentStatus,
  type WebhookProcessingStatus
} from '../types/payment.types.js';

export interface CreatePaymentInput {
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  provider: PaymentProvider;
  amount: number;
  currency?: typeof PAYMENT_CURRENCY;
  status?: PaymentStatus;
  idempotencyKey: string;
  providerOrderId?: string;
  providerPaymentId?: string;
}

export interface PaymentStateUpdates {
  providerPaymentId?: string;
  signatureVerifiedAt?: Date;
  failureReason?: string;
  paidAt?: Date;
}

export async function createPayment(
  input: CreatePaymentInput,
  session?: ClientSession
): Promise<PaymentDocument> {
  try {
    const [created] = await PaymentModel.create(
      [
        {
          orderId: input.orderId,
          userId: input.userId,
          provider: input.provider,
          ...(input.providerOrderId === undefined ? {} : { providerOrderId: input.providerOrderId }),
          ...(input.providerPaymentId === undefined
            ? {}
            : { providerPaymentId: input.providerPaymentId }),
          amount: input.amount,
          currency: input.currency ?? PAYMENT_CURRENCY,
          status: input.status ?? 'created',
          idempotencyKey: input.idempotencyKey
        }
      ],
      session ? { session } : {}
    );
    if (!created) throw new Error('Payment creation returned no document');
    return created;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        409,
        'Payment attempt already exists for this idempotency key or provider identifier',
        'PAYMENT_IDEMPOTENCY_CONFLICT'
      );
    }
    throw error;
  }
}

export async function findPaymentById(
  paymentId: Types.ObjectId,
  session?: ClientSession
): Promise<PaymentDocument | null> {
  const query = PaymentModel.findById(paymentId);
  if (session) query.session(session);
  return query.exec();
}

export async function findPaymentByIdempotencyKey(
  idempotencyKey: string,
  session?: ClientSession
): Promise<PaymentDocument | null> {
  const query = PaymentModel.findOne({ idempotencyKey });
  if (session) query.session(session);
  return query.exec();
}

export async function findPaymentByProviderOrderId(
  provider: PaymentProvider,
  providerOrderId: string,
  session?: ClientSession
): Promise<PaymentDocument | null> {
  const query = PaymentModel.findOne({ provider, providerOrderId });
  if (session) query.session(session);
  return query.exec();
}

// Attaches a provider order identifier only from the initial `created` state. A terminal or
// already-advanced payment attempt is never reset to `pending`; callers receive null and must
// resolve the conflict from the current persisted state. A duplicate key from the unique partial
// `providerOrderId` index is mapped to a stable 409 conflict instead of leaking a driver error.
export async function attachProviderOrderId(
  paymentId: Types.ObjectId,
  providerOrderId: string,
  session?: ClientSession
): Promise<PaymentDocument | null> {
  if (providerOrderId.trim().length === 0) {
    throw new AppError(400, 'Provider order identifier is required', 'INVALID_PROVIDER_ORDER_ID');
  }
  try {
    const query = PaymentModel.findOneAndUpdate(
      {
        _id: paymentId,
        status: 'created',
        providerOrderId: { $exists: false }
      },
      { $set: { providerOrderId: providerOrderId.trim(), status: 'pending' } },
      { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
    );
    return await query.exec();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        409,
        'Provider order identifier is already attached to another payment',
        'PAYMENT_PROVIDER_ORDER_CONFLICT'
      );
    }
    throw error;
  }
}

export async function updatePaymentState(
  paymentId: Types.ObjectId,
  expectedStatuses: readonly PaymentStatus[],
  nextStatus: PaymentStatus,
  updates: PaymentStateUpdates = {},
  session?: ClientSession
): Promise<PaymentDocument | null> {
  const set: Record<string, unknown> = { status: nextStatus };
  if (updates.providerPaymentId !== undefined) set.providerPaymentId = updates.providerPaymentId;
  if (updates.signatureVerifiedAt !== undefined) {
    set.signatureVerifiedAt = updates.signatureVerifiedAt;
  }
  if (updates.failureReason !== undefined) set.failureReason = updates.failureReason;
  if (updates.paidAt !== undefined) set.paidAt = updates.paidAt;
  const query = PaymentModel.findOneAndUpdate(
    { _id: paymentId, status: { $in: expectedStatuses } },
    { $set: set },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
  return query.exec();
}

export interface CreateWebhookEventInput {
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  paymentId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  signatureVerified: boolean;
  processingStatus: WebhookProcessingStatus;
}

export async function createWebhookEventIfNew(
  input: CreateWebhookEventInput,
  session?: ClientSession
): Promise<{ created: boolean; event: WebhookEventDocument }> {
  try {
    const [created] = await WebhookEventModel.create(
      [
        {
          provider: input.provider,
          providerEventId: input.providerEventId,
          eventType: input.eventType,
          payload: input.payload,
          ...(input.paymentId === undefined ? {} : { paymentId: input.paymentId }),
          ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
          signatureVerified: input.signatureVerified,
          processingStatus: input.processingStatus
        }
      ],
      session ? { session } : {}
    );
    if (!created) throw new Error('Webhook event creation returned no document');
    return { created: true, event: created };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const existing = await findWebhookEventByProviderEventId(
      input.provider,
      input.providerEventId,
      session
    );
    if (!existing) throw error;
    return { created: false, event: existing };
  }
}

async function findWebhookEventByProviderEventId(
  provider: PaymentProvider,
  providerEventId: string,
  session?: ClientSession
): Promise<WebhookEventDocument | null> {
  const query = WebhookEventModel.findOne({ provider, providerEventId });
  if (session) query.session(session);
  return query.exec();
}

export interface WebhookEventUpdates {
  processingStatus?: WebhookProcessingStatus;
  processedAt?: Date;
  failureReason?: string;
  paymentId?: Types.ObjectId;
  orderId?: Types.ObjectId;
}

export async function updateWebhookEvent(
  webhookEventId: Types.ObjectId,
  updates: WebhookEventUpdates,
  session?: ClientSession
): Promise<WebhookEventDocument | null> {
  const set: Record<string, unknown> = {};
  if (updates.processingStatus !== undefined) set.processingStatus = updates.processingStatus;
  if (updates.processedAt !== undefined) set.processedAt = updates.processedAt;
  if (updates.failureReason !== undefined) set.failureReason = updates.failureReason;
  if (updates.paymentId !== undefined) set.paymentId = updates.paymentId;
  if (updates.orderId !== undefined) set.orderId = updates.orderId;
  const query = WebhookEventModel.findByIdAndUpdate(
    webhookEventId,
    { $set: set },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
  return query.exec();
}
