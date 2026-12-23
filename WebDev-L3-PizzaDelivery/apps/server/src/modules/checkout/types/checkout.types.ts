import type { OrderPricing, OrderResponse } from '../../order/types/order.types.js';
import type { IngredientCategory, IngredientUnit } from '../../inventory/types/inventory.types.js';

export const CHECKOUT_DEFAULT_DELIVERY_FEE_MINOR_UNITS = 0;
export const CHECKOUT_DEFAULT_RESERVATION_TTL_MINUTES = 15;
export const CHECKOUT_QUOTE_VERSION = 1;

export interface CheckoutQuoteItemCustomization {
  ingredientId: string;
  name: { en: string; ar: string };
  category: IngredientCategory;
  quantity: number;
  unit: IngredientUnit;
  /** Add-on charge for this selected quantity in EGP minor units (approved snapshot gap). */
  unitPrice: number;
  replacesIngredientId?: string;
}

export interface CheckoutQuoteItem {
  productId: string;
  recipeId: string;
  recipeVersion: number;
  productName: { en: string; ar: string };
  quantity: number;
  removedIngredientIds: string[];
  customization: CheckoutQuoteItemCustomization[];
  unitPrice: number;
  lineTotal: number;
}

export interface CheckoutQuote {
  version: typeof CHECKOUT_QUOTE_VERSION;
  items: CheckoutQuoteItem[];
  pricing: OrderPricing;
  fingerprint: string;
}

export interface CheckoutResult {
  order: OrderResponse;
  paymentId: string;
  providerOrderId?: string;
  quote?: CheckoutQuote;
}
