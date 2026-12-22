import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { validateAndConsolidateRecipeIngredients } from './recipe-validation.js';

const MOZZARELLA_ID = new Types.ObjectId('64b000000000000000000001');
const PEPPERONI_ID = new Types.ObjectId('64b000000000000000000002');

function references() {
  return new Map([
    [MOZZARELLA_ID.toString(), { _id: MOZZARELLA_ID, unit: 'gram' }],
    [PEPPERONI_ID.toString(), { _id: PEPPERONI_ID, unit: 'gram' }]
  ]);
}

describe('validateAndConsolidateRecipeIngredients', () => {
  it('consolidates duplicate ingredient lines by summing quantities in first-seen order', () => {
    const result = validateAndConsolidateRecipeIngredients(
      [
        { ingredientId: PEPPERONI_ID, quantity: 40, unit: 'gram' },
        { ingredientId: MOZZARELLA_ID, quantity: 100, unit: 'gram' },
        { ingredientId: PEPPERONI_ID, quantity: 60, unit: 'gram' },
        { ingredientId: MOZZARELLA_ID, quantity: 25.5, unit: 'gram' }
      ],
      references()
    );

    expect(result).toEqual([
      { ingredientId: PEPPERONI_ID, quantity: 100, unit: 'gram' },
      { ingredientId: MOZZARELLA_ID, quantity: 125.5, unit: 'gram' }
    ]);
  });

  it('rejects empty, missing, unit-mismatched, invalid, and overflowing ingredient lines', () => {
    expect(() => validateAndConsolidateRecipeIngredients([], references())).toThrowError(
      expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENTS_REQUIRED' })
    );

    expect(() =>
      validateAndConsolidateRecipeIngredients(
        [{ ingredientId: new Types.ObjectId(), quantity: 10, unit: 'gram' }],
        references()
      )
    ).toThrowError(expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENT_NOT_FOUND' }));

    expect(() =>
      validateAndConsolidateRecipeIngredients(
        [{ ingredientId: MOZZARELLA_ID, quantity: 10, unit: 'piece' }],
        references()
      )
    ).toThrowError(expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' }));

    expect(() =>
      validateAndConsolidateRecipeIngredients(
        [{ ingredientId: MOZZARELLA_ID, quantity: 0, unit: 'gram' }],
        references()
      )
    ).toThrowError(
      expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENT_QUANTITY_INVALID' })
    );

    expect(() =>
      validateAndConsolidateRecipeIngredients(
        [{ ingredientId: MOZZARELLA_ID, quantity: Number.POSITIVE_INFINITY, unit: 'gram' }],
        references()
      )
    ).toThrowError(
      expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENT_QUANTITY_INVALID' })
    );

    expect(() =>
      validateAndConsolidateRecipeIngredients(
        [
          { ingredientId: MOZZARELLA_ID, quantity: Number.MAX_VALUE, unit: 'gram' },
          { ingredientId: MOZZARELLA_ID, quantity: Number.MAX_VALUE, unit: 'gram' }
        ],
        references()
      )
    ).toThrowError(
      expect.objectContaining({ statusCode: 400, code: 'RECIPE_INGREDIENT_QUANTITY_INVALID' })
    );
  });
});
