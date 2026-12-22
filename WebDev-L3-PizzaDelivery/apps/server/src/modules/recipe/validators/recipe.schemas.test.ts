import { describe, expect, it } from 'vitest';
import {
  recipeActivateRequestSchema,
  recipeByIdRequestSchema,
  recipeIdParamsSchema,
  recipeListQuerySchema,
  recipeListRequestSchema,
  recipeProductIdParamsSchema,
  recipeVersionCreateInputSchema,
  recipeVersionCreateRequestSchema,
  recipeVersionLookupSchema
} from './recipe.schemas.js';

const validIngredientId = '507f1f77bcf86cd799439011';
const validProductId = '507f1f77bcf86cd799439012';
const validRecipeId = '507f1f77bcf86cd799439013';

describe('recipe validators', () => {
  it('accepts a valid version create payload and rejects empty, malformed, or server-controlled input', () => {
    const parsed = recipeVersionCreateInputSchema.parse({
      ingredients: [
        { ingredientId: validIngredientId, quantity: 150, unit: 'gram' },
        { ingredientId: validIngredientId, quantity: 50.5, unit: 'gram' }
      ]
    });
    expect(parsed.ingredients).toHaveLength(2);
    expect(parsed.ingredients[1]?.quantity).toBe(50.5);

    expect(() => recipeVersionCreateInputSchema.parse({ ingredients: [] })).toThrow();
    expect(() => recipeVersionCreateInputSchema.parse({})).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: 'not-an-id', quantity: 10, unit: 'gram' }]
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: 0, unit: 'gram' }]
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: -5, unit: 'gram' }]
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: Number.NaN, unit: 'gram' }]
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: 10, unit: 'gram' }],
        version: 2
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: 10, unit: 'gram' }],
        isActive: true
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: 10, unit: 'gram' }],
        productId: validProductId
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [{ ingredientId: validIngredientId, quantity: 10, unit: 'kilogram' }]
      })
    ).toThrow();
    expect(() =>
      recipeVersionCreateInputSchema.parse({
        ingredients: [
          { ingredientId: validIngredientId, quantity: 10, unit: 'gram', extra: true }
        ]
      })
    ).toThrow();
  });

  it('validates route params strictly', () => {
    expect(recipeProductIdParamsSchema.parse({ productId: validProductId })).toEqual({
      productId: validProductId
    });
    expect(() => recipeProductIdParamsSchema.parse({ productId: 'bad' })).toThrow();
    expect(() =>
      recipeProductIdParamsSchema.parse({ productId: validProductId, extra: 'x' })
    ).toThrow();
    expect(recipeIdParamsSchema.parse({ recipeId: validRecipeId })).toEqual({
      recipeId: validRecipeId
    });
    expect(() => recipeIdParamsSchema.parse({ recipeId: 'bad' })).toThrow();
  });

  it('applies pagination defaults and bounds for recipe lists', () => {
    expect(recipeListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(recipeListQuerySchema.parse({ page: '2', limit: '100' })).toEqual({
      page: 2,
      limit: 100
    });
    expect(() => recipeListQuerySchema.parse({ page: '0' })).toThrow();
    expect(() => recipeListQuerySchema.parse({ limit: '0' })).toThrow();
    expect(() => recipeListQuerySchema.parse({ limit: '101' })).toThrow();
    expect(() => recipeListQuerySchema.parse({ unknown: '1' })).toThrow();
  });

  it('validates HTTP request wrappers for params, bodies, and list queries', () => {
    expect(
      recipeVersionCreateRequestSchema.parse({
        params: { productId: validProductId },
        body: {
          ingredients: [{ ingredientId: validIngredientId, quantity: 75, unit: 'gram' }]
        }
      })
    ).toEqual({
      params: { productId: validProductId },
      body: {
        ingredients: [{ ingredientId: validIngredientId, quantity: 75, unit: 'gram' }]
      }
    });
    expect(
      recipeVersionCreateRequestSchema.safeParse({
        params: { productId: 'bad' },
        body: {
          ingredients: [{ ingredientId: validIngredientId, quantity: 75, unit: 'gram' }]
        }
      }).success
    ).toBe(false);
    expect(
      recipeVersionCreateRequestSchema.safeParse({
        params: { productId: validProductId },
        body: {
          ingredients: [{ ingredientId: validIngredientId, quantity: 75, unit: 'gram' }],
          isActive: true
        }
      }).success
    ).toBe(false);

    expect(
      recipeListRequestSchema.parse({
        params: { productId: validProductId },
        query: {}
      })
    ).toEqual({
      params: { productId: validProductId },
      query: { page: 1, limit: 20 }
    });
    expect(
      recipeListRequestSchema.safeParse({
        params: { productId: validProductId },
        query: { limit: '101' }
      }).success
    ).toBe(false);

    const byId = { params: { recipeId: validRecipeId } };
    expect(recipeByIdRequestSchema.parse(byId)).toEqual(byId);
    expect(recipeActivateRequestSchema.parse(byId)).toEqual(byId);
    expect(recipeByIdRequestSchema.safeParse({ params: { recipeId: 'bad' } }).success).toBe(false);
    expect(
      recipeActivateRequestSchema.safeParse({ params: { recipeId: validRecipeId, extra: 'x' } })
        .success
    ).toBe(false);
  });

  it('validates historical version lookup inputs', () => {
    expect(
      recipeVersionLookupSchema.parse({ recipeId: validRecipeId, version: '2' })
    ).toEqual({ recipeId: validRecipeId, version: 2 });
    expect(recipeVersionLookupSchema.parse({ recipeId: validRecipeId, version: 1 }).version).toBe(1);
    expect(() =>
      recipeVersionLookupSchema.parse({ recipeId: validRecipeId, version: 0 })
    ).toThrow();
    expect(() =>
      recipeVersionLookupSchema.parse({ recipeId: validRecipeId, version: 1.5 })
    ).toThrow();
    expect(() =>
      recipeVersionLookupSchema.parse({ recipeId: 'bad', version: 1 })
    ).toThrow();
    expect(() =>
      recipeVersionLookupSchema.parse({ recipeId: validRecipeId, version: 1, extra: true })
    ).toThrow();
  });
});
