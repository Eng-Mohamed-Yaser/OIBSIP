// Checkout orchestration domain (FR-06, FR-07, FR-14; database-design.md §8.1-8.3).
// The Cart/Orders/Payments HTTP API contract is Pending Owner Approval
// (docs/api/api-contract.md section 7); no routes are mounted for this module.
export { CheckoutService, createCheckoutService } from './services/checkout.service.js';
export type { CheckoutServiceDependencies } from './services/checkout.service.js';
export { checkoutConfirmInputSchema, checkoutUserIdSchema } from './validators/checkout.schemas.js';
export type { CheckoutConfirmInput } from './validators/checkout.schemas.js';
export {
  CHECKOUT_DEFAULT_DELIVERY_FEE_MINOR_UNITS,
  CHECKOUT_DEFAULT_RESERVATION_TTL_MINUTES,
  CHECKOUT_QUOTE_VERSION
} from './types/checkout.types.js';
export type {
  CheckoutQuote,
  CheckoutQuoteItem,
  CheckoutQuoteItemCustomization,
  CheckoutResult
} from './types/checkout.types.js';
