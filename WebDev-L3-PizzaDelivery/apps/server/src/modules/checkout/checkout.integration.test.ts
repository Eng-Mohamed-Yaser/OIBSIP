import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { CartModel } from '../cart/models/cart.model.js';
import * as cartRepository from '../cart/repositories/cart.repository.js';
import * as cartReferenceRepository from '../cart/repositories/cart-reference.repository.js';
import { createCartService } from '../cart/services/cart.service.js';
import { IngredientModel } from '../inventory/models/ingredient.model.js';
import { InventoryReservationModel } from '../inventory/models/inventory-reservation.model.js';
import { InventoryTransactionModel } from '../inventory/models/inventory-transaction.model.js';
import * as reservationRepository from '../inventory/repositories/inventory-reservation.repository.js';
import { createInventoryReservationService } from '../inventory/services/inventory-reservation.service.js';
import { OrderModel } from '../order/models/order.model.js';
import * as orderRepository from '../order/repositories/order.repository.js';
import { OutboxEventModel } from '../outbox/models/outbox-event.model.js';
import * as outboxRepository from '../outbox/repositories/outbox.repository.js';
import { PaymentModel } from '../payment/models/payment.model.js';
import { WebhookEventModel } from '../payment/models/webhook-event.model.js';
import * as paymentRepository from '../payment/repositories/payment.repository.js';
import {
  computeRazorpayWebhookSignature,
  type RazorpayClient
} from '../payment/services/razorpay.adapter.js';
import { createPaymentService } from '../payment/services/payment.service.js';
import { createCheckoutService } from './services/checkout.service.js';

const WEBHOOK_SECRET = 'whsec_integration_secret';

describe('checkout and payment integration (real MongoDB replica set)', () => {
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

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('creates order/reservation/payment atomically and commits stock only once on verified captured payment', async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB connection is not established');
    const userId = new Types.ObjectId();
    const categoryId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const recipeId = new Types.ObjectId();
    const ingredientId = new Types.ObjectId();

    await db.collection('categories').insertOne({ _id: categoryId, isActive: true });
    await db.collection('products').insertOne({
      _id: productId,
      categoryId,
      name: { en: 'Margherita', ar: 'مارجريتا' },
      type: 'customizable',
      basePrice: 5000,
      isAvailable: true,
      activeRecipeId: recipeId
    });
    await db.collection('recipes').insertOne({
      _id: recipeId,
      productId,
      version: 1,
      ingredients: [{ ingredientId, quantity: 200, unit: 'gram' }],
      isActive: true
    });
    await IngredientModel.create({
      _id: ingredientId,
      name: { en: 'Mozzarella', ar: 'موزاريلا' },
      category: 'cheese',
      unit: 'gram',
      lowStockThreshold: 50,
      pricing: { unitQuantity: 100, unit: 'gram', price: 500 },
      isAvailable: true,
      stockQuantity: 1000,
      reservedQuantity: 0
    });

    const cartService = createCartService();
    await cartService.addItem(userId.toString(), {
      productId: productId.toString(),
      recipeId: recipeId.toString(),
      recipeVersion: 1,
      quantity: 2
    });

    const capturedPayment: { id: string; order_id: string; amount: number; currency: string; status: string } = {
      id: 'pay_test_1',
      order_id: 'order_test_1',
      amount: 13000,
      currency: 'EGP',
      status: 'captured'
    };
    const razorpayClient: RazorpayClient = {
      createOrder: async () => ({
        id: 'order_test_1',
        amount: 13000,
        currency: 'EGP',
        status: 'created'
      }),
      fetchPayment: async () => capturedPayment
    };
    const paymentService = createPaymentService({
      paymentRepository,
      orderRepository,
      reservationRepository,
      reservationService: createInventoryReservationService(),
      outboxRepository,
      razorpayClient,
      webhookSecret: WEBHOOK_SECRET
    });
    const checkoutService = createCheckoutService({
      cartRepository,
      referenceRepository: cartReferenceRepository,
      reservationService: createInventoryReservationService(),
      orderRepository,
      paymentRepository,
      paymentService,
      deliveryFeeMinorUnits: 3000,
      reservationTtlMinutes: 15
    });

    const quote = await checkoutService.quoteCheckout(userId.toString());
    expect(quote.pricing).toEqual({
      subtotal: 10000,
      discount: 0,
      deliveryFee: 3000,
      total: 13000,
      currency: 'EGP'
    });

    const stale = await checkoutService
      .confirmCheckout(userId.toString(), {
        deliveryAddress: {
          recipientName: 'Customer User',
          phone: '01000000000',
          addressLine: '12 Test Street',
          city: 'Assiut'
        },
        expectedQuoteFingerprint: '0'.repeat(64),
        idempotencyKey: 'checkout-key-001'
      })
      .catch((error: unknown) => error);
    expect(stale).toMatchObject({ code: 'CHECKOUT_QUOTE_CHANGED' });
    expect(await OrderModel.countDocuments()).toBe(0);

    const result = await checkoutService.confirmCheckout(userId.toString(), {
      deliveryAddress: {
        recipientName: 'Customer User',
        phone: '01000000000',
        addressLine: '12 Test Street',
        city: 'Assiut'
      },
      expectedQuoteFingerprint: quote.fingerprint,
      idempotencyKey: 'checkout-key-001'
    });
    expect(result.providerOrderId).toBe('order_test_1');
    expect(result.order.status).toBe('order_received');
    expect(result.order.paymentStatus).toBe('pending');
    expect(result.order.pricing.total).toBe(13000);

    const reservedIngredient = await IngredientModel.findById(ingredientId).exec();
    expect(reservedIngredient?.stockQuantity).toBe(1000);
    expect(reservedIngredient?.reservedQuantity).toBe(400);

    const replay = await checkoutService.confirmCheckout(userId.toString(), {
      deliveryAddress: {
        recipientName: 'Customer User',
        phone: '01000000000',
        addressLine: '12 Test Street',
        city: 'Assiut'
      },
      expectedQuoteFingerprint: quote.fingerprint,
      idempotencyKey: 'checkout-key-001'
    });
    expect(replay.order.id).toBe(result.order.id);
    expect(replay.paymentId).toBe(result.paymentId);
    expect(await OrderModel.countDocuments()).toBe(1);
    expect(await PaymentModel.countDocuments()).toBe(1);
    expect(await InventoryReservationModel.countDocuments()).toBe(1);

    const paidAt = new Date('2026-12-22T12:00:00.000Z');
    paymentService['currentDate'] = () => paidAt;
    const webhookBody = JSON.stringify({
      event: 'payment.captured',
      created_at: 1797931200,
      payload: {
        payment: {
          entity: {
            id: capturedPayment.id,
            order_id: capturedPayment.order_id,
            amount: capturedPayment.amount,
            currency: capturedPayment.currency,
            status: capturedPayment.status
          }
        }
      }
    });
    const signature = computeRazorpayWebhookSignature(webhookBody, WEBHOOK_SECRET);

    const invalid = await paymentService
      .processWebhook({ rawBody: webhookBody, signature: '0'.repeat(64), providerEventId: 'evt_1' })
      .catch((error: unknown) => error);
    expect(invalid).toMatchObject({ code: 'PAYMENT_WEBHOOK_SIGNATURE_INVALID' });
    expect(await WebhookEventModel.countDocuments()).toBe(0);

    const processed = await paymentService.processWebhook({
      rawBody: webhookBody,
      signature,
      providerEventId: 'evt_1'
    });
    expect(processed.status).toBe('processed');
    expect(processed.action).toBe('captured');

    const committedIngredient = await IngredientModel.findById(ingredientId).exec();
    expect(committedIngredient?.stockQuantity).toBe(600);
    expect(committedIngredient?.reservedQuantity).toBe(0);

    const reservation = await InventoryReservationModel.findOne({ userId }).exec();
    expect(reservation?.status).toBe('committed');
    expect(reservation?.committedAt).toBeInstanceOf(Date);
    if (!reservation) throw new Error('Reservation was not created');

    const ledger = await InventoryTransactionModel.find({ orderId: reservation.orderId }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      ingredientId,
      type: 'order_deduction',
      quantity: 400,
      unit: 'gram',
      stockBefore: 1000,
      stockAfter: 600
    });

    const paidOrder = await OrderModel.findById(result.order.id).exec();
    expect(paidOrder?.paymentStatus).toBe('paid');
    expect(paidOrder?.paidAt?.toISOString()).toBe(paidAt.toISOString());

    const captured = await PaymentModel.findById(result.paymentId).exec();
    expect(captured?.status).toBe('captured');
    expect(captured?.providerPaymentId).toBe('pay_test_1');
    expect(captured?.signatureVerifiedAt?.toISOString()).toBe(paidAt.toISOString());
    expect(captured?.paidAt?.toISOString()).toBe(paidAt.toISOString());

    const outbox = await OutboxEventModel.find({ eventType: 'payment.captured' }).exec();
    expect(outbox).toHaveLength(1);

    const duplicate = await paymentService.processWebhook({
      rawBody: webhookBody,
      signature,
      providerEventId: 'evt_1'
    });
    expect(duplicate.status).toBe('duplicate');
    const stillCommitted = await IngredientModel.findById(ingredientId).exec();
    expect(stillCommitted?.stockQuantity).toBe(600);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
    expect(await OutboxEventModel.countDocuments({ eventType: 'payment.captured' })).toBe(1);
  });

  it('rolls back the whole checkout when stock is insufficient', async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB connection is not established');
    const userId = new Types.ObjectId();
    const categoryId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const recipeId = new Types.ObjectId();
    const ingredientId = new Types.ObjectId();

    await db.collection('categories').insertOne({ _id: categoryId, isActive: true });
    await db.collection('products').insertOne({
      _id: productId,
      categoryId,
      name: { en: 'Salami', ar: 'سلامي' },
      type: 'ready_made',
      basePrice: 4000,
      isAvailable: true,
      activeRecipeId: recipeId
    });
    await db.collection('recipes').insertOne({
      _id: recipeId,
      productId,
      version: 1,
      ingredients: [{ ingredientId, quantity: 500, unit: 'gram' }],
      isActive: true
    });
    await IngredientModel.create({
      _id: ingredientId,
      name: { en: 'Salami', ar: 'سلامي' },
      category: 'meat',
      unit: 'gram',
      lowStockThreshold: 50,
      pricing: { unitQuantity: 100, unit: 'gram', price: 800 },
      isAvailable: true,
      stockQuantity: 100,
      reservedQuantity: 0
    });

    const cartService = createCartService();
    await cartService.addItem(userId.toString(), {
      productId: productId.toString(),
      recipeId: recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    });

    const razorpayClient: RazorpayClient = {
      createOrder: async () => {
        throw new Error('provider should not be called');
      },
      fetchPayment: async () => {
        throw new Error('provider should not be called');
      }
    };
    const paymentService = createPaymentService({
      paymentRepository,
      orderRepository,
      reservationRepository,
      reservationService: createInventoryReservationService(),
      outboxRepository,
      razorpayClient,
      webhookSecret: WEBHOOK_SECRET
    });
    const checkoutService = createCheckoutService({
      cartRepository,
      referenceRepository: cartReferenceRepository,
      reservationService: createInventoryReservationService(),
      orderRepository,
      paymentRepository,
      paymentService
    });

    const quote = await checkoutService.quoteCheckout(userId.toString());
    const failure = await checkoutService
      .confirmCheckout(userId.toString(), {
        deliveryAddress: {
          recipientName: 'Second Customer',
          phone: '01111111111',
          addressLine: '99 Other Street',
          city: 'Cairo'
        },
        expectedQuoteFingerprint: quote.fingerprint,
        idempotencyKey: 'checkout-key-002'
      })
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'INSUFFICIENT_INVENTORY' });

    expect(await OrderModel.countDocuments({ userId })).toBe(0);
    expect(await PaymentModel.countDocuments({ userId })).toBe(0);
    expect(await InventoryReservationModel.countDocuments({ userId })).toBe(0);
    const ingredient = await IngredientModel.findById(ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(100);
    expect(ingredient?.reservedQuantity).toBe(0);
  });
});
