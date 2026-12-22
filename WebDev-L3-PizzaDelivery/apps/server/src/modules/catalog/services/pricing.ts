import type { DiscountConfig } from '../types/catalog.types.js';

export function isDiscountEffective(
  discount: DiscountConfig | undefined | null,
  now: Date = new Date()
): discount is DiscountConfig {
  if (!discount || !discount.isActive) return false;
  if (discount.startsAt && now < discount.startsAt) return false;
  if (discount.endsAt && now > discount.endsAt) return false;
  return true;
}

// All money values are integer EGP minor units. Percentage discounts round to the nearest minor
// unit; fixed discounts subtract an integer minor-unit amount. Flags never influence price.
export function computeEffectivePrice(
  basePrice: number,
  discount: DiscountConfig | undefined | null,
  now: Date = new Date()
): number {
  if (!isDiscountEffective(discount, now)) return basePrice;
  if (discount.type === 'percentage') {
    return Math.round(basePrice * (1 - discount.value / 100));
  }
  return basePrice - discount.value;
}

// Cross-field discount validation shared by product create/update and model-level validation.
// Returns an error message when invalid, or null when valid.
export function validateDiscountConfig(
  discount: DiscountConfig,
  basePrice: number
): string | null {
  if (!Number.isInteger(discount.value) || discount.value < 1) {
    return 'Discount value must be a positive integer';
  }
  if (discount.type === 'percentage' && discount.value > 100) {
    return 'Percentage discount value must be between 1 and 100';
  }
  if (discount.type === 'fixed' && discount.value >= basePrice) {
    return 'Fixed discount value must be less than basePrice';
  }
  if (discount.startsAt && discount.endsAt && discount.endsAt <= discount.startsAt) {
    return 'Discount endsAt must be later than startsAt';
  }
  return null;
}
