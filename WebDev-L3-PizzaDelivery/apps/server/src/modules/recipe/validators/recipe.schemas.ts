import { Types } from 'mongoose';
import { z } from 'zod';
import {
  RECIPE_LIST_DEFAULT_LIMIT,
  RECIPE_LIST_DEFAULT_PAGE,
  RECIPE_LIST_MAX_LIMIT,
  RECIPE_UNITS
} from '../types/recipe.types.js';

export const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid identifier');

const positiveQuantitySchema = z
  .number()
  .refine(Number.isFinite, 'Quantity must be a finite number')
  .refine((value) => value > 0, 'Quantity must be a positive finite number')
  .transform((value) => (Object.is(value, -0) ? 0 : value));

export const recipeIngredientInputSchema = z
  .object({
    ingredientId: objectIdSchema,
    quantity: positiveQuantitySchema,
    unit: z.enum(RECIPE_UNITS)
  })
  .strict();

// Internal/service input for creating the next version of a product recipe. Server-controlled
// fields (productId from the route/product scope, version, isActive, createdBy) are rejected here.
export const recipeVersionCreateInputSchema = z
  .object({
    ingredients: z
      .array(recipeIngredientInputSchema)
      .min(1, 'At least one recipe ingredient is required')
  })
  .strict();

export const recipeProductIdParamsSchema = z
  .object({
    productId: objectIdSchema
  })
  .strict();

export const recipeIdParamsSchema = z
  .object({
    recipeId: objectIdSchema
  })
  .strict();

export const recipeListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(RECIPE_LIST_DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(RECIPE_LIST_MAX_LIMIT)
      .default(RECIPE_LIST_DEFAULT_LIMIT)
  })
  .strict();

// Used by Cart-side compatibility resolution: the persisted cart item identifies both the recipe
// document and its version snapshot; historical inactive versions remain resolvable.
export const recipeVersionLookupSchema = z
  .object({
    recipeId: objectIdSchema,
    version: z.coerce.number().int().positive()
  })
  .strict();

// HTTP request wrappers validated by the shared `validate` middleware.
export const recipeVersionCreateRequestSchema = z.object({
  params: recipeProductIdParamsSchema,
  body: recipeVersionCreateInputSchema
});
export const recipeListRequestSchema = z.object({
  params: recipeProductIdParamsSchema,
  query: recipeListQuerySchema
});
export const recipeByIdRequestSchema = z.object({ params: recipeIdParamsSchema });
export const recipeActivateRequestSchema = z.object({ params: recipeIdParamsSchema });

export type RecipeIngredientInput = z.infer<typeof recipeIngredientInputSchema>;
export type RecipeVersionCreateInput = z.infer<typeof recipeVersionCreateInputSchema>;
export type RecipeProductIdParams = z.infer<typeof recipeProductIdParamsSchema>;
export type RecipeIdParams = z.infer<typeof recipeIdParamsSchema>;
export type RecipeListQuery = z.infer<typeof recipeListQuerySchema>;
export type RecipeVersionLookup = z.infer<typeof recipeVersionLookupSchema>;
