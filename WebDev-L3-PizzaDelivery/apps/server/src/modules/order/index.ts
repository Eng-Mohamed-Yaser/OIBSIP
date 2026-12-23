// Order module domain and persistence (approved Group 4 database contract).
// The Orders HTTP API contract is Pending Owner Approval (docs/api/api-contract.md section 7);
// no routes are mounted for this module.
export { OrderModel, orderSchema } from './models/order.model.js';
export type { OrderDocument } from './models/order.model.js';
export { createOrderService, OrderService, toOrderResponse } from './services/order.service.js';
export type { OrderServiceDependencies } from './services/order.service.js';
export { generateOrderNumber } from './services/order-number.js';
export {
  ORDER_STATUS_TRANSITIONS,
  ORDER_PAYMENT_STATUS_TRANSITIONS,
  canTransitionOrderStatus,
  canTransitionOrderPaymentStatus,
  isOrderStatus,
  mapPaymentStatusToOrderPaymentStatus
} from './services/order-status.js';
export * as orderRepository from './repositories/order.repository.js';
export * as orderReferenceRepository from './repositories/order-reference.repository.js';
export { deliveryAddressInputSchema } from './validators/order.schemas.js';
export { ORDER_CURRENCY } from './types/order.types.js';
export type {
  Order,
  OrderDeliveryAddress,
  OrderItemCustomizationSnapshot,
  OrderItemSnapshot,
  OrderListResponse,
  OrderPaymentStatus,
  OrderPricing,
  OrderResponse,
  OrderStatus,
  OrderStatusHistoryEntry
} from './types/order.types.js';
export type {
  AdminOrderListQuery,
  CustomerOrderListQuery,
  DeliveryAddressInput,
  OrderStatusUpdateInput
} from './validators/order.schemas.js';
