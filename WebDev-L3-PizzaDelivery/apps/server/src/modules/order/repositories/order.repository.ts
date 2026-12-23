import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { OrderModel, type OrderDocument } from '../models/order.model.js';
import type {
  Order,
  OrderPaymentStatus,
  OrderStatus,
  OrderStatusHistoryEntry
} from '../types/order.types.js';

export interface OrderCreateData {
  orderNumber: string;
  userId: Types.ObjectId;
  items: Order['items'];
  pricing: Order['pricing'];
  deliveryAddress: Order['deliveryAddress'];
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  statusHistory: OrderStatusHistoryEntry[];
}

export interface OrderListFilter {
  userId?: Types.ObjectId | undefined;
  status?: OrderStatus | undefined;
  paymentStatus?: OrderPaymentStatus | undefined;
}

export interface OrderListOptions {
  page: number;
  limit: number;
}

export interface OrderListResult {
  items: OrderDocument[];
  total: number;
}

export async function createOrder(
  input: OrderCreateData,
  session?: ClientSession
): Promise<OrderDocument> {
  try {
    const [created] = await OrderModel.create([input], session ? { session } : {});
    if (!created) throw new Error('Order creation returned no document');
    return created;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Order number already exists', 'ORDER_NUMBER_CONFLICT');
    }
    throw error;
  }
}

export async function findOrderById(
  orderId: Types.ObjectId,
  session?: ClientSession
): Promise<OrderDocument | null> {
  const query = OrderModel.findById(orderId);
  if (session) query.session(session);
  return query.exec();
}

export async function findOrderByIdForUser(
  orderId: Types.ObjectId,
  userId: Types.ObjectId,
  session?: ClientSession
): Promise<OrderDocument | null> {
  const query = OrderModel.findOne({ _id: orderId, userId });
  if (session) query.session(session);
  return query.exec();
}

export async function listOrders(
  filter: OrderListFilter,
  options: OrderListOptions
): Promise<OrderListResult> {
  const query: Record<string, unknown> = {};
  if (filter.userId !== undefined) query.userId = filter.userId;
  if (filter.status !== undefined) query.status = filter.status;
  if (filter.paymentStatus !== undefined) query.paymentStatus = filter.paymentStatus;

  const skip = (options.page - 1) * options.limit;
  const [items, total] = await Promise.all([
    OrderModel.find(query)
      .sort({ createdAt: -1, _id: 1 })
      .skip(skip)
      .limit(options.limit)
      .exec(),
    OrderModel.countDocuments(query).exec()
  ]);
  return { items, total };
}

export async function updateOrderStatusAtomically(
  orderId: Types.ObjectId,
  expectedStatus: OrderStatus,
  nextStatus: OrderStatus,
  historyEntry: OrderStatusHistoryEntry,
  timestamps: { deliveredAt?: Date | undefined; cancelledAt?: Date | undefined } = {},
  session?: ClientSession
): Promise<OrderDocument | null> {
  const set: Record<string, unknown> = { status: nextStatus };
  if (timestamps.deliveredAt !== undefined) set.deliveredAt = timestamps.deliveredAt;
  if (timestamps.cancelledAt !== undefined) set.cancelledAt = timestamps.cancelledAt;
  const query = OrderModel.findOneAndUpdate(
    { _id: orderId, status: expectedStatus },
    { $set: set, $push: { statusHistory: historyEntry } },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
  return query.exec();
}

export async function updateOrderPaymentStatusAtomically(
  orderId: Types.ObjectId,
  expectedStatus: OrderPaymentStatus,
  nextStatus: OrderPaymentStatus,
  updates: { paidAt?: Date | undefined } = {},
  session?: ClientSession
): Promise<OrderDocument | null> {
  const set: Record<string, unknown> = { paymentStatus: nextStatus };
  if (updates.paidAt !== undefined) set.paidAt = updates.paidAt;
  const query = OrderModel.findOneAndUpdate(
    { _id: orderId, paymentStatus: expectedStatus },
    { $set: set },
    { returnDocument: 'after', runValidators: true, ...(session ? { session } : {}) }
  );
  return query.exec();
}
