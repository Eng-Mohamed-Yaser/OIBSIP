import mongoose, { Types } from 'mongoose';
import { z } from 'zod';
import { AppError } from '../../../shared/errors/app-error.js';
import * as paymentRepository from '../repositories/payment.repository.js';
import * as orderRepository from '../../order/repositories/order.repository.js';
import * as reservationRepository from '../../inventory/repositories/inventory-reservation.repository.js';
import * as outboxRepository from '../../outbox/repositories/outbox.repository.js';
import {
  createInventoryReservationService,
  type InventoryReservationService
} from '../../inventory/services/inventory-reservation.service.js';
import {
  canTransitionOrderPaymentStatus,
  mapPaymentStatusToOrderPaymentStatus
} from '../../order/services/order-status.js';
import {
  verifyRazorpayWebhookSignature,
  type RazorpayClient
} from './razorpay.adapter.js';
import type { PaymentDocument } from '../models/payment.model.js';
import type { ReservationStatus } from '../../inventory/types/reservation.types.js';

export interface PaymentServiceDependencies {
  paymentRepository: Pick<
    typeof paymentRepository,
    | 'findPaymentById'
    | 'findPaymentByIdempotencyKey'
    | 'findPaymentByProviderOrderId'
    | 'attachProviderOrderId'
    | 'updatePaymentState'
    | 'createWebhookEventIfNew'
    | 'updateWebhookEvent'
  >;
  orderRepository: Pick<
    typeof orderRepository,
    'findOrderById' | 'updateOrderPaymentStatusAtomically'
  >;
  reservationRepository: Pick<typeof reservationRepository, 'findReservationByOrderId'>;
  reservationService: Pick<InventoryReservationService, 'commit' | 'release'>;
  outboxRepository: Pick<typeof outboxRepository, 'createOutboxEvent'>;
  razorpayClient: RazorpayClient;
  // Empty/blank webhook secrets are rejected at runtime. Callers must supply a validated
  // non-empty secret; there is no default or fallback secret. Construction is intentionally not
  // rejected for a blank secret so the service can be used for non-webhook workflows;
  // processWebhook fails closed with 503 PAYMENT_PROVIDER_NOT_CONFIGURED, and the Razorpay config
  // boundary rejects blank key/secret values up front.
  webhookSecret: string;
  // Reservation-expiry enforcement at payment confirmation is an explicit, isolated policy
  // because the owner has not yet chosen between allowing a late capture while the reservation is
  // still active and rejecting/refunding a capture after expiry. `'isolated'` (default when
  // omitted) preserves current behavior without silently enforcing expiry; `'reject_expired'`
  // enables the explicit expiry check prepared below. No scheduler/worker runs either mode.
  reservationExpiryPolicy?: ReservationExpiryPolicy | undefined;
  now?: () => Date;
}

export type ReservationExpiryPolicy = 'isolated' | 'reject_expired';

const defaultDependencies: PaymentServiceDependencies = {
  paymentRepository,
  orderRepository,
  reservationRepository,
  reservationService: createInventoryReservationService(),
  outboxRepository,
  razorpayClient: {
    createOrder: async () => {
      throw new AppError(503, 'Payment provider is not configured', 'PAYMENT_PROVIDER_NOT_CONFIGURED');
    },
    fetchPayment: async () => {
      throw new AppError(503, 'Payment provider is not configured', 'PAYMENT_PROVIDER_NOT_CONFIGURED');
    }
  },
  webhookSecret: ''
};

const webhookEnvelopeSchema = z.object({
  id: z.string().min(1).optional(),
  event_id: z.string().min(1).optional(),
  event: z.string().min(1),
  created_at: z.number().optional(),
  payload: z.object({
    payment: z
      .object({
        entity: z
          .object({
            id: z.string().min(1).optional(),
            order_id: z.string().min(1).optional(),
            amount: z.number().int().optional(),
            currency: z.string().min(1).optional(),
            status: z.string().min(1).optional()
          })
          .optional()
      })
      .optional()
  })
});

export interface ProviderOrderResult {
  paymentId: string;
  orderId: string;
  providerOrderId: string;
  created: boolean;
}

export interface PaymentWorkflowResult {
  paymentId: string;
  orderId: string;
  replayed: boolean;
  action: 'captured' | 'marked_authorized' | 'failed' | 'expired' | 'cancelled' | 'ignored';
}

export interface WebhookProcessingResult {
  webhookEventId: string;
  status: 'processed' | 'duplicate' | 'ignored';
  eventType: string;
  action?: PaymentWorkflowResult['action'] | 'status_updated';
  paymentId?: string;
  orderId?: string;
}

function parsePaymentId(raw: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(raw)) {
    throw new AppError(400, 'Invalid payment identifier', 'INVALID_PAYMENT_ID');
  }
  return new Types.ObjectId(raw);
}

function truncateReason(value: string): string {
  return value.length > 1000 ? value.slice(0, 1000) : value;
}

export class PaymentService {
  constructor(private readonly dependencies: PaymentServiceDependencies = defaultDependencies) {}

  private currentDate(): Date {
    return this.dependencies.now ? this.dependencies.now() : new Date();
  }

  // Called after the checkout transaction commits to create the provider order and attach its
  // identifier to the persisted payment attempt. The provider response is validated against the
  // server-calculated amount and currency before persistence.
  async initiateProviderOrder(rawPaymentId: string): Promise<ProviderOrderResult> {
    const paymentId = parsePaymentId(rawPaymentId);
    const payment = await this.dependencies.paymentRepository.findPaymentById(paymentId);
    if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
    if (payment.providerOrderId) {
      return {
        paymentId: payment._id.toString(),
        orderId: payment.orderId.toString(),
        providerOrderId: payment.providerOrderId,
        created: false
      };
    }
    // Provider-order attachment is only valid from the initial `created` state. Terminal or
    // already-advanced states must never be reset to `pending` by a late initiation request.
    if (payment.status !== 'created') {
      throw new AppError(
        409,
        'Payment attempt is no longer awaiting provider order creation',
        'PAYMENT_STATE_CONFLICT'
      );
    }
    const order = await this.dependencies.orderRepository.findOrderById(payment.orderId);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    if (payment.amount !== order.pricing.total || payment.currency !== order.pricing.currency) {
      throw new AppError(
        409,
        'Payment amount does not match the order total',
        'PAYMENT_AMOUNT_MISMATCH'
      );
    }
    // Known limitation (documented in the decision register): a concurrent initiation request can
    // also reach this point, creating more than one provider order while only one can be attached
    // to the payment. If attachment then loses the race, the unattached provider order is orphaned
    // at the provider. Automatic cancellation/reconciliation is deferred until the provider API
    // contract and owner policy are approved; no local deduction or reservation change occurs here.
    const providerOrder = await this.dependencies.razorpayClient.createOrder({
      amount: payment.amount,
      currency: payment.currency,
      receipt: order.orderNumber,
      notes: { orderId: order._id.toString(), paymentId: payment._id.toString() }
    });
    if (providerOrder.amount !== payment.amount || providerOrder.currency !== payment.currency) {
      throw new AppError(
        502,
        'Payment provider returned a mismatched order amount or currency',
        'PAYMENT_PROVIDER_MISMATCH'
      );
    }
    const attached = await this.dependencies.paymentRepository.attachProviderOrderId(
      payment._id,
      providerOrder.id
    );
    const resolved =
      attached ?? (await this.dependencies.paymentRepository.findPaymentById(payment._id));
    if (!resolved || !resolved.providerOrderId) {
      throw new AppError(409, 'Payment state changed concurrently', 'PAYMENT_STATE_CONFLICT');
    }
    return {
      paymentId: resolved._id.toString(),
      orderId: resolved.orderId.toString(),
      providerOrderId: resolved.providerOrderId,
      created: attached !== null
    };
  }

  async processWebhook(input: {
    rawBody: string | Buffer;
    signature: string | undefined;
    providerEventId?: string;
  }): Promise<WebhookProcessingResult> {
    const webhookSecret = this.dependencies.webhookSecret;
    if (typeof webhookSecret !== 'string' || webhookSecret.trim().length === 0) {
      // Fail closed: unconfigured verification must never verify against an empty HMAC key.
      throw new AppError(
        503,
        'Payment webhook verification is not configured',
        'PAYMENT_PROVIDER_NOT_CONFIGURED'
      );
    }
    if (!verifyRazorpayWebhookSignature(input.rawBody, input.signature, webhookSecret)) {
      throw new AppError(401, 'Invalid payment webhook signature', 'PAYMENT_WEBHOOK_SIGNATURE_INVALID');
    }
    const rawText = typeof input.rawBody === 'string' ? input.rawBody : input.rawBody.toString('utf8');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText) as unknown;
    } catch {
      throw new AppError(400, 'Invalid payment webhook payload', 'PAYMENT_WEBHOOK_INVALID');
    }
    const envelope = webhookEnvelopeSchema.safeParse(parsedJson);
    if (!envelope.success) {
      throw new AppError(400, 'Invalid payment webhook payload', 'PAYMENT_WEBHOOK_INVALID');
    }
    const data = envelope.data;
    // The external `X-Razorpay-Event-Id` header (passed as `providerEventId` by the future HTTP
    // layer) is outside the signed raw body, so it is not covered by body HMAC verification. It is
    // used only as the idempotency/dedupe key and as a routing reference; business outcomes are
    // always derived from the verified body payload plus the server-side provider lookup. The body
    // `id`/`event_id` fields remain the fallback when the header is absent.
    const headerEventId = input.providerEventId?.trim();
    const providerEventId =
      headerEventId && headerEventId.length > 0
        ? headerEventId
        : data.id ?? data.event_id;
    if (!providerEventId) {
      throw new AppError(
        400,
        'Payment webhook event identifier is required',
        'PAYMENT_WEBHOOK_INVALID'
      );
    }
    const entity = data.payload.payment?.entity;
    const sanitizedPayload: Record<string, unknown> = {
      event: data.event,
      ...(data.created_at === undefined ? {} : { created_at: data.created_at }),
      ...(entity === undefined
        ? {}
        : {
            payment: {
              id: entity.id ?? null,
              order_id: entity.order_id ?? null,
              amount: entity.amount ?? null,
              currency: entity.currency ?? null,
              status: entity.status ?? null
            }
          })
    };

    const inserted = await this.dependencies.paymentRepository.createWebhookEventIfNew({
      provider: 'razorpay',
      providerEventId,
      eventType: data.event,
      payload: sanitizedPayload,
      signatureVerified: true,
      processingStatus: 'processing'
    });
    if (
      !inserted.created &&
      (inserted.event.processingStatus === 'processed' ||
        inserted.event.processingStatus === 'processing')
    ) {
      return {
        webhookEventId: inserted.event._id.toString(),
        status: 'duplicate',
        eventType: inserted.event.eventType,
        ...(inserted.event.paymentId === undefined
          ? {}
          : { paymentId: inserted.event.paymentId.toString() }),
        ...(inserted.event.orderId === undefined
          ? {}
          : { orderId: inserted.event.orderId.toString() })
      };
    }
    const webhookEvent = inserted.event;
    if (!inserted.created) {
      await this.dependencies.paymentRepository.updateWebhookEvent(webhookEvent._id, {
        processingStatus: 'processing'
      });
    }

    try {
      const result = await this.processVerifiedWebhookEvent({
        webhookEventId: webhookEvent._id,
        eventType: data.event,
        entity
      });
      await this.dependencies.paymentRepository.updateWebhookEvent(webhookEvent._id, {
        processingStatus: 'processed',
        processedAt: this.currentDate(),
        ...(result.paymentId === undefined
          ? {}
          : { paymentId: new Types.ObjectId(result.paymentId) }),
        ...(result.orderId === undefined
          ? {}
          : { orderId: new Types.ObjectId(result.orderId) })
      });
      return result.status === 'ignored'
        ? {
            webhookEventId: webhookEvent._id.toString(),
            status: 'processed',
            eventType: data.event,
            action: 'status_updated'
          }
        : result;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Webhook processing failed';
      await this.dependencies.paymentRepository.updateWebhookEvent(webhookEvent._id, {
        processingStatus: 'failed',
        failureReason: truncateReason(reason)
      });
      throw error;
    }
  }

  private async processVerifiedWebhookEvent(input: {
    webhookEventId: Types.ObjectId;
    eventType: string;
    entity:
      | {
          id?: string | undefined;
          order_id?: string | undefined;
          amount?: number | undefined;
          currency?: string | undefined;
          status?: string | undefined;
        }
      | undefined;
  }): Promise<WebhookProcessingResult & { action: PaymentWorkflowResult['action'] | 'status_updated' }> {
    const base = {
      webhookEventId: input.webhookEventId.toString(),
      status: 'processed' as const,
      eventType: input.eventType
    };
    if (!input.entity?.id) {
      return { ...base, status: 'ignored', action: 'status_updated' };
    }
    const providerPaymentId = input.entity.id;
    const fetched = await this.dependencies.razorpayClient.fetchPayment(providerPaymentId);
    if (fetched.id !== providerPaymentId) {
      throw new AppError(409, 'Payment provider payment mismatch', 'PAYMENT_VERIFICATION_MISMATCH');
    }
    if (
      input.entity.amount !== undefined &&
      input.entity.amount !== fetched.amount
    ) {
      throw new AppError(409, 'Payment provider amount mismatch', 'PAYMENT_VERIFICATION_MISMATCH');
    }
    if (
      input.entity.currency !== undefined &&
      input.entity.currency !== fetched.currency
    ) {
      throw new AppError(409, 'Payment provider currency mismatch', 'PAYMENT_VERIFICATION_MISMATCH');
    }
    const payment = await this.dependencies.paymentRepository.findPaymentByProviderOrderId(
      'razorpay',
      fetched.order_id
    );
    if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
    if (
      payment.providerOrderId !== fetched.order_id ||
      payment.amount !== fetched.amount ||
      payment.currency !== fetched.currency ||
      fetched.currency !== payment.currency
    ) {
      throw new AppError(
        409,
        'Payment provider data does not match the internal payment',
        'PAYMENT_VERIFICATION_MISMATCH'
      );
    }
    const paymentId = payment._id.toString();
    const orderId = payment.orderId.toString();

    if (fetched.status === 'captured') {
      const result = await this.confirmPaymentSuccess({
        paymentId: payment._id,
        providerPaymentId: fetched.id,
        verifiedAt: this.currentDate()
      });
      return {
        ...base,
        action: result.action,
        paymentId,
        orderId: result.orderId
      };
    }
    if (fetched.status === 'failed') {
      const result = await this.failPayment({
        paymentId: payment._id,
        providerPaymentId: fetched.id,
        reason: 'Payment failed at provider',
        targetStatus: 'released'
      });
      return {
        ...base,
        ...(result.action === 'ignored' ? { status: 'ignored' as const } : {}),
        action: result.action,
        paymentId,
        orderId: result.orderId
      };
    }
    if (fetched.status === 'authorized') {
      const authorized = await this.markPaymentAuthorized({
        paymentId: payment._id,
        providerPaymentId: fetched.id,
        verifiedAt: this.currentDate()
      });
      return {
        ...base,
        action: authorized.action,
        paymentId: authorized.paymentId,
        orderId: authorized.orderId
      };
    }
    // Refunded or unknown provider states are not allowed to change order/payment outcome
    // automatically in this phase (refund policy is pending owner approval).
    return { ...base, status: 'ignored', action: 'status_updated', paymentId, orderId };
  }

  // Keeps the separate order payment status consistent with an authorized payment attempt while
  // respecting the documented order payment state machine (pending/failed -> processing). The
  // payment and order updates share one transaction and never downgrade terminal states.
  private async markPaymentAuthorized(input: {
    paymentId: Types.ObjectId;
    providerPaymentId: string;
    verifiedAt: Date;
  }): Promise<{
    action: 'marked_authorized' | 'status_updated';
    paymentId: string;
    orderId: string;
  }> {
    const session = await mongoose.startSession();
    let outcome:
      | { action: 'marked_authorized' | 'status_updated'; paymentId: string; orderId: string }
      | undefined;
    try {
      await session.withTransaction(async () => {
        const payment = await this.dependencies.paymentRepository.findPaymentById(
          input.paymentId,
          session
        );
        if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
        const paymentId = payment._id.toString();
        const orderId = payment.orderId.toString();
        if (
          payment.status === 'captured' ||
          payment.status === 'failed' ||
          payment.status === 'cancelled' ||
          payment.status === 'refunded'
        ) {
          outcome = { action: 'status_updated', paymentId, orderId };
          return;
        }
        const updated = await this.dependencies.paymentRepository.updatePaymentState(
          payment._id,
          ['created', 'pending', 'authorized'],
          'authorized',
          { providerPaymentId: input.providerPaymentId, signatureVerifiedAt: input.verifiedAt },
          session
        );
        if (!updated) {
          outcome = { action: 'status_updated', paymentId, orderId };
          return;
        }
        const order = await this.dependencies.orderRepository.findOrderById(
          payment.orderId,
          session
        );
        if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
        if (order.paymentStatus !== 'processing') {
          if (!canTransitionOrderPaymentStatus(order.paymentStatus, 'processing')) {
            throw new AppError(
              409,
              'Order payment status cannot transition to processing',
              'ORDER_PAYMENT_STATE_CONFLICT'
            );
          }
          const mapped = mapPaymentStatusToOrderPaymentStatus('authorized');
          const updatedOrder =
            await this.dependencies.orderRepository.updateOrderPaymentStatusAtomically(
              order._id,
              order.paymentStatus,
              mapped.orderPaymentStatus,
              {},
              session
            );
          if (!updatedOrder) {
            throw new AppError(
              409,
              'Order payment status changed concurrently',
              'ORDER_PAYMENT_STATE_CONFLICT'
            );
          }
        }
        outcome = { action: 'marked_authorized', paymentId, orderId };
      });
    } finally {
      await session.endSession();
    }
    if (!outcome) throw new Error('Payment authorization workflow did not produce a result');
    return outcome;
  }

  // §8.2 Successful payment: verify reservation active, deduct stock/release reserved/ledger,
  // mark payment captured and order paid, and write outbox in a single transaction. Replays are
  // idempotent and return replayed=true without repeating stock or ledger operations.
  async confirmPaymentSuccess(input: {
    paymentId: Types.ObjectId;
    providerPaymentId: string;
    verifiedAt: Date;
  }): Promise<PaymentWorkflowResult> {
    const session = await mongoose.startSession();
    let result: PaymentWorkflowResult | undefined;
    try {
      await session.withTransaction(async () => {
        const payment = await this.dependencies.paymentRepository.findPaymentById(
          input.paymentId,
          session
        );
        if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
        if (payment.status === 'captured') {
          result = {
            paymentId: payment._id.toString(),
            orderId: payment.orderId.toString(),
            replayed: true,
            action: 'captured'
          };
          return;
        }
        if (payment.status === 'refunded') {
          throw new AppError(409, 'Refunded payment cannot be captured', 'PAYMENT_STATE_CONFLICT');
        }
        const order = await this.dependencies.orderRepository.findOrderById(payment.orderId, session);
        if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
        if (payment.amount !== order.pricing.total || payment.currency !== order.pricing.currency) {
          throw new AppError(
            409,
            'Payment amount does not match the order total',
            'PAYMENT_AMOUNT_MISMATCH'
          );
        }
        if (order.paymentStatus === 'refunded') {
          throw new AppError(409, 'Refunded order cannot be marked paid', 'PAYMENT_STATE_CONFLICT');
        }
        if (
          order.paymentStatus === 'paid' ||
          !canTransitionOrderPaymentStatus(order.paymentStatus, 'paid')
        ) {
          throw new AppError(
            409,
            'Order payment status cannot transition to paid',
            'ORDER_PAYMENT_STATE_CONFLICT'
          );
        }
        const reservation = await this.dependencies.reservationRepository.findReservationByOrderId(
          payment.orderId,
          session
        );
        if (!reservation) {
          throw new AppError(409, 'Inventory reservation not found', 'RESERVATION_NOT_FOUND');
        }
        if (reservation.status !== 'active') {
          throw new AppError(
            409,
            'Inventory reservation is no longer active',
            'RESERVATION_NOT_ACTIVE'
          );
        }
        // Prepared explicit expiry check, isolated behind an owner-decision policy. The default
        // `'isolated'` mode preserves current behavior; `'reject_expired'` is only for the owner's
        // late-captured-payment decision and is not wired to configuration/workers here.
        if (
          this.dependencies.reservationExpiryPolicy === 'reject_expired' &&
          reservation.expiresAt.getTime() <= this.currentDate().getTime()
        ) {
          throw new AppError(409, 'Inventory reservation has expired', 'RESERVATION_EXPIRED');
        }
        await this.dependencies.reservationService.commit(reservation._id, payment.userId, session);
        const paidAt = this.currentDate();
        const updatedPayment = await this.dependencies.paymentRepository.updatePaymentState(
          payment._id,
          ['created', 'pending', 'authorized', 'failed'],
          'captured',
          {
            providerPaymentId: input.providerPaymentId,
            signatureVerifiedAt: input.verifiedAt,
            paidAt
          },
          session
        );
        if (!updatedPayment) {
          throw new AppError(409, 'Payment state changed concurrently', 'PAYMENT_STATE_CONFLICT');
        }
        const mapped = mapPaymentStatusToOrderPaymentStatus('captured', paidAt);
        const updatedOrder = await this.dependencies.orderRepository.updateOrderPaymentStatusAtomically(
          order._id,
          order.paymentStatus,
          mapped.orderPaymentStatus,
          { paidAt: mapped.paidAt },
          session
        );
        if (!updatedOrder) {
          throw new AppError(
            409,
            'Order payment status changed concurrently',
            'ORDER_PAYMENT_STATE_CONFLICT'
          );
        }
        await this.dependencies.outboxRepository.createOutboxEvent(
          {
            eventType: 'payment.captured',
            aggregateType: 'payment',
            aggregateId: payment._id,
            payload: {
              paymentId: payment._id.toString(),
              orderId: order._id.toString(),
              providerPaymentId: input.providerPaymentId,
              amount: payment.amount,
              currency: payment.currency
            }
          },
          session
        );
        result = {
          paymentId: payment._id.toString(),
          orderId: order._id.toString(),
          replayed: false,
          action: 'captured'
        };
      });
    } finally {
      await session.endSession();
    }
    if (!result) throw new Error('Payment success workflow did not produce a result');
    return result;
  }

  // §8.3 Failed payment: release or expire the active reservation at most once and mark the
  // payment failed. A captured payment is never downgraded or released.
  async failPayment(input: {
    paymentId: Types.ObjectId;
    providerPaymentId?: string;
    reason: string;
    targetStatus: Extract<ReservationStatus, 'released' | 'expired'>;
  }): Promise<PaymentWorkflowResult> {
    const session = await mongoose.startSession();
    let result: PaymentWorkflowResult | undefined;
    try {
      await session.withTransaction(async () => {
        const payment = await this.dependencies.paymentRepository.findPaymentById(
          input.paymentId,
          session
        );
        if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
        if (payment.status === 'captured') {
          result = {
            paymentId: payment._id.toString(),
            orderId: payment.orderId.toString(),
            replayed: true,
            action: 'ignored'
          };
          return;
        }
        const order = await this.dependencies.orderRepository.findOrderById(payment.orderId, session);
        if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
        if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
          throw new AppError(409, 'Order payment state cannot be marked failed', 'ORDER_PAYMENT_STATE_CONFLICT');
        }
        if (payment.status === 'failed' && order.paymentStatus === 'failed') {
          result = {
            paymentId: payment._id.toString(),
            orderId: order._id.toString(),
            replayed: true,
            action: input.targetStatus === 'expired' ? 'expired' : 'failed'
          };
          return;
        }
        if (payment.status === 'refunded') {
          throw new AppError(409, 'Refunded payment cannot be marked failed', 'PAYMENT_STATE_CONFLICT');
        }
        const reservation = await this.dependencies.reservationRepository.findReservationByOrderId(
          payment.orderId,
          session
        );
        if (!reservation) {
          throw new AppError(409, 'Inventory reservation not found', 'RESERVATION_NOT_FOUND');
        }
        if (reservation.status === 'committed') {
          throw new AppError(409, 'Inventory reservation is already committed', 'RESERVATION_COMMITTED');
        }
        if (reservation.status === 'active') {
          await this.dependencies.reservationService.release(
            reservation._id,
            input.targetStatus,
            payment.userId,
            input.reason,
            session
          );
        }
        const updatedPayment = await this.dependencies.paymentRepository.updatePaymentState(
          payment._id,
          ['created', 'pending', 'authorized', 'failed'],
          'failed',
          {
            ...(input.providerPaymentId === undefined
              ? {}
              : { providerPaymentId: input.providerPaymentId }),
            failureReason: input.reason
          },
          session
        );
        if (!updatedPayment) {
          throw new AppError(409, 'Payment state changed concurrently', 'PAYMENT_STATE_CONFLICT');
        }
        if (order.paymentStatus !== 'failed') {
          if (!canTransitionOrderPaymentStatus(order.paymentStatus, 'failed')) {
            throw new AppError(
              409,
              'Order payment status cannot transition to failed',
              'ORDER_PAYMENT_STATE_CONFLICT'
            );
          }
          const updatedOrder = await this.dependencies.orderRepository.updateOrderPaymentStatusAtomically(
            order._id,
            order.paymentStatus,
            'failed',
            {},
            session
          );
          if (!updatedOrder) {
            throw new AppError(
              409,
              'Order payment status changed concurrently',
              'ORDER_PAYMENT_STATE_CONFLICT'
            );
          }
        }
        await this.dependencies.outboxRepository.createOutboxEvent(
          {
            eventType: 'payment.failed',
            aggregateType: 'payment',
            aggregateId: payment._id,
            payload: {
              paymentId: payment._id.toString(),
              orderId: order._id.toString(),
              reservationStatus: input.targetStatus,
              amount: payment.amount,
              currency: payment.currency,
              reason: input.reason
            }
          },
          session
        );
        result = {
          paymentId: payment._id.toString(),
          orderId: order._id.toString(),
          replayed: false,
          action: input.targetStatus === 'expired' ? 'expired' : 'failed'
        };
      });
    } finally {
      await session.endSession();
    }
    if (!result) throw new Error('Payment failure workflow did not produce a result');
    return result;
  }

  // Expires an unpaid payment reservation once its approved payment window has elapsed. The
  // worker/scheduler itself is not implemented in this phase. No-op calls (payment already
  // captured/failed/cancelled, or reservation already released/committed/expired) return
  // `replayed: true` with the persisted outcome rather than reporting a new `expired` action.
  async expirePaymentReservation(paymentId: Types.ObjectId): Promise<PaymentWorkflowResult> {
    const session = await mongoose.startSession();
    let shouldExpire = false;
    let payment: PaymentDocument | null = null;
    let noOpAction: PaymentWorkflowResult['action'] = 'ignored';
    try {
      await session.withTransaction(async () => {
        payment = await this.dependencies.paymentRepository.findPaymentById(paymentId, session);
        if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
        if (
          payment.status === 'captured' ||
          payment.status === 'failed' ||
          payment.status === 'cancelled'
        ) {
          noOpAction =
            payment.status === 'captured'
              ? 'captured'
              : payment.status === 'failed'
                ? 'failed'
                : 'cancelled';
          shouldExpire = false;
          return;
        }
        const reservation = await this.dependencies.reservationRepository.findReservationByOrderId(
          payment.orderId,
          session
        );
        if (!reservation) {
          throw new AppError(409, 'Inventory reservation not found', 'RESERVATION_NOT_FOUND');
        }
        if (reservation.status !== 'active') {
          // Reservation already released/committed/expired: nothing to expire. The payment state
          // is untouched, so report a no-op outcome consistent with the persisted reservation.
          noOpAction = 'ignored';
          shouldExpire = false;
          return;
        }
        if (reservation.expiresAt.getTime() > this.currentDate().getTime()) {
          throw new AppError(
            409,
            'Inventory reservation has not expired yet',
            'RESERVATION_NOT_EXPIRED'
          );
        }
        shouldExpire = true;
      });
    } finally {
      await session.endSession();
    }
    if (!payment) throw new AppError(404, 'Payment not found', 'PAYMENT_NOT_FOUND');
    if (!shouldExpire) {
      const resolvedPayment = payment as PaymentDocument;
      return {
        paymentId: resolvedPayment._id.toString(),
        orderId: resolvedPayment.orderId.toString(),
        replayed: true,
        action: noOpAction
      };
    }
    return this.failPayment({
      paymentId,
      reason: 'Payment reservation expired',
      targetStatus: 'expired'
    });
  }
}

export function createPaymentService(
  dependencies: PaymentServiceDependencies = defaultDependencies
): PaymentService {
  return new PaymentService(dependencies);
}
