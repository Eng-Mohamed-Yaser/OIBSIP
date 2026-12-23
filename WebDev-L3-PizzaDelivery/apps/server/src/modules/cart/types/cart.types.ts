import type { Types } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';
import type { IngredientUnit } from '../../inventory/types/inventory.types.js';

// Approved Group 3 collection contract (docs/database/database-schema.md section 8).
export const CART_CURRENCY = 'EGP';
export const CART_MAX_MUTATION_ATTEMPTS = 4;

export interface CartPricingSnapshot {
  unitQuantity: number;
  unit: IngredientUnit;
  price: number; // integer EGP minor units per pricing increment
}

export interface CartIngredientSelection {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: IngredientUnit;
  pricingSnapshot: CartPricingSnapshot;
  additionalPrice: number; // integer EGP minor units
  replacesIngredientId?: Types.ObjectId;
}

export interface CartItemCustomization {
  removedIngredientIds: Types.ObjectId[];
  addedIngredients: CartIngredientSelection[];
}

export interface CartItem {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  productType: ProductType;
  recipeId: Types.ObjectId;
  recipeVersion: number;
  quantity: number;
  customization?: CartItemCustomization;
  unitPrice: number;
  lineTotal: number;
  addedAt: Date;
  updatedAt: Date;
}

export interface Cart {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  items: CartItem[];
  currency: typeof CART_CURRENCY;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CartIngredientRequirement {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: IngredientUnit;
}

export interface CartSummaryPricing {
  subtotal: number;
  itemCount: number;
  currency: typeof CART_CURRENCY;
}

export interface CartResponse {
  id: string;
  userId: string;
  items: Array<{
    id: string;
    productId: string;
    productType: ProductType;
    recipeId: string;
    recipeVersion: number;
    quantity: number;
    customization?: {
      removedIngredientIds: string[];
      addedIngredients: Array<{
        ingredientId: string;
        quantity: number;
        unit: IngredientUnit;
        pricingSnapshot: CartPricingSnapshot;
        additionalPrice: number;
        replacesIngredientId?: string;
      }>;
    };
    unitPrice: number;
    lineTotal: number;
    addedAt: string;
    updatedAt: string;
  }>;
  currency: typeof CART_CURRENCY;
  version: number;
  pricing: CartSummaryPricing;
  createdAt: string;
  updatedAt: string;
}
