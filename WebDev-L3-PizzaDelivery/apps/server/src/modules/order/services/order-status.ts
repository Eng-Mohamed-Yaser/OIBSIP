import type { OrderPaymentStatus, OrderStatus } from '../types/order.types.js';

// Approved customer order lifecycle from requirement.md FR-08:
// Order Received -> In Kitchen -> Sent to Delivery -> Delivered.
// Cancellation/refund transitions are not approved (business-rules.md section 8), so the
// `cancelled` schema state is defined but unreachable through this implementation.
export const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  order_received: ['in_kitchen'],
  in_kitchen: ['sent_to_delivery'],
  sent_to_delivery: ['delivered'],
  delivered: [],
  cancelled: []
};

export function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    value === 'order_received' ||
    value === 'in_kitchen' ||
    value === 'sent_to_delivery' ||
    value === 'delivered' ||
    value === 'cancelled'
  );
}

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

// Order payment status transitions used by trusted payment workflows. Refund transitions are
// defined in the schema but intentionally have no automatic transition from this phase.
export const ORDER_PAYMENT_STATUS_TRANSITIONS: Readonly<
  Record<OrderPaymentStatus, readonly OrderPaymentStatus[]>
> = {
  pending: ['processing', 'paid', 'failed'],
  processing: ['paid', 'failed'],
  failed: ['processing', 'paid'],
  paid: ['refunded'],
  refunded: []
};

export function canTransitionOrderPaymentStatus(
  from: OrderPaymentStatus,
  to: OrderPaymentStatus
): boolean {
  return ORDER_PAYMENT_STATUS_TRANSITIONS[from].includes(to);
}

export interface OrderPaymentStatusMapping {
  orderPaymentStatus: OrderPaymentStatus;
  paidAt?: Date;
}

// Maps an approved payment attempt status (payments.status) to the separate order payment
// status. Exact mapping semantics for cancellation/refund remain an owner decision; this
// conservative mapping treats cancelled attempts as failed for the current order.
export function mapPaymentStatusToOrderPaymentStatus(
  paymentStatus: 'created' | 'pending' | 'authorized' | 'captured' | 'failed' | 'cancelled' | 'refunded',
  now: Date = new Date()
): OrderPaymentStatusMapping {
  if (paymentStatus === 'captured') {
    return { orderPaymentStatus: 'paid', paidAt: now };
  }
  if (paymentStatus === 'failed' || paymentStatus === 'cancelled') {
    return { orderPaymentStatus: 'failed' };
  }
  if (paymentStatus === 'refunded') {
    return { orderPaymentStatus: 'refunded' };
  }
  if (paymentStatus === 'created') {
    return { orderPaymentStatus: 'pending' };
  }
  return { orderPaymentStatus: 'processing' };
}
