import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { computeEffectivePrice } from '../../catalog/services/pricing.js';
import type {
  ProductReferenceRecord,
  IngredientReferenceRecord,
  RecipeReferenceRecord
} from '../repositories/cart-reference.repository.js';
import { INGREDIENT_UNITS, type IngredientUnit } from '../../inventory/types/inventory.types.js';
import type {
  CartIngredientRequirement,
  CartIngredientSelection,
  CartItemCustomization,
  CartPricingSnapshot
} from '../types/cart.types.js';

export interface RawCartCustomization {
  removedIngredientIds: string[];
  addedIngredients: Array<{
    ingredientId: string;
    quantity: number;
    unit: IngredientUnit;
    replacesIngredientId?: string | undefined;
  }>;
}

export interface PriceCartItemInput {
  product: ProductReferenceRecord;
  recipe: RecipeReferenceRecord;
  ingredients: ReadonlyMap<string, IngredientReferenceRecord>;
  quantity: number;
  customization?: RawCartCustomization | undefined;
  now?: Date | undefined;
}

export interface PricedCartItem {
  productType: ProductReferenceRecord['type'];
  unitPrice: number;
  lineTotal: number;
  customization?: CartItemCustomization | undefined;
}

function isIngredientUnit(value: unknown): value is IngredientUnit {
  return typeof value === 'string' && (INGREDIENT_UNITS as readonly string[]).includes(value);
}

function assertSafeMoney(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(400, `${label} exceeds supported integer minor-unit range`, 'INVALID_PRICE');
  }
  return value === 0 ? 0 : value;
}

// Converts a selected ingredient quantity into integer EGP minor units using the current
// Backend pricing configuration. The formula is rounding-to-nearest minor unit; the exact
// rounding policy remains a recorded owner decision (business-rules.md section 8).
export function computeIngredientAdditionalPrice(
  quantity: number,
  pricing: CartPricingSnapshot
): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new AppError(400, 'Ingredient quantity must be a positive finite number', 'INVALID_CUSTOMIZATION');
  }
  if (!Number.isFinite(pricing.unitQuantity) || pricing.unitQuantity <= 0) {
    throw new AppError(400, 'Ingredient pricing unitQuantity must be positive', 'INVALID_CUSTOMIZATION');
  }
  if (!Number.isInteger(pricing.price) || pricing.price < 0) {
    throw new AppError(
      400,
      'Ingredient price must be a non-negative integer in EGP minor units',
      'INVALID_PRICE'
    );
  }
  const computed = Math.round((quantity * pricing.price) / pricing.unitQuantity);
  return assertSafeMoney(computed, 'Ingredient additional price');
}

function isEmptyCustomization(customization: RawCartCustomization): boolean {
  return (
    customization.removedIngredientIds.length === 0 && customization.addedIngredients.length === 0
  );
}

export function priceCartItem(input: PriceCartItemInput): PricedCartItem {
  const { product, recipe, ingredients, quantity } = input;
  if (!product.isAvailable) {
    throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
  }
  if (!product.activeRecipeId || !product.activeRecipeId.equals(recipe._id)) {
    throw new AppError(
      409,
      'Product recipe is no longer the active recipe; refresh the cart item',
      'CART_ITEM_STALE'
    );
  }
  if (!recipe.productId.equals(product._id)) {
    throw new AppError(409, 'Recipe does not match the selected product', 'CART_ITEM_STALE');
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError(400, 'Quantity must be a positive integer', 'INVALID_QUANTITY');
  }

  const rawCustomization = input.customization;
  if (product.type === 'ready_made') {
    if (rawCustomization && !isEmptyCustomization(rawCustomization)) {
      throw new AppError(
        400,
        'Ready-made products cannot contain custom selections',
        'CUSTOMIZATION_NOT_ALLOWED'
      );
    }
  }

  let customization: CartItemCustomization | undefined;
  if (product.type === 'customizable' && rawCustomization && !isEmptyCustomization(rawCustomization)) {
    const recipeIngredientIds = new Map<string, RecipeReferenceRecord['ingredients'][number]>();
    for (const line of recipe.ingredients) {
      recipeIngredientIds.set(line.ingredientId.toString(), line);
    }

    const removedSet = new Set<string>();
    const removedIngredientIds: Types.ObjectId[] = [];
    for (const rawId of rawCustomization.removedIngredientIds) {
      if (!Types.ObjectId.isValid(rawId)) {
        throw new AppError(400, 'Invalid removed ingredient identifier', 'INVALID_CUSTOMIZATION');
      }
      const key = new Types.ObjectId(rawId).toString();
      if (removedSet.has(key)) {
        throw new AppError(
          400,
          'removedIngredientIds must not contain duplicates',
          'INVALID_CUSTOMIZATION'
        );
      }
      if (!recipeIngredientIds.has(key)) {
        throw new AppError(
          400,
          'Removed ingredient must exist in the item recipe',
          'INVALID_CUSTOMIZATION'
        );
      }
      const recipeLine = recipeIngredientIds.get(key);
      const ingredient = ingredients.get(key);
      if (recipeLine && ingredient && recipeLine.unit !== ingredient.unit) {
        throw new AppError(
          409,
          'Recipe ingredient unit does not match the ingredient unit',
          'RECIPE_INGREDIENT_UNIT_MISMATCH'
        );
      }
      removedSet.add(key);
      removedIngredientIds.push(new Types.ObjectId(key));
    }

    const addedIngredients: CartIngredientSelection[] = [];
    for (const rawSelection of rawCustomization.addedIngredients) {
      if (!Types.ObjectId.isValid(rawSelection.ingredientId)) {
        throw new AppError(400, 'Invalid added ingredient identifier', 'INVALID_CUSTOMIZATION');
      }
      if (!Number.isFinite(rawSelection.quantity) || rawSelection.quantity <= 0) {
        throw new AppError(
          400,
          'Added ingredient quantity must be a positive finite number',
          'INVALID_CUSTOMIZATION'
        );
      }
      if (!isIngredientUnit(rawSelection.unit)) {
        throw new AppError(400, 'Invalid ingredient unit', 'INVALID_CUSTOMIZATION');
      }
      const ingredientKey = new Types.ObjectId(rawSelection.ingredientId).toString();
      const ingredient = ingredients.get(ingredientKey);
      if (!ingredient) {
        throw new AppError(404, 'Selected ingredient not found', 'INGREDIENT_NOT_FOUND');
      }
      if (!ingredient.isAvailable) {
        throw new AppError(
          409,
          'Selected ingredient is not available',
          'INGREDIENT_UNAVAILABLE'
        );
      }
      if (ingredient.unit !== rawSelection.unit) {
        throw new AppError(
          400,
          'Selected ingredient unit must match the ingredient unit',
          'INVALID_CUSTOMIZATION'
        );
      }
      if (ingredient.pricing.unit !== ingredient.unit) {
        throw new AppError(
          400,
          'Ingredient pricing unit must match the ingredient unit',
          'INVALID_CUSTOMIZATION'
        );
      }

      let replacesIngredientId: Types.ObjectId | undefined;
      if (rawSelection.replacesIngredientId !== undefined) {
        if (!Types.ObjectId.isValid(rawSelection.replacesIngredientId)) {
          throw new AppError(400, 'Invalid replacement ingredient identifier', 'INVALID_CUSTOMIZATION');
        }
        const replacedKey = new Types.ObjectId(rawSelection.replacesIngredientId).toString();
        if (!removedSet.has(replacedKey)) {
          throw new AppError(
            400,
            'A replacement ingredient must also appear in removedIngredientIds',
            'INVALID_CUSTOMIZATION'
          );
        }
        replacesIngredientId = new Types.ObjectId(replacedKey);
      }

      const pricingSnapshot: CartPricingSnapshot = {
        unitQuantity: ingredient.pricing.unitQuantity,
        unit: ingredient.pricing.unit,
        price: ingredient.pricing.price
      };
      const additionalPrice = computeIngredientAdditionalPrice(
        rawSelection.quantity,
        pricingSnapshot
      );
      addedIngredients.push({
        ingredientId: new Types.ObjectId(ingredientKey),
        quantity: rawSelection.quantity,
        unit: ingredient.unit,
        pricingSnapshot,
        additionalPrice,
        ...(replacesIngredientId === undefined ? {} : { replacesIngredientId })
      });
    }

    if (removedIngredientIds.length > 0 || addedIngredients.length > 0) {
      customization = { removedIngredientIds, addedIngredients };
    }
  }

  const effectiveBasePrice = computeEffectivePrice(
    product.basePrice,
    product.discount,
    input.now
  );
  const additionsTotal = (customization?.addedIngredients ?? []).reduce(
    (sum, selection) => sum + selection.additionalPrice,
    0
  );
  const unitPrice = assertSafeMoney(effectiveBasePrice + additionsTotal, 'Unit price');
  const lineTotal = assertSafeMoney(unitPrice * quantity, 'Line total');

  return {
    productType: product.type,
    unitPrice,
    lineTotal,
    ...(customization === undefined ? {} : { customization })
  };
}

// Returns the total ingredient quantities required to prepare the requested quantity of one
// priced cart item. Base recipe ingredients omitted through removedIngredientIds are excluded;
// extra and replacement selections are added. A replacement target is already removed, so the
// replacement selection contributes only its own selected quantity.
export function computeRequiredIngredientQuantities(
  recipe: RecipeReferenceRecord,
  customization: CartItemCustomization | undefined,
  quantity: number
): CartIngredientRequirement[] {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError(400, 'Quantity must be a positive integer', 'INVALID_QUANTITY');
  }
  const removed = new Set(
    (customization?.removedIngredientIds ?? []).map((id) => id.toString())
  );
  const required = new Map<string, CartIngredientRequirement>();

  const add = (ingredientId: Types.ObjectId, amount: number, unit: IngredientUnit) => {
    const key = ingredientId.toString();
    const existing = required.get(key);
    if (existing) {
      if (existing.unit !== unit) {
        throw new AppError(
          409,
          'Recipe contains conflicting units for the same ingredient',
          'RECIPE_INGREDIENT_UNIT_MISMATCH'
        );
      }
      existing.quantity += amount;
    } else {
      required.set(key, { ingredientId, quantity: amount, unit });
    }
  };

  for (const line of recipe.ingredients) {
    if (removed.has(line.ingredientId.toString())) continue;
    if (!isIngredientUnit(line.unit)) {
      throw new AppError(409, 'Recipe contains an unsupported ingredient unit', 'RECIPE_INVALID_UNIT');
    }
    add(line.ingredientId, line.quantity * quantity, line.unit);
  }
  for (const selection of customization?.addedIngredients ?? []) {
    add(selection.ingredientId, selection.quantity * quantity, selection.unit);
  }

  return [...required.values()]
    .map((line) => ({
      ingredientId: line.ingredientId,
      quantity: line.quantity,
      unit: line.unit
    }))
    .sort((a, b) => a.ingredientId.toString().localeCompare(b.ingredientId.toString()));
}
