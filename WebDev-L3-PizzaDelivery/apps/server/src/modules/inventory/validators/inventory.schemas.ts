import { Types } from 'mongoose';
import { z } from 'zod';
import {
  INGREDIENT_CATEGORIES,
  INGREDIENT_UNITS,
  INVENTORY_IDEMPOTENCY_KEY_MAX_LENGTH,
  INVENTORY_LIST_DEFAULT_LIMIT,
  INVENTORY_LIST_DEFAULT_PAGE,
  INVENTORY_LIST_MAX_LIMIT,
  INVENTORY_REASON_MAX_LENGTH,
  MANUAL_ADJUSTMENT_TYPES
} from '../types/inventory.types.js';

export const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid identifier');

const finiteNumber = z
  .number()
  .refine(Number.isFinite, 'Value must be a finite number')
  .transform((value) => (Object.is(value, -0) ? 0 : value));

const nonNegativeQuantitySchema = finiteNumber.refine(
  (value) => value >= 0,
  'Quantity must be a non-negative finite number'
);

const positiveQuantitySchema = finiteNumber.refine(
  (value) => value > 0,
  'Quantity must be a positive finite number'
);

const localizedNameSchema = z
  .object({
    en: z.string().trim().min(2).max(80),
    ar: z.string().trim().min(2).max(80)
  })
  .strict();

export const ingredientPricingSchema = z
  .object({
    unitQuantity: positiveQuantitySchema,
    unit: z.enum(INGREDIENT_UNITS),
    price: z.number().int().min(0)
  })
  .strict();

export const ingredientCreateInputSchema = z
  .object({
    name: localizedNameSchema,
    category: z.enum(INGREDIENT_CATEGORIES),
    unit: z.enum(INGREDIENT_UNITS),
    lowStockThreshold: nonNegativeQuantitySchema.default(0),
    pricing: ingredientPricingSchema
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.pricing.unit !== value.unit) {
      ctx.addIssue({
        code: 'custom',
        path: ['pricing', 'unit'],
        message: 'pricing.unit must equal ingredient unit'
      });
    }
  });

export const ingredientUpdateInputSchema = z
  .object({
    name: localizedNameSchema.optional(),
    category: z.enum(INGREDIENT_CATEGORIES).optional(),
    unit: z.enum(INGREDIENT_UNITS).optional(),
    lowStockThreshold: nonNegativeQuantitySchema.optional(),
    pricing: ingredientPricingSchema.optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required')
  .superRefine((value, ctx) => {
    if (value.unit !== undefined && value.pricing !== undefined && value.pricing.unit !== value.unit) {
      ctx.addIssue({
        code: 'custom',
        path: ['pricing', 'unit'],
        message: 'pricing.unit must equal ingredient unit'
      });
    }
  });

// Used by the service to validate the effective unit/pricing pair after merging an update with the
// persisted ingredient. Emits the same HTTP validation issue path as body validation.
export const effectiveIngredientUnitPricingSchema = z
  .object({
    unit: z.enum(INGREDIENT_UNITS),
    pricing: ingredientPricingSchema
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.pricing.unit !== value.unit) {
      ctx.addIssue({
        code: 'custom',
        path: ['body', 'pricing', 'unit'],
        message: 'pricing.unit must equal ingredient unit'
      });
    }
  });

export const ingredientListQuerySchema = z
  .object({
    category: z.enum(INGREDIENT_CATEGORIES).optional(),
    // Accepts the already-normalized boolean produced by the route-level validation as well as
    // the raw query string, keeping schema parsing idempotent between route and service.
    isAvailable: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((value) => (typeof value === 'boolean' ? value : value === 'true'))
      .optional(),
    page: z.coerce.number().int().min(1).default(INVENTORY_LIST_DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INVENTORY_LIST_MAX_LIMIT)
      .default(INVENTORY_LIST_DEFAULT_LIMIT)
  })
  .strict();

// HTTP body validation for administrative stock adjustments. The path ingredientId is supplied
// only by the route params, and performedBy is derived exclusively from the authenticated session.
export const stockAdjustmentBodySchema = z
  .object({
    type: z.enum(MANUAL_ADJUSTMENT_TYPES),
    quantity: finiteNumber.refine((value) => value !== 0, 'Quantity change must be non-zero'),
    reason: z.string().trim().min(1).max(INVENTORY_REASON_MAX_LENGTH),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(INVENTORY_IDEMPOTENCY_KEY_MAX_LENGTH)
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.type === 'stock_in' && value.quantity <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: 'stock_in quantity change must be positive'
      });
    }
  });

export const ingredientIdParamsSchema = z
  .object({
    ingredientId: objectIdSchema
  })
  .strict();

export const transactionListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(INVENTORY_LIST_DEFAULT_PAGE),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INVENTORY_LIST_MAX_LIMIT)
      .default(INVENTORY_LIST_DEFAULT_LIMIT)
  })
  .strict();

// Request wrappers consumed by the shared `validate` middleware, which parses
// `{ body, params, query }`. The inner schemas are strict so unknown body/params/query fields are
// rejected with a 400 validation envelope.
export const ingredientListRequestSchema = z.object({ query: ingredientListQuerySchema });
export const ingredientCreateRequestSchema = z.object({ body: ingredientCreateInputSchema });
export const ingredientIdParamsRequestSchema = z.object({ params: ingredientIdParamsSchema });
export const ingredientUpdateRequestSchema = z.object({
  params: ingredientIdParamsSchema,
  body: ingredientUpdateInputSchema
});
export const stockAdjustmentRequestSchema = z.object({
  params: ingredientIdParamsSchema,
  body: stockAdjustmentBodySchema
});
export const transactionListRequestSchema = z.object({
  params: ingredientIdParamsSchema,
  query: transactionListQuerySchema
});

export type IngredientCreateInput = z.infer<typeof ingredientCreateInputSchema>;
export type IngredientUpdateInput = z.infer<typeof ingredientUpdateInputSchema>;
export type IngredientListQuery = z.infer<typeof ingredientListQuerySchema>;
export type StockAdjustmentBody = z.infer<typeof stockAdjustmentBodySchema>;
export type TransactionListQuery = z.infer<typeof transactionListQuerySchema>;
export type IngredientIdParams = z.infer<typeof ingredientIdParamsSchema>;
