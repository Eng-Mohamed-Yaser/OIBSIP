import { Types } from 'mongoose';
import { z } from 'zod';
import {
  DISCOUNT_TYPES,
  PRODUCT_FLAG_KEYS,
  PRODUCT_IMAGE_MAX_COUNT,
  PRODUCT_TYPES
} from '../types/catalog.types.js';
import { recipeVersionCreateInputSchema } from '../../recipe/validators/recipe.schemas.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const objectIdSchema = z
  .string()
  .trim()
  .refine((value) => Types.ObjectId.isValid(value), 'Invalid identifier');

function isHttpUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

const imageUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(isHttpUrl, 'Image URL must use http or https');

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().min(1, 'Slug is required').max(120, 'Slug is too long').regex(SLUG_PATTERN, 'Slug must be lowercase and URL-safe'));

const dateTimeSchema = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date')
  .transform((value) => new Date(value));

const localizedNameSchema = (maxLength: number) =>
  z
    .object({
      en: z.string().trim().min(2).max(maxLength),
      ar: z.string().trim().min(2).max(maxLength)
    })
    .strict();

const localizedDescriptionSchema = (maxLength: number) =>
  z
    .object({
      en: z.string().trim().max(maxLength).optional(),
      ar: z.string().trim().max(maxLength).optional()
    })
    .strict();

const flagsSchema = z
  .object({
    new: z.boolean().optional(),
    discount: z.boolean().optional(),
    special: z.boolean().optional(),
    other: z.boolean().optional()
  })
  .strict();

const discountSchema = z
  .object({
    type: z.enum(DISCOUNT_TYPES),
    value: z.number().int().min(1),
    startsAt: dateTimeSchema.optional(),
    endsAt: dateTimeSchema.optional(),
    isActive: z.boolean()
  })
  .strict()
  .superRefine((discount, ctx) => {
    if (discount.type === 'percentage' && discount.value > 100) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'Percentage discount value must be between 1 and 100'
      });
    }
    if (discount.startsAt && discount.endsAt && discount.endsAt <= discount.startsAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'Discount endsAt must be later than startsAt'
      });
    }
  });

// Category validation

export const categoryCreateBodySchema = z
  .object({
    name: localizedNameSchema(60),
    description: localizedDescriptionSchema(300).optional(),
    slug: slugSchema,
    imageUrl: imageUrlSchema.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional()
  })
  .strict();

export const categoryUpdateBodySchema = z
  .object({
    name: localizedNameSchema(60).optional(),
    description: localizedDescriptionSchema(300).optional(),
    slug: slugSchema.optional(),
    imageUrl: imageUrlSchema.optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');

// Product validation

export const productCreateBodySchema = z
  .object({
    categoryId: objectIdSchema,
    name: localizedNameSchema(100),
    description: localizedDescriptionSchema(1000).optional(),
    slug: slugSchema,
    basePrice: z.number().int().positive(),
    imageUrls: z.array(imageUrlSchema).max(PRODUCT_IMAGE_MAX_COUNT),
    flags: flagsSchema.optional(),
    discount: discountSchema.optional(),
    type: z.enum(PRODUCT_TYPES),
    isAvailable: z.boolean().optional(),
    recipe: recipeVersionCreateInputSchema
  })
  .strict()
  .superRefine((product, ctx) => {
    if (product.discount?.type === 'fixed' && product.discount.value >= product.basePrice) {
      ctx.addIssue({
        code: 'custom',
        path: ['discount', 'value'],
        message: 'Fixed discount value must be less than basePrice'
      });
    }
  });

export const productUpdateBodySchema = z
  .object({
    categoryId: objectIdSchema.optional(),
    name: localizedNameSchema(100).optional(),
    description: localizedDescriptionSchema(1000).optional(),
    slug: slugSchema.optional(),
    basePrice: z.number().int().positive().optional(),
    imageUrls: z.array(imageUrlSchema).max(PRODUCT_IMAGE_MAX_COUNT).optional(),
    flags: flagsSchema.optional(),
    discount: discountSchema.nullable().optional(),
    type: z.enum(PRODUCT_TYPES).optional(),
    isAvailable: z.boolean().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field is required');

// Request wrappers

export const categoryCreateRequestSchema = z.object({ body: categoryCreateBodySchema });
export const categoryUpdateRequestSchema = z.object({
  params: z.object({ categoryId: objectIdSchema }),
  body: categoryUpdateBodySchema
});
export const categoryIdParamsRequestSchema = z.object({
  params: z.object({ categoryId: objectIdSchema })
});

export const productCreateRequestSchema = z.object({ body: productCreateBodySchema });
export const productUpdateRequestSchema = z.object({
  params: z.object({ productId: objectIdSchema }),
  body: productUpdateBodySchema
});
export const productIdParamsRequestSchema = z.object({
  params: z.object({ productId: objectIdSchema })
});

export const publicProductListQuerySchema = z
  .object({
    category: z.string().trim().toLowerCase().min(1).optional(),
    type: z.enum(PRODUCT_TYPES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .strict();

export const adminProductListQuerySchema = publicProductListQuerySchema.extend({
  isAvailable: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional()
});

export const productListRequestSchema = z.object({ query: publicProductListQuerySchema });
export const adminProductListRequestSchema = z.object({ query: adminProductListQuerySchema });

export type CategoryCreateBody = z.infer<typeof categoryCreateBodySchema>;
export type CategoryUpdateBody = z.infer<typeof categoryUpdateBodySchema>;
export type ProductCreateBody = z.infer<typeof productCreateBodySchema>;
export type ProductUpdateBody = z.infer<typeof productUpdateBodySchema>;
export type PublicProductListQuery = z.infer<typeof publicProductListQuerySchema>;
export type AdminProductListQuery = z.infer<typeof adminProductListQuerySchema>;

export { PRODUCT_FLAG_KEYS };
