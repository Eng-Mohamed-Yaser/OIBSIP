import type { Types } from 'mongoose';
import type { MeasurementUnit } from '@oibsip/shared-types';

// Approved Group 2 enums (docs/database/database-schema.md sections 1.3 and 6).
export const INGREDIENT_CATEGORIES = ['base', 'sauce', 'cheese', 'vegetable', 'meat'] as const;
export const INGREDIENT_UNITS = ['piece', 'gram', 'milliliter'] as const satisfies readonly MeasurementUnit[];
export const INVENTORY_TRANSACTION_TYPES = [
  'stock_in',
  'manual_adjustment',
  'order_deduction',
  'reservation_release',
  'correction'
] as const;

// Transaction types produced by administrative stock adjustments. order_deduction and
// reservation_release are written only by the transactional reservation commit/release path.
export const MANUAL_ADJUSTMENT_TYPES = ['stock_in', 'manual_adjustment', 'correction'] as const;

export const INVENTORY_LIST_DEFAULT_PAGE = 1;
export const INVENTORY_LIST_DEFAULT_LIMIT = 20;
export const INVENTORY_LIST_MAX_LIMIT = 100;
export const INVENTORY_REASON_MAX_LENGTH = 500;
export const INVENTORY_IDEMPOTENCY_KEY_MAX_LENGTH = 200;

export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];
export type IngredientUnit = (typeof INGREDIENT_UNITS)[number];
export type InventoryTransactionType = (typeof INVENTORY_TRANSACTION_TYPES)[number];
export type ManualAdjustmentType = (typeof MANUAL_ADJUSTMENT_TYPES)[number];

export interface LocalizedText {
  en: string;
  ar: string;
}

export interface IngredientPricing {
  unitQuantity: number;
  unit: IngredientUnit;
  price: number; // integer EGP minor units per pricing increment
}

export interface Ingredient {
  _id: Types.ObjectId;
  name: LocalizedText;
  category: IngredientCategory;
  unit: IngredientUnit;
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  pricing: IngredientPricing;
  isAvailable: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface InventoryTransaction {
  _id: Types.ObjectId;
  ingredientId: Types.ObjectId;
  type: InventoryTransactionType;
  quantity: number;
  unit: IngredientUnit;
  stockBefore: number;
  stockAfter: number;
  orderId?: Types.ObjectId;
  reservationId?: Types.ObjectId;
  reason?: string;
  performedBy: Types.ObjectId;
  idempotencyKey?: string;
  createdAt: Date;
}

export interface PaginationResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface IngredientResponse {
  id: string;
  name: LocalizedText;
  category: IngredientCategory;
  unit: IngredientUnit;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  lowStockThreshold: number;
  isLowStock: boolean;
  pricing: IngredientPricing;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IngredientListResponse {
  items: IngredientResponse[];
  pagination: PaginationResponse;
}

export interface InventoryTransactionResponse {
  id: string;
  ingredientId: string;
  type: InventoryTransactionType;
  quantity: number;
  unit: IngredientUnit;
  stockBefore: number;
  stockAfter: number;
  orderId?: string;
  reservationId?: string;
  reason?: string;
  performedBy: string;
  idempotencyKey?: string;
  createdAt: string;
}

// Stock adjustment responses always include the audit/idempotency fields required by the
// Ingredients & Inventory API contract.
export interface StockAdjustmentTransactionResponse
  extends Omit<
    InventoryTransactionResponse,
    'reason' | 'performedBy' | 'idempotencyKey' | 'orderId' | 'reservationId'
  > {
  reason: string;
  performedBy: string;
  idempotencyKey: string;
}

export interface InventoryTransactionListResponse {
  items: InventoryTransactionResponse[];
  pagination: PaginationResponse;
}

export interface StockAdjustmentResponse {
  ingredient: IngredientResponse;
  transaction: StockAdjustmentTransactionResponse;
  replayed: boolean;
}
