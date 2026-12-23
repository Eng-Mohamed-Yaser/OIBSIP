// Cart module domain and persistence (approved Group 3 database contract).
// The Cart HTTP API contract is Pending Owner Approval (docs/api/api-contract.md section 7);
// no routes are mounted for this module.
export { CartModel, cartSchema, cartItemSchema } from './models/cart.model.js';
export type { CartDocument } from './models/cart.model.js';
export { createCartService, CartService } from './services/cart.service.js';
export type { CartServiceDependencies } from './services/cart.service.js';
export {
  computeIngredientAdditionalPrice,
  priceCartItem,
  computeRequiredIngredientQuantities
} from './services/cart-pricing.js';
export type { PricedCartItem, PriceCartItemInput, RawCartCustomization } from './services/cart-pricing.js';
export { canonicalCartItemKey, canonicalizeCustomization } from './services/cart-canonical.js';
export * as cartRepository from './repositories/cart.repository.js';
export * as cartReferenceRepository from './repositories/cart-reference.repository.js';
export { CART_CURRENCY } from './types/cart.types.js';
export type {
  Cart,
  CartIngredientRequirement,
  CartIngredientSelection,
  CartItem,
  CartItemCustomization,
  CartPricingSnapshot,
  CartResponse
} from './types/cart.types.js';
export type {
  CartItemAddInput,
  CartItemQuantityUpdateInput,
  CartItemRemoveInput
} from './validators/cart.schemas.js';
