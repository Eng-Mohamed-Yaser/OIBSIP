import mongoose, { Types } from 'mongoose';
import { AppError } from '../shared/errors/app-error.js';
import { IngredientModel } from '../modules/inventory/models/ingredient.model.js';
import { InventoryReservationModel } from '../modules/inventory/models/inventory-reservation.model.js';
import { createInventoryReservationService } from '../modules/inventory/services/inventory-reservation.service.js';
import type { IngredientUnit } from '../modules/inventory/types/inventory.types.js';
import type { ReservationStatus } from '../modules/inventory/types/reservation.types.js';
import * as reservationRepository from '../modules/inventory/repositories/inventory-reservation.repository.js';
import { OrderModel } from '../modules/order/models/order.model.js';
import * as orderRepository from '../modules/order/repositories/order.repository.js';
import type { OrderPaymentStatus, OrderStatus } from '../modules/order/types/order.types.js';
import * as outboxRepository from '../modules/outbox/repositories/outbox.repository.js';
import { PaymentModel } from '../modules/payment/models/payment.model.js';
import * as paymentRepository from '../modules/payment/repositories/payment.repository.js';
import { createPaymentService, type PaymentService } from '../modules/payment/services/payment.service.js';
import type { ReservationExpiryPolicy } from '../modules/payment/services/payment.service.js';
import type {
  RazorpayClient,
  RazorpayOrderResponse,
  RazorpayPaymentResponse
} from '../modules/payment/services/razorpay.adapter.js';
import type { PaymentStatus } from '../modules/payment/types/payment.types.js';

export const TEST_WEBHOOK_SECRET = 'whsec_integration_secret';

export function requireTestDatabase() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not established');
  return db;
}

export async function resetBusinessCollections(): Promise<void> {
  const db = requireTestDatabase();
  const collections = [
    'categories',
    'products',
    'recipes',
    'ingredients',
    'carts',
    'orders',
    'inventoryReservations',
    'inventoryTransactions',
    'payments',
    'webhookEvents',
    'outboxEvents',
    'users'
  ];
  for (const name of collections) {
    await db.collection(name).deleteMany({});
  }
}

export interface CatalogFixture {
  userId: Types.ObjectId;
  categoryId: Types.ObjectId;
  productId: Types.ObjectId;
  recipeId: Types.ObjectId;
  ingredientId: Types.ObjectId;
  secondIngredientId: Types.ObjectId;
}

export interface SeedCatalogOptions {
  userId?: Types.ObjectId;
  productType?: 'ready_made' | 'customizable';
  basePrice?: number;
  ingredientQuantity?: number;
  ingredientUnit?: IngredientUnit;
  ingredientStock?: number;
  ingredientReserved?: number;
  ingredientPrice?: number;
  pricingUnitQuantity?: number;
  secondIngredientUnit?: IngredientUnit;
}

// Seeds the raw catalog reference collections plus the Ingredient model with the same
// `ingredients` collection used by Cart/Checkout references and inventory reservation updates.
export async function seedCatalog(options: SeedCatalogOptions = {}): Promise<CatalogFixture> {
  const db = requireTestDatabase();
  const userId = options.userId ?? new Types.ObjectId();
  const categoryId = new Types.ObjectId();
  const productId = new Types.ObjectId();
  const recipeId = new Types.ObjectId();
  const ingredientId = new Types.ObjectId();
  const secondIngredientId = new Types.ObjectId();
  const unit = options.ingredientUnit ?? 'gram';
  const quantity = options.ingredientQuantity ?? 200;
  const pricingUnitQuantity = options.pricingUnitQuantity ?? 100;
  const ingredientPrice = options.ingredientPrice ?? 500;

  await db.collection('categories').insertOne({ _id: categoryId, isActive: true });
  await db.collection('products').insertOne({
    _id: productId,
    categoryId,
    name: { en: 'Test Pizza', ar: 'بيتزا اختبار' },
    type: options.productType ?? 'customizable',
    basePrice: options.basePrice ?? 5000,
    isAvailable: true,
    activeRecipeId: recipeId
  });
  const recipeIngredients = [{ ingredientId, quantity, unit }];
  if (options.secondIngredientUnit) {
    recipeIngredients.push({
      ingredientId: secondIngredientId,
      quantity: 50,
      unit: options.secondIngredientUnit
    });
  }
  await db.collection('recipes').insertOne({
    _id: recipeId,
    productId,
    version: 1,
    ingredients: recipeIngredients,
    isActive: true
  });
  await IngredientModel.create({
    _id: ingredientId,
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    category: 'cheese',
    unit,
    lowStockThreshold: 50,
    pricing: { unitQuantity: pricingUnitQuantity, unit, price: ingredientPrice },
    isAvailable: true,
    stockQuantity: options.ingredientStock ?? 1000,
    reservedQuantity: options.ingredientReserved ?? 0
  });

  if (options.secondIngredientUnit) {
    const secondUnit = options.secondIngredientUnit;
    await IngredientModel.create({
      _id: secondIngredientId,
      name: { en: 'Olives', ar: 'زيتون' },
      category: 'vegetable',
      unit: secondUnit,
      lowStockThreshold: 10,
      pricing: { unitQuantity: 10, unit: secondUnit, price: 200 },
      isAvailable: true,
      stockQuantity: 100,
      reservedQuantity: 0
    });
  }

  return { userId, categoryId, productId, recipeId, ingredientId, secondIngredientId };
}

export interface OrderScenarioOptions {
  userId?: Types.ObjectId;
  ingredientId?: Types.ObjectId;
  ingredientQuantity?: number;
  ingredientStockQuantity?: number;
  ingredientReservedQuantity?: number;
  amount?: number;
  providerOrderId?: string;
  providerPaymentId?: string;
  paymentStatus?: PaymentStatus;
  orderStatus?: OrderStatus;
  orderPaymentStatus?: OrderPaymentStatus;
  reservationStatus?: ReservationStatus;
  expiresAt?: Date;
  paymentProviderOrderAttached?: boolean;
}

export interface OrderScenario {
  userId: Types.ObjectId;
  orderId: Types.ObjectId;
  paymentId: Types.ObjectId;
  reservationId: Types.ObjectId;
  ingredientId: Types.ObjectId;
  providerOrderId: string;
  providerPaymentId: string;
  amount: number;
  ingredientQuantity: number;
}

// Seeds an order, payment attempt, active/released reservation, and ingredient balances with
// matching quantities so release/commit ledger assertions are deterministic.
export async function seedOrderScenario(options: OrderScenarioOptions = {}): Promise<OrderScenario> {
  const userId = options.userId ?? new Types.ObjectId();
  const ingredientId = options.ingredientId ?? new Types.ObjectId();
  const ingredientQuantity = options.ingredientQuantity ?? 200;
  const amount = options.amount ?? 13000;
  const providerOrderId = options.providerOrderId ?? `order_test_${new Types.ObjectId().toString()}`;
  const providerPaymentId = options.providerPaymentId ?? `pay_test_${new Types.ObjectId().toString()}`;
  const reservationStatus = options.reservationStatus ?? 'active';
  const paymentStatus = options.paymentStatus ?? 'pending';
  const orderPaymentStatus = options.orderPaymentStatus ?? 'pending';

  if (!options.ingredientId) {
    await IngredientModel.create({
      _id: ingredientId,
      name: { en: 'Mozzarella', ar: 'موزاريلا' },
      category: 'cheese',
      unit: 'gram',
      lowStockThreshold: 50,
      pricing: { unitQuantity: 100, unit: 'gram', price: 500 },
      isAvailable: true,
      stockQuantity: options.ingredientStockQuantity ?? 1000,
      reservedQuantity:
        options.ingredientReservedQuantity ?? (reservationStatus === 'active' ? ingredientQuantity : 0)
    });
  }

  const now = new Date();
  const orderStatus = options.orderStatus ?? 'order_received';
  // Paid orders require paidAt at validation time; create in pending then transition atomically.
  const createdOrderPaymentStatus = orderPaymentStatus === 'paid' ? 'pending' : orderPaymentStatus;
  const order = await orderRepository.createOrder({
    orderNumber: `ORD-TEST-${new Types.ObjectId().toString()}`,
    userId,
    items: [
      {
        productId: new Types.ObjectId(),
        productName: { en: 'Test Pizza', ar: 'بيتزا اختبار' },
        customization: [],
        unitPrice: amount,
        quantity: 1,
        lineTotal: amount
      }
    ],
    pricing: {
      subtotal: amount,
      discount: 0,
      deliveryFee: 0,
      total: amount,
      currency: 'EGP'
    },
    deliveryAddress: {
      recipientName: 'Test Customer',
      phone: '01000000000',
      addressLine: '12 Test Street',
      city: 'Assiut'
    },
    status: orderStatus,
    paymentStatus: createdOrderPaymentStatus,
    statusHistory: [
      {
        status: orderStatus,
        changedAt: now,
        changedBy: userId,
        note: 'Order placed'
      }
    ]
  });
  if (orderPaymentStatus === 'paid') {
    await OrderModel.updateOne(
      { _id: order._id },
      { $set: { paymentStatus: 'paid', paidAt: now } }
    ).exec();
  }

  const reservation = await InventoryReservationModel.create({
    orderId: order._id,
    userId,
    ingredients: [
      {
        ingredientId,
        quantity: ingredientQuantity,
        unit: 'gram'
      }
    ],
    status: reservationStatus,
    expiresAt: options.expiresAt ?? new Date(now.getTime() + 15 * 60 * 1000),
    ...(reservationStatus === 'committed' ? { committedAt: now } : {}),
    ...(reservationStatus === 'released' || reservationStatus === 'expired' ? { releasedAt: now } : {})
  });

  // Captured payments require paidAt at validation time, so captured fixtures are created in a
  // non-terminal state first and then transitioned with paidAt/providerPaymentId in one update.
  const createdPaymentStatus = paymentStatus === 'captured' ? 'pending' : paymentStatus;
  const payment = await paymentRepository.createPayment({
    orderId: order._id,
    userId,
    provider: 'razorpay',
    amount,
    status: createdPaymentStatus,
    idempotencyKey: `test:${order._id.toString()}`,
    ...(options.paymentProviderOrderAttached === false ? {} : { providerOrderId })
  });

  if (paymentStatus === 'captured') {
    await PaymentModel.updateOne(
      { _id: payment._id },
      { $set: { status: 'captured', providerPaymentId, paidAt: now, signatureVerifiedAt: now } }
    ).exec();
  }

  return {
    userId,
    orderId: order._id,
    paymentId: payment._id,
    reservationId: reservation._id,
    ingredientId,
    providerOrderId,
    providerPaymentId,
    amount,
    ingredientQuantity
  };
}

export function buildRazorpayClient(overrides: Partial<RazorpayClient>): RazorpayClient {
  const unexpectedOrder = async (): Promise<RazorpayOrderResponse> => {
    throw new AppError(502, 'Unexpected provider createOrder call', 'PAYMENT_PROVIDER_ERROR');
  };
  const unexpectedPayment = async (): Promise<RazorpayPaymentResponse> => {
    throw new AppError(502, 'Unexpected provider fetchPayment call', 'PAYMENT_PROVIDER_ERROR');
  };
  return {
    createOrder: overrides.createOrder ?? unexpectedOrder,
    fetchPayment: overrides.fetchPayment ?? unexpectedPayment
  };
}

export interface BuildPaymentServiceOptions {
  razorpayClient?: RazorpayClient;
  webhookSecret?: string;
  reservationExpiryPolicy?: ReservationExpiryPolicy;
  now?: () => Date;
}

export function buildPaymentService(options: BuildPaymentServiceOptions = {}): PaymentService {
  return createPaymentService({
    paymentRepository,
    orderRepository,
    reservationRepository,
    reservationService: createInventoryReservationService(),
    outboxRepository,
    razorpayClient: options.razorpayClient ?? buildRazorpayClient({}),
    webhookSecret: options.webhookSecret ?? TEST_WEBHOOK_SECRET,
    ...(options.reservationExpiryPolicy === undefined
      ? {}
      : { reservationExpiryPolicy: options.reservationExpiryPolicy }),
    ...(options.now === undefined ? {} : { now: options.now })
  });
}

export async function createAdminUser(overrides: {
  role?: string;
  status?: string;
  emailVerified?: boolean;
} = {}): Promise<Types.ObjectId> {
  const userId = new Types.ObjectId();
  await requireTestDatabase()
    .collection('users')
    .insertOne({
      _id: userId,
      role: overrides.role ?? 'admin',
      status: overrides.status ?? 'active',
      emailVerified: overrides.emailVerified ?? true
    });
  return userId;
}
