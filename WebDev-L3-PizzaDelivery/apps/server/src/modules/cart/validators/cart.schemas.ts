import { z } from 'zod';
import { Types } from 'mongoose';
import { INGREDIENT_UNITS } from '../../inventory/types/inventory.types.js';
import { PRODUCT_TYPES } from '../../catalog/types/catalog.types.js';

export const cartObjectIdSchema = z
  .string()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid ObjectId');

const quantitySchema = z.number().finite().int().positive();
const totalQuantitySchema = z.number().finite().positive();
const productTypeSchema = z.enum(PRODUCT_TYPES);

const addedIngredientInputSchema = z
  .object({
    ingredientId: cartObjectIdSchema,
    quantity: totalQuantitySchema,
    unit: z.enum(INGREDIENT_UNITS),
    replacesIngredientId: cartObjectIdSchema.optional()
  })
  .strict();

const customizationInputSchema = z
  .object({
    removedIngredientIds: z.array(cartObjectIdSchema).default([]),
    addedIngredients: z.array(addedIngredientInputSchema).default([])
  })
  .strict();

export const cartItemAddInputSchema = z
  .object({
    productId: cartObjectIdSchema,
    recipeId: cartObjectIdSchema,
    recipeVersion: z.number().int().positive(),
    productType: productTypeSchema.optional(),
    quantity: quantitySchema,
    customization: customizationInputSchema.optional(),
    expectedVersion: z.number().int().nonnegative().optional()
  })
  .strict();

export const cartItemQuantityUpdateInputSchema = z
  .object({
    quantity: quantitySchema,
    expectedVersion: z.number().int().nonnegative().optional()
  })
  .strict();

export const cartItemRemoveInputSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative().optional()
  })
  .strict();

export type CartItemAddInput = z.infer<typeof cartItemAddInputSchema>;
export type CartItemQuantityUpdateInput = z.infer<typeof cartItemQuantityUpdateInputSchema>;
export type CartItemRemoveInput = z.infer<typeof cartItemRemoveInputSchema>;
