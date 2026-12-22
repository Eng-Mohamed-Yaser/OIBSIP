import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { RecipeIngredient, RecipeUnit } from '../types/recipe.types.js';

export interface RecipeIngredientDraft {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: RecipeUnit;
}

export interface RecipeIngredientReference {
  _id: Types.ObjectId;
  unit: string;
}

const NOT_FOUND_MESSAGE = 'Recipe ingredient does not exist';
const UNIT_MISMATCH_MESSAGE = 'Recipe ingredient unit must match the ingredient configured unit';
const INVALID_QUANTITY_MESSAGE = 'Recipe ingredient quantity must be a positive finite number';

// Validates every ingredient line against persisted ingredient references and consolidates
// duplicate ingredient IDs by summing quantities before persistence, preserving first-seen order.
export function validateAndConsolidateRecipeIngredients(
  draftIngredients: RecipeIngredientDraft[],
  ingredientReferences: ReadonlyMap<string, RecipeIngredientReference>
): RecipeIngredient[] {
  if (!Array.isArray(draftIngredients) || draftIngredients.length === 0) {
    throw new AppError(
      400,
      'At least one recipe ingredient is required',
      'RECIPE_INGREDIENTS_REQUIRED'
    );
  }

  const consolidated = new Map<string, RecipeIngredient>();

  for (const line of draftIngredients) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new AppError(400, INVALID_QUANTITY_MESSAGE, 'RECIPE_INGREDIENT_QUANTITY_INVALID');
    }

    const key = line.ingredientId.toString();
    const reference = ingredientReferences.get(key);
    if (!reference) {
      throw new AppError(400, NOT_FOUND_MESSAGE, 'RECIPE_INGREDIENT_NOT_FOUND');
    }
    if (reference.unit !== line.unit) {
      throw new AppError(400, UNIT_MISMATCH_MESSAGE, 'RECIPE_INGREDIENT_UNIT_MISMATCH');
    }

    const existing = consolidated.get(key);
    if (existing) {
      const quantity = existing.quantity + line.quantity;
      if (!Number.isFinite(quantity)) {
        throw new AppError(400, INVALID_QUANTITY_MESSAGE, 'RECIPE_INGREDIENT_QUANTITY_INVALID');
      }
      consolidated.set(key, { ...existing, quantity });
    } else {
      consolidated.set(key, {
        ingredientId: new Types.ObjectId(key),
        quantity: line.quantity,
        unit: line.unit
      });
    }
  }

  return [...consolidated.values()];
}
