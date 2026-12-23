import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import {
  TEST_WEBHOOK_SECRET,
  buildPaymentService,
  buildRazorpayClient,
  resetBusinessCollections,
  seedCatalog,
  seedOrderScenario
} from '../../test/business-fixtures.js';
import { AppError } from '../../shared/errors/app-error.js';
import { CartModel } from '../cart/models/cart.model.js';
import * as cartRepository from '../cart/repositories/cart.repository.js';
import * as cartReferenceRepository from '../cart/repositories/cart-reference.repository.js';
import { createCartService } from '../cart/services/cart.service.js';
import { createCheckoutService } from '../checkout/services/checkout.service.js';
import { IngredientModel } from '../inventory/models/ingredient.model.js';
import { InventoryReservationModel } from '../inventory/models/inventory-reservation.model.js';
import { InventoryTransactionModel } from '../inventory/models/inventory-transaction.model.js';
import { createInventoryReservationService } from '../inventory/services/inventory-reservation.service.js';
import { OrderModel } from '../order/models/order.model.js';
import * as orderRepository from '../order/repositories/order.repository.js';
import { OutboxEventModel } from '../outbox/models/outbox-event.model.js';
import { PaymentModel } from '../payment/models/payment.model.js';
import { WebhookEventModel } from '../payment/models/webhook-event.model.js';
import * as paymentRepository from '../payment/repositories/payment.repository.js';
import {
  computeRazorpayWebhookSignature,
  type RazorpayPaymentResponse
} from '../payment/services/razorpay.adapter.js';

function webhookBody(entity: {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
}): string {
  return JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity } }
  });
}

function signed(rawBody: string, secret: string = TEST_WEBHOOK_SECRET) {
  return { rawBody, signature: computeRazorpayWebhookSignature(rawBody, secret) };
}

function providerPayment(
  scenario: { providerPaymentId: string; providerOrderId: string; amount: number },
  overrides: Partial<RazorpayPaymentResponse> = {}
): RazorpayPaymentResponse {
  return {
    id: scenario.providerPaymentId,
    order_id: scenario.providerOrderId,
    amount: scenario.amount,
    currency: 'EGP',
    status: 'captured',
    ...overrides
  };
}

async function settledError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Expected promise to reject');
    },
    (error: unknown) => error
  );
}

describe('payment workflows integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await Promise.all([
      CartModel.init(),
      IngredientModel.init(),
      InventoryReservationModel.init(),
      InventoryTransactionModel.init(),
      OrderModel.init(),
      PaymentModel.init(),
      WebhookEventModel.init(),
      OutboxEventModel.init()
    ]);
  });

  beforeEach(async () => {
    await resetBusinessCollections();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('releases the reservation with one ledger entry on failed payment and replays repeated failures idempotently', async () => {
    const scenario = await seedOrderScenario({ paymentStatus: 'pending' });
    const razorpay = buildRazorpayClient({
      fetchPayment: async () => providerPayment(scenario, { status: 'failed' })
    });
    const service = buildPaymentService({ razorpayClient: razorpay });
    const rawBody = webhookBody({
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'failed'
    });

    const first = await service.processWebhook({
      ...signed(rawBody),
      providerEventId: 'evt_failed_1'
    });
    expect(first).toMatchObject({ status: 'processed', action: 'failed' });

    const released = await InventoryReservationModel.findById(scenario.reservationId).exec();
    expect(released?.status).toBe('released');
    expect(released?.releasedAt).toBeInstanceOf(Date);
    const ingredient = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000);
    expect(ingredient?.reservedQuantity).toBe(0);
    const failedPayment = await PaymentModel.findById(scenario.paymentId).exec();
    expect(failedPayment?.status).toBe('failed');
    expect(failedPayment?.providerPaymentId).toBe(scenario.providerPaymentId);
    const failedOrder = await OrderModel.findById(scenario.orderId).exec();
    expect(failedOrder?.paymentStatus).toBe('failed');
    const ledger = await InventoryTransactionModel.find({
      reservationId: scenario.reservationId
    }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      type: 'reservation_release',
      quantity: scenario.ingredientQuantity,
      stockBefore: 1000,
      stockAfter: 1000
    });
    expect(await OutboxEventModel.countDocuments({ eventType: 'payment.failed' })).toBe(1);

    // A distinct webhook event for the same already-failed payment replays without a second
    // release, ledger entry, or outbox event.
    const replay = await service.processWebhook({
      ...signed(rawBody),
      providerEventId: 'evt_failed_2'
    });
    expect(replay).toMatchObject({ status: 'processed', action: 'failed' });
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments({ eventType: 'payment.failed' })).toBe(1);
    const stillReleased = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(stillReleased?.reservedQuantity).toBe(0);
  });

  it('expires an overdue reservation once and refuses expiration before expiresAt', async () => {
    const expiredAt = new Date(Date.now() - 60_000);
    const overdue = await seedOrderScenario({ expiresAt: expiredAt });
    const service = buildPaymentService({});

    const expired = await service.expirePaymentReservation(overdue.paymentId);
    expect(expired).toMatchObject({ replayed: false, action: 'expired' });
    const reservation = await InventoryReservationModel.findById(overdue.reservationId).exec();
    expect(reservation?.status).toBe('expired');
    const payment = await PaymentModel.findById(overdue.paymentId).exec();
    expect(payment?.status).toBe('failed');
    const order = await OrderModel.findById(overdue.orderId).exec();
    expect(order?.paymentStatus).toBe('failed');
    const ledger = await InventoryTransactionModel.find({ orderId: overdue.orderId }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.type).toBe('reservation_release');

    // Replay is a no-op: report the persisted failed outcome, not a fresh `expired` action.
    const replay = await service.expirePaymentReservation(overdue.paymentId);
    expect(replay).toMatchObject({ replayed: true, action: 'failed' });
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments()).toBe(1);

    // A released reservation with a still-pending payment is a no-op (`ignored`), not `expired`.
    await resetBusinessCollections();
    const released = await seedOrderScenario({
      paymentStatus: 'pending',
      reservationStatus: 'released',
      expiresAt: new Date(Date.now() - 60_000)
    });
    const releasedNoOp = await service.expirePaymentReservation(released.paymentId);
    expect(releasedNoOp).toMatchObject({ replayed: true, action: 'ignored' });
    expect((await PaymentModel.findById(released.paymentId).exec())?.status).toBe('pending');
    expect(
      (await InventoryReservationModel.findById(released.reservationId).exec())?.status
    ).toBe('released');
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
    expect(await OutboxEventModel.countDocuments()).toBe(0);

    // A captured payment is a no-op reported as `captured`.
    await resetBusinessCollections();
    const captured = await seedOrderScenario({
      paymentStatus: 'captured',
      orderPaymentStatus: 'paid',
      reservationStatus: 'committed',
      ingredientReservedQuantity: 0,
      expiresAt: new Date(Date.now() - 60_000)
    });
    const capturedNoOp = await service.expirePaymentReservation(captured.paymentId);
    expect(capturedNoOp).toMatchObject({ replayed: true, action: 'captured' });
    expect((await PaymentModel.findById(captured.paymentId).exec())?.status).toBe('captured');

    await resetBusinessCollections();
    const future = await seedOrderScenario({
      expiresAt: new Date(Date.now() + 60_000)
    });
    const error = await settledError(service.expirePaymentReservation(future.paymentId));
    expect(error).toMatchObject({ code: 'RESERVATION_NOT_EXPIRED' });
    const untouchedReservation = await InventoryReservationModel.findById(
      future.reservationId
    ).exec();
    expect(untouchedReservation?.status).toBe('active');
    expect((await PaymentModel.findById(future.paymentId).exec())?.status).toBe('pending');
    const untouchedIngredient = await IngredientModel.findById(future.ingredientId).exec();
    expect(untouchedIngredient?.reservedQuantity).toBe(future.ingredientQuantity);
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
  });

  it('releases the reservation when provider order initiation fails after checkout commit', async () => {
    const catalog = await seedCatalog({ basePrice: 5000 });
    const cartService = createCartService();
    await cartService.addItem(catalog.userId.toString(), {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    });
    const paymentService = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        createOrder: async () => {
          throw new AppError(502, 'Provider unavailable', 'PAYMENT_PROVIDER_ERROR');
        }
      })
    });
    const checkoutService = createCheckoutService({
      cartRepository,
      referenceRepository: cartReferenceRepository,
      reservationService: createInventoryReservationService(),
      orderRepository,
      paymentRepository,
      paymentService
    });
    const quote = await checkoutService.quoteCheckout(catalog.userId.toString());

    const error = await settledError(
      checkoutService.confirmCheckout(catalog.userId.toString(), {
        deliveryAddress: {
          recipientName: 'Test Customer',
          phone: '01000000000',
          addressLine: '12 Test Street',
          city: 'Assiut'
        },
        expectedQuoteFingerprint: quote.fingerprint,
        idempotencyKey: 'provider-failure-1'
      })
    );
    expect(error).toMatchObject({ code: 'PAYMENT_PROVIDER_ERROR' });

    const order = await OrderModel.findOne({ userId: catalog.userId }).exec();
    if (!order) throw new Error('Order was not created');
    expect(order.paymentStatus).toBe('failed');
    const payment = await PaymentModel.findOne({ userId: catalog.userId }).exec();
    expect(payment?.status).toBe('failed');
    expect(payment?.providerOrderId).toBeUndefined();
    const reservation = await InventoryReservationModel.findOne({
      userId: catalog.userId
    }).exec();
    expect(reservation?.status).toBe('released');
    const ingredient = await IngredientModel.findById(catalog.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000);
    expect(ingredient?.reservedQuantity).toBe(0);
    const ledger = await InventoryTransactionModel.find({ orderId: order._id }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.type).toBe('reservation_release');
    expect(await OutboxEventModel.countDocuments({ eventType: 'payment.failed' })).toBe(1);
  });

  it('refuses to capture a payment after its reservation was already released', async () => {
    const scenario = await seedOrderScenario({ reservationStatus: 'released' });
    const service = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        fetchPayment: async () => providerPayment(scenario)
      })
    });
    const rawBody = webhookBody({
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    });

    const error = await settledError(
      service.processWebhook({ ...signed(rawBody), providerEventId: 'evt_late_capture' })
    );
    expect(error).toMatchObject({ code: 'RESERVATION_NOT_ACTIVE' });
    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('pending');
    expect((await OrderModel.findById(scenario.orderId).exec())?.paymentStatus).toBe('pending');
    const event = await WebhookEventModel.findOne({ providerEventId: 'evt_late_capture' }).exec();
    expect(event?.processingStatus).toBe('failed');
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
    expect(await OutboxEventModel.countDocuments()).toBe(0);
    const ingredient = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000);
    expect(ingredient?.reservedQuantity).toBe(0);
  });

  it('fails closed on invalid webhook signatures and unconfigured webhook secrets', async () => {
    const scenario = await seedOrderScenario({});
    const rawBody = webhookBody({
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    });
    const service = buildPaymentService({});
    const invalid = await settledError(
      service.processWebhook({
        rawBody,
        signature: '0'.repeat(64),
        providerEventId: 'evt_bad_sig'
      })
    );
    expect(invalid).toMatchObject({ code: 'PAYMENT_WEBHOOK_SIGNATURE_INVALID' });
    expect(await WebhookEventModel.countDocuments()).toBe(0);

    // A service constructed with an empty secret rejects even a payload signed with an empty key.
    const unconfigured = buildPaymentService({ webhookSecret: '' });
    const emptyKeySigned = signed(rawBody, '');
    const rejected = await settledError(
      unconfigured.processWebhook({ ...emptyKeySigned, providerEventId: 'evt_empty_secret' })
    );
    expect(rejected).toMatchObject({ code: 'PAYMENT_PROVIDER_NOT_CONFIGURED' });
    expect(await WebhookEventModel.countDocuments()).toBe(0);
    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('pending');
  });

  it('rejects webhook payload/body and provider reference mismatches without persisting capture', async () => {
    const scenario = await seedOrderScenario({});
    const serviceWith = (payment: RazorpayPaymentResponse) =>
      buildPaymentService({
        razorpayClient: buildRazorpayClient({ fetchPayment: async () => payment })
      });
    const entity = {
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    };
    const rawBody = webhookBody(entity);

    const amountMismatch = await settledError(
      serviceWith(providerPayment(scenario, { amount: scenario.amount - 100 })).processWebhook({
        ...signed(rawBody),
        providerEventId: 'evt_amount_mismatch'
      })
    );
    expect(amountMismatch).toMatchObject({ code: 'PAYMENT_VERIFICATION_MISMATCH' });

    const currencyMismatch = await settledError(
      serviceWith(
        providerPayment(scenario, { currency: 'USD', amount: scenario.amount })
      ).processWebhook({
        ...signed(rawBody),
        providerEventId: 'evt_currency_mismatch'
      })
    );
    expect(currencyMismatch).toMatchObject({ code: 'PAYMENT_VERIFICATION_MISMATCH' });

    const providerRefMismatch = await settledError(
      serviceWith(providerPayment(scenario, { id: 'pay_other' })).processWebhook({
        ...signed(rawBody),
        providerEventId: 'evt_ref_mismatch'
      })
    );
    expect(providerRefMismatch).toMatchObject({ code: 'PAYMENT_VERIFICATION_MISMATCH' });

    const unknownOrderRef = await settledError(
      serviceWith(providerPayment(scenario, { order_id: 'order_unknown' })).processWebhook({
        ...signed(rawBody),
        providerEventId: 'evt_order_mismatch'
      })
    );
    expect(unknownOrderRef).toMatchObject({ code: 'PAYMENT_NOT_FOUND' });

    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('pending');
    expect((await OrderModel.findById(scenario.orderId).exec())?.paymentStatus).toBe('pending');
    const reservation = await InventoryReservationModel.findById(scenario.reservationId).exec();
    expect(reservation?.status).toBe('active');
    const ingredient = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000);
    expect(ingredient?.reservedQuantity).toBe(scenario.ingredientQuantity);
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
    expect(await OutboxEventModel.countDocuments()).toBe(0);
    for (const id of [
      'evt_amount_mismatch',
      'evt_currency_mismatch',
      'evt_ref_mismatch',
      'evt_order_mismatch'
    ]) {
      expect(
        (await WebhookEventModel.findOne({ providerEventId: id }).exec())?.processingStatus
      ).toBe('failed');
    }
  });

  it('continues to capture while expiry policy is isolated, and rejects expired reservations only under reject_expired', async () => {
    const expiredAt = new Date(Date.now() - 60_000);
    const scenario = await seedOrderScenario({ expiresAt: expiredAt });
    const entity = {
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    };
    const rawBody = webhookBody(entity);
    const razorpay = buildRazorpayClient({
      fetchPayment: async () => providerPayment(scenario)
    });

    const isolated = buildPaymentService({ razorpayClient: razorpay });
    const captured = await isolated.processWebhook({
      ...signed(rawBody),
      providerEventId: 'evt_isolated'
    });
    expect(captured).toMatchObject({ status: 'processed', action: 'captured' });
    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('captured');
    expect((await InventoryReservationModel.findById(scenario.reservationId).exec())?.status).toBe(
      'committed'
    );

    await resetBusinessCollections();
    const strictScenario = await seedOrderScenario({ expiresAt: expiredAt });
    const strictRawBody = webhookBody({
      id: strictScenario.providerPaymentId,
      order_id: strictScenario.providerOrderId,
      amount: strictScenario.amount,
      currency: 'EGP',
      status: 'captured'
    });
    const strict = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        fetchPayment: async () => providerPayment(strictScenario)
      }),
      reservationExpiryPolicy: 'reject_expired'
    });
    const error = await settledError(
      strict.processWebhook({ ...signed(strictRawBody), providerEventId: 'evt_strict' })
    );
    expect(error).toMatchObject({ code: 'RESERVATION_EXPIRED' });
    expect((await PaymentModel.findById(strictScenario.paymentId).exec())?.status).toBe('pending');
    expect(
      (await InventoryReservationModel.findById(strictScenario.reservationId).exec())?.status
    ).toBe('active');
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
    expect(await OutboxEventModel.countDocuments()).toBe(0);
  });

  it('deduplicates repeated webhook events and retries previously failed events', async () => {
    const scenario = await seedOrderScenario({});
    const entity = {
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    };
    const rawBody = webhookBody(entity);
    const signature = computeRazorpayWebhookSignature(rawBody, TEST_WEBHOOK_SECRET);

    // First attempt fails transiently at the provider lookup and records the event as failed.
    let failProvider = true;
    const razorpay = buildRazorpayClient({
      fetchPayment: async () => {
        if (failProvider) throw new AppError(502, 'Transient provider failure', 'PAYMENT_PROVIDER_ERROR');
        return providerPayment(scenario);
      }
    });
    const service = buildPaymentService({ razorpayClient: razorpay });
    const failure = await settledError(
      service.processWebhook({ rawBody, signature, providerEventId: 'evt_retry' })
    );
    expect(failure).toMatchObject({ code: 'PAYMENT_PROVIDER_ERROR' });
    const failedEvent = await WebhookEventModel.findOne({ providerEventId: 'evt_retry' }).exec();
    expect(failedEvent?.processingStatus).toBe('failed');
    expect(await WebhookEventModel.countDocuments()).toBe(1);
    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('pending');

    // Retrying the same event ID reuses the failed record and captures exactly once.
    failProvider = false;
    const retried = await service.processWebhook({
      rawBody,
      signature,
      providerEventId: 'evt_retry'
    });
    expect(retried).toMatchObject({ status: 'processed', action: 'captured' });
    const processedEvent = await WebhookEventModel.findOne({ providerEventId: 'evt_retry' }).exec();
    expect(processedEvent?.processingStatus).toBe('processed');
    expect(processedEvent?.paymentId?.toString()).toBe(scenario.paymentId.toString());
    expect(await WebhookEventModel.countDocuments()).toBe(1);
    expect((await PaymentModel.findById(scenario.paymentId).exec())?.status).toBe('captured');
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments()).toBe(1);

    const duplicate = await service.processWebhook({
      rawBody,
      signature,
      providerEventId: 'evt_retry'
    });
    expect(duplicate.status).toBe('duplicate');
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments()).toBe(1);
    const ingredient = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000 - scenario.ingredientQuantity);
    expect(ingredient?.reservedQuantity).toBe(0);
  });

  it('handles concurrent webhook events for the same payment without double deduction', async () => {
    const scenario = await seedOrderScenario({});
    const entity = {
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'captured'
    };
    const rawBody = webhookBody(entity);
    const signature = computeRazorpayWebhookSignature(rawBody, TEST_WEBHOOK_SECRET);
    const service = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        fetchPayment: async () => providerPayment(scenario)
      })
    });

    const results = await Promise.all([
      service.processWebhook({ rawBody, signature, providerEventId: 'evt_concurrent_a' }),
      service.processWebhook({ rawBody, signature, providerEventId: 'evt_concurrent_b' })
    ]);
    expect(results.every((result) => result.status === 'processed')).toBe(true);
    expect(results.every((result) => result.action === 'captured')).toBe(true);

    const ingredient = await IngredientModel.findById(scenario.ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000 - scenario.ingredientQuantity);
    expect(ingredient?.reservedQuantity).toBe(0);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments()).toBe(1);
    expect(
      (await InventoryReservationModel.findById(scenario.reservationId).exec())?.status
    ).toBe('committed');
    expect(await WebhookEventModel.countDocuments({ processingStatus: 'processed' })).toBe(2);
  });

  it('enforces provider order identifier uniqueness and state-safe attachment', async () => {
    const first = await seedOrderScenario({ paymentStatus: 'pending' });
    const duplicateOrderPayment = await seedOrderScenario({ paymentProviderOrderAttached: false });
    await expect(
      paymentRepository.createPayment({
        orderId: duplicateOrderPayment.orderId,
        userId: duplicateOrderPayment.userId,
        provider: 'razorpay',
        amount: first.amount,
        idempotencyKey: `dup-provider-order:${new Types.ObjectId().toString()}`,
        providerOrderId: first.providerOrderId
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_IDEMPOTENCY_CONFLICT' });

    // Attaching is allowed only from `created` without an existing provider order.
    const created = await seedOrderScenario({
      paymentStatus: 'created',
      paymentProviderOrderAttached: false,
      orderPaymentStatus: 'pending'
    });
    await expect(
      paymentRepository.attachProviderOrderId(created.paymentId, '   ')
    ).rejects.toMatchObject({ code: 'INVALID_PROVIDER_ORDER_ID' });
    const attached = await paymentRepository.attachProviderOrderId(created.paymentId, 'order_new_1');
    expect(attached).toMatchObject({ status: 'pending', providerOrderId: 'order_new_1' });
    expect(
      await paymentRepository.attachProviderOrderId(created.paymentId, 'order_new_2')
    ).toBeNull();

    // Attaching a providerOrderId already used by another payment maps the unique-index duplicate
    // key to a stable 409 and leaves the target payment in its `created` state.
    const otherCreated = await seedOrderScenario({
      paymentStatus: 'created',
      paymentProviderOrderAttached: false,
      orderPaymentStatus: 'pending'
    });
    const attachConflict = await settledError(
      paymentRepository.attachProviderOrderId(otherCreated.paymentId, 'order_new_1')
    );
    expect(attachConflict).toMatchObject({ statusCode: 409, code: 'PAYMENT_PROVIDER_ORDER_CONFLICT' });
    const unchangedOther = await PaymentModel.findById(otherCreated.paymentId).exec();
    expect(unchangedOther?.status).toBe('created');
    expect(unchangedOther?.providerOrderId).toBeUndefined();

    const failed = await seedOrderScenario({
      paymentStatus: 'failed',
      paymentProviderOrderAttached: false,
      orderPaymentStatus: 'failed'
    });
    expect(await paymentRepository.attachProviderOrderId(failed.paymentId, 'order_late')).toBeNull();
    expect((await PaymentModel.findById(failed.paymentId).exec())?.status).toBe('failed');

    const captured = await seedOrderScenario({
      paymentStatus: 'captured',
      paymentProviderOrderAttached: false,
      orderPaymentStatus: 'paid'
    });
    expect(
      await paymentRepository.attachProviderOrderId(captured.paymentId, 'order_after_capture')
    ).toBeNull();
    expect((await PaymentModel.findById(captured.paymentId).exec())?.status).toBe('captured');

    // Initiation is idempotent when providerOrderId already exists, and conflicts for terminal or
    // advanced attempts that have no provider order.
    let createOrderCalls = 0;
    const service = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        createOrder: async (input) => {
          createOrderCalls += 1;
          return {
            id: 'order_should_not_be_called',
            amount: input.amount,
            currency: input.currency,
            status: 'created'
          };
        }
      })
    });
    const existing = await service.initiateProviderOrder(first.paymentId.toString());
    expect(existing).toMatchObject({ created: false, providerOrderId: first.providerOrderId });
    for (const terminal of [failed, captured]) {
      const error = await settledError(service.initiateProviderOrder(terminal.paymentId.toString()));
      expect(error).toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });
    }
    expect(createOrderCalls).toBe(0);
  });

  it('keeps order payment status consistent when provider reports an authorized payment', async () => {
    const scenario = await seedOrderScenario({
      paymentStatus: 'pending',
      orderPaymentStatus: 'pending',
      reservationStatus: 'committed',
      ingredientReservedQuantity: 0
    });
    const service = buildPaymentService({
      razorpayClient: buildRazorpayClient({
        fetchPayment: async () => providerPayment(scenario, { status: 'authorized' })
      })
    });
    const rawBody = webhookBody({
      id: scenario.providerPaymentId,
      order_id: scenario.providerOrderId,
      amount: scenario.amount,
      currency: 'EGP',
      status: 'authorized'
    });

    const result = await service.processWebhook({
      ...signed(rawBody),
      providerEventId: 'evt_authorized'
    });
    expect(result).toMatchObject({ status: 'processed', action: 'marked_authorized' });
    const payment = await PaymentModel.findById(scenario.paymentId).exec();
    expect(payment?.status).toBe('authorized');
    expect(payment?.providerPaymentId).toBe(scenario.providerPaymentId);
    expect(payment?.paidAt).toBeUndefined();
    const order = await OrderModel.findById(scenario.orderId).exec();
    expect(order?.paymentStatus).toBe('processing');
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);
    expect(await OutboxEventModel.countDocuments()).toBe(0);
  });
});
