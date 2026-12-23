import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as orderRepository from '../repositories/order.repository.js';
import * as orderReferenceRepository from '../repositories/order-reference.repository.js';
import * as outboxRepository from '../../outbox/repositories/outbox.repository.js';
import { canTransitionOrderStatus, isOrderStatus } from './order-status.js';
import {
  adminOrderListQuerySchema,
  customerOrderListQuerySchema,
  deliveryAddressInputSchema,
  orderObjectIdSchema,
  orderStatusUpdateInputSchema
} from '../validators/order.schemas.js';
import type { OrderDocument } from '../models/order.model.js';
import type { OrderListResponse, OrderResponse } from '../types/order.types.js';

export interface OrderServiceDependencies {
  orderRepository: Pick<
    typeof orderRepository,
    | 'findOrderById'
    | 'findOrderByIdForUser'
    | 'listOrders'
    | 'updateOrderStatusAtomically'
  >;
  referenceRepository: Pick<typeof orderReferenceRepository, 'isAuthorizedAdmin'>;
  outboxRepository: Pick<typeof outboxRepository, 'createOutboxEvent'>;
}

const defaultDependencies: OrderServiceDependencies = {
  orderRepository,
  referenceRepository: orderReferenceRepository,
  outboxRepository
};

// C2: only these two order status transitions produce customer status emails. Delivered,
// cancellation, and any other transition must not emit a notification event.
export function isNotifiableOrderStatusTransition(fromStatus: string, toStatus: string): boolean {
  return (
    (fromStatus === 'order_received' && toStatus === 'in_kitchen') ||
    (fromStatus === 'in_kitchen' && toStatus === 'sent_to_delivery')
  );
}

function parseOrderId(raw: string): Types.ObjectId {
  return new Types.ObjectId(orderObjectIdSchema.parse(raw));
}

function parseUserId(raw: string): Types.ObjectId {
  return new Types.ObjectId(orderObjectIdSchema.parse(raw));
}

function pagination(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: total === 0 ? 0 : Math.ceil(total / limit) };
}

export function toOrderResponse(document: OrderDocument): OrderResponse {
  return {
    id: document._id.toString(),
    orderNumber: document.orderNumber,
    userId: document.userId.toString(),
    items: document.items.map((item) => ({
      productId: item.productId.toString(),
      ...(item.recipeId == null ? {} : { recipeId: item.recipeId.toString() }),
      ...(item.recipeVersion == null ? {} : { recipeVersion: item.recipeVersion }),
      productName: { en: item.productName.en, ar: item.productName.ar },
      customization: item.customization.map((entry) => ({
        ingredientId: entry.ingredientId.toString(),
        name: { en: entry.name.en, ar: entry.name.ar },
        category: entry.category,
        quantity: entry.quantity,
        unit: entry.unit,
        unitPrice: entry.unitPrice
      })),
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal
    })),
    pricing: {
      subtotal: document.pricing.subtotal,
      discount: document.pricing.discount,
      deliveryFee: document.pricing.deliveryFee,
      total: document.pricing.total,
      currency: document.pricing.currency
    },
    deliveryAddress: {
      recipientName: document.deliveryAddress.recipientName,
      phone: document.deliveryAddress.phone,
      addressLine: document.deliveryAddress.addressLine,
      city: document.deliveryAddress.city,
      ...(document.deliveryAddress.additionalDetails === undefined
        ? {}
        : { additionalDetails: document.deliveryAddress.additionalDetails })
    },
    status: document.status,
    paymentStatus: document.paymentStatus,
    statusHistory: document.statusHistory.map((entry) => ({
      status: entry.status,
      changedAt: entry.changedAt.toISOString(),
      ...(entry.changedBy == null ? {} : { changedBy: entry.changedBy.toString() }),
      ...(entry.note === undefined ? {} : { note: entry.note })
    })),
    ...(document.paidAt == null ? {} : { paidAt: document.paidAt.toISOString() }),
    ...(document.deliveredAt == null ? {} : { deliveredAt: document.deliveredAt.toISOString() }),
    ...(document.cancelledAt == null ? {} : { cancelledAt: document.cancelledAt.toISOString() }),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

export { deliveryAddressInputSchema };

export class OrderService {
  constructor(private readonly dependencies: OrderServiceDependencies = defaultDependencies) {}

  private async requireAdmin(actorId: Types.ObjectId): Promise<void> {
    const authorized = await this.dependencies.referenceRepository.isAuthorizedAdmin(actorId);
    if (!authorized) {
      throw new AppError(403, 'Authorized admin account required', 'ORDER_ACTOR_NOT_AUTHORIZED');
    }
  }

  // Ownership is enforced in the persistence query (findOrderByIdForUser), not by fetching an
  // order and comparing afterwards. The 404 mapping for non-owner identifiers follows the
  // recorded recommendation in authorization.md section 9 pending owner approval.
  async getCustomerOrder(rawUserId: string, rawOrderId: string): Promise<OrderResponse> {
    const userId = parseUserId(rawUserId);
    const orderId = parseOrderId(rawOrderId);
    const order = await this.dependencies.orderRepository.findOrderByIdForUser(orderId, userId);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    return toOrderResponse(order);
  }

  async listCustomerOrders(
    rawUserId: string,
    rawQuery: unknown = {}
  ): Promise<OrderListResponse> {
    const userId = parseUserId(rawUserId);
    const query = customerOrderListQuerySchema.parse(rawQuery);
    const result = await this.dependencies.orderRepository.listOrders(
      { userId },
      { page: query.page, limit: query.limit }
    );
    return {
      items: result.items.map(toOrderResponse),
      pagination: pagination(query.page, query.limit, result.total)
    };
  }

  async getOrderForAdmin(rawActorId: string, rawOrderId: string): Promise<OrderResponse> {
    const actorId = parseUserId(rawActorId);
    await this.requireAdmin(actorId);
    const orderId = parseOrderId(rawOrderId);
    const order = await this.dependencies.orderRepository.findOrderById(orderId);
    if (!order) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
    return toOrderResponse(order);
  }

  async listOrdersForAdmin(
    rawActorId: string,
    rawQuery: unknown = {}
  ): Promise<OrderListResponse> {
    const actorId = parseUserId(rawActorId);
    await this.requireAdmin(actorId);
    const query = adminOrderListQuerySchema.parse(rawQuery);
    const result = await this.dependencies.orderRepository.listOrders(
      {
        ...(query.userId === undefined ? {} : { userId: new Types.ObjectId(query.userId) }),
        ...(query.status === undefined ? {} : { status: query.status }),
        ...(query.paymentStatus === undefined ? {} : { paymentStatus: query.paymentStatus })
      },
      { page: query.page, limit: query.limit }
    );
    return {
      items: result.items.map(toOrderResponse),
      pagination: pagination(query.page, query.limit, result.total)
    };
  }

  async updateOrderStatus(
    rawActorId: string,
    rawOrderId: string,
    rawInput: unknown
  ): Promise<OrderResponse> {
    const actorId = parseUserId(rawActorId);
    await this.requireAdmin(actorId);
    const orderId = parseOrderId(rawOrderId);
    const input = orderStatusUpdateInputSchema.parse(rawInput);

    const session = await mongoose.startSession();
    let updatedOrder: OrderDocument | null = null;
    try {
      await session.withTransaction(async () => {
        const existing = await this.dependencies.orderRepository.findOrderById(orderId, session);
        if (!existing) throw new AppError(404, 'Order not found', 'ORDER_NOT_FOUND');
        if (!isOrderStatus(existing.status) || !isOrderStatus(input.status)) {
          throw new AppError(
            409,
            'Invalid order status transition',
            'INVALID_ORDER_STATUS_TRANSITION'
          );
        }
        if (!canTransitionOrderStatus(existing.status, input.status)) {
          throw new AppError(
            409,
            `Order status cannot transition from ${existing.status} to ${input.status}`,
            'INVALID_ORDER_STATUS_TRANSITION'
          );
        }
        const changedAt = new Date();
        const updated = await this.dependencies.orderRepository.updateOrderStatusAtomically(
          existing._id,
          existing.status,
          input.status,
          {
            status: input.status,
            changedAt,
            changedBy: actorId,
            ...(input.note === undefined ? {} : { note: input.note })
          },
          input.status === 'delivered' ? { deliveredAt: changedAt } : {},
          session
        );
        if (!updated) {
          throw new AppError(
            409,
            'Order status changed concurrently; retry the operation',
            'ORDER_STATUS_CONFLICT'
          );
        }
        if (isNotifiableOrderStatusTransition(existing.status, input.status)) {
          await this.dependencies.outboxRepository.createOutboxEvent(
            {
              eventType: 'order.status_changed',
              aggregateType: 'order',
              aggregateId: existing._id,
              payload: {
                orderId: existing._id.toString(),
                fromStatus: existing.status,
                toStatus: input.status
              }
            },
            session
          );
        }
        updatedOrder = updated;
      });
    } finally {
      await session.endSession();
    }
    if (!updatedOrder) throw new Error('Order status update transaction produced no result');
    return toOrderResponse(updatedOrder);
  }
}

export function createOrderService(
  dependencies: OrderServiceDependencies = defaultDependencies
): OrderService {
  return new OrderService(dependencies);
}
