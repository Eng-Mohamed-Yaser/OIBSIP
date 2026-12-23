import type { Types } from 'mongoose';
import type { IngredientCategory, IngredientUnit } from '../../inventory/types/inventory.types.js';

// Approved Group 4 order contract (docs/database/database-schema.md section 9).
export const ORDER_STATUSES = [
  'order_received',
  'in_kitchen',
  'sent_to_delivery',
  'delivered',
  'cancelled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_PAYMENT_STATUSES = [
  'pending',
  'processing',
  'paid',
  'failed',
  'refunded'
] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const ORDER_CURRENCY = 'EGP';
export const ORDER_LIST_DEFAULT_PAGE = 1;
export const ORDER_LIST_DEFAULT_LIMIT = 20;
export const ORDER_LIST_MAX_LIMIT = 100;

export interface OrderItemCustomizationSnapshot {
  ingredientId: Types.ObjectId;
  name: {
    en: string;
    ar: string;
  };
  category: IngredientCategory;
  quantity: number;
  unit: IngredientUnit;
  unitPrice: number; // integer EGP minor units
}

export interface OrderItemSnapshot {
  productId: Types.ObjectId;
  recipeId?: Types.ObjectId;
  recipeVersion?: number;
  productName: {
    en: string;
    ar: string;
  };
  customization: OrderItemCustomizationSnapshot[];
  unitPrice: number; // integer EGP minor units
  quantity: number;
  lineTotal: number; // integer EGP minor units
}

export interface OrderPricing {
  subtotal: number;
  discount: number;
  deliveryFee: number;
  total: number;
  currency: typeof ORDER_CURRENCY;
}

export interface OrderDeliveryAddress {
  recipientName: string;
  phone: string;
  addressLine: string;
  city: string;
  additionalDetails?: string;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  changedAt: Date;
  changedBy?: Types.ObjectId;
  note?: string;
}

export interface Order {
  _id: Types.ObjectId;
  orderNumber: string;
  userId: Types.ObjectId;
  items: OrderItemSnapshot[];
  pricing: OrderPricing;
  deliveryAddress: OrderDeliveryAddress;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  statusHistory: OrderStatusHistoryEntry[];
  paidAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderPaginationResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface OrderResponse {
  id: string;
  orderNumber: string;
  userId: string;
  items: Array<{
    productId: string;
    recipeId?: string;
    recipeVersion?: number;
    productName: { en: string; ar: string };
    customization: Array<{
      ingredientId: string;
      name: { en: string; ar: string };
      category: IngredientCategory;
      quantity: number;
      unit: IngredientUnit;
      unitPrice: number;
    }>;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  pricing: OrderPricing;
  deliveryAddress: OrderDeliveryAddress;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  statusHistory: Array<{
    status: OrderStatus;
    changedAt: string;
    changedBy?: string;
    note?: string;
  }>;
  paidAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderListResponse {
  items: OrderResponse[];
  pagination: OrderPaginationResponse;
}
