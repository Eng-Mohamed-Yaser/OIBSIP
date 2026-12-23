import type { Types } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';
import type {
  CartIngredientSelection,
  CartItem,
  CartItemCustomization
} from '../types/cart.types.js';

type CanonicalCartItemInput = Pick<
  CartItem,
  'productId' | 'recipeId' | 'recipeVersion' | 'customization'
>;

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function selectionSortKey(selection: CartIngredientSelection): string {
  return [
    selection.ingredientId.toString(),
    selection.replacesIngredientId === undefined ? '' : selection.replacesIngredientId.toString(),
    selection.quantity.toString(),
    selection.unit
  ].join('|');
}

// Canonicalizes identifier-based customization arrays so input array order alone never changes
// item identity. Pricing snapshots are deliberately excluded: they are cached Backend values,
// not part of the configuration identity defined by the approved schema.
export function canonicalizeCustomization(
  customization: CartItemCustomization | undefined
): CartItemCustomization | undefined {
  if (!customization) return undefined;
  const removedIngredientIds = [...customization.removedIngredientIds].sort((left, right) =>
    compareStrings(left.toString(), right.toString())
  );
  const addedIngredients = [...customization.addedIngredients].sort((left, right) =>
    compareStrings(selectionSortKey(left), selectionSortKey(right))
  );
  if (removedIngredientIds.length === 0 && addedIngredients.length === 0) return undefined;
  return { removedIngredientIds, addedIngredients };
}

export function canonicalCartItemKey(item: CanonicalCartItemInput): string {
  const customization = canonicalizeCustomization(item.customization);
  return JSON.stringify([
    item.productId.toString(),
    item.recipeId.toString(),
    item.recipeVersion,
    (customization?.removedIngredientIds ?? []).map((id) => id.toString()),
    (customization?.addedIngredients ?? []).map((selection) => [
      selection.ingredientId.toString(),
      selection.quantity,
      selection.unit,
      selection.replacesIngredientId === undefined
        ? null
        : selection.replacesIngredientId.toString()
    ])
  ]);
}

export interface CartItemIdentity {
  productId: Types.ObjectId;
  productType: ProductType;
  recipeId: Types.ObjectId;
  recipeVersion: number;
  customization?: CartItemCustomization | undefined;
}
