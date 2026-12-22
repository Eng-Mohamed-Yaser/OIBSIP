import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
  adminProductListQuerySchema,
  categoryCreateBodySchema,
  productCreateBodySchema,
  productUpdateBodySchema,
  publicProductListQuerySchema
} from './catalog.schemas.js';

const categoryId = new Types.ObjectId().toString();
const ingredientId = new Types.ObjectId().toString();
const recipeId = new Types.ObjectId().toString();

function validProduct() {
  return {
    categoryId,
    name: { en: 'Margherita', ar: 'مارغريتا' },
    description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
    slug: 'margherita-pizza',
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    flags: { new: true, special: true },
    discount: {
      type: 'percentage' as const,
      value: 10,
      startsAt: '2026-06-01T00:00:00.000Z',
      endsAt: '2026-06-30T23:59:59.000Z',
      isActive: true
    },
    type: 'ready_made' as const,
    recipe: {
      ingredients: [{ ingredientId, quantity: 100, unit: 'gram' as const }]
    }
  };
}

describe('catalog validation schemas', () => {
  it('accepts a valid product create payload and normalizes slug casing', () => {
    const parsed = productCreateBodySchema.parse({ ...validProduct(), slug: '  Margherita-Pizza  ' });
    expect(parsed.slug).toBe('margherita-pizza');
    expect(parsed.flags).toEqual({ new: true, special: true });
    expect(parsed.discount?.startsAt).toBeInstanceOf(Date);
    expect(parsed.recipe.ingredients).toEqual([{ ingredientId, quantity: 100, unit: 'gram' }]);
  });

  it('rejects missing fields, invalid prices, and unknown fields on product create', () => {
    const { basePrice: _basePrice, ...withoutPrice } = validProduct();
    expect(productCreateBodySchema.safeParse(withoutPrice).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), basePrice: 0 }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), basePrice: 12.5 }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), basePrice: '12000' }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), currency: 'USD' }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), isCustomizable: true }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), type: 'other' }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), activeRecipeId: recipeId }).success).toBe(false);
  });

  it('requires a strict initial recipe payload and rejects server-controlled recipe fields', () => {
    const { recipe: _recipe, ...withoutRecipe } = validProduct();
    expect(productCreateBodySchema.safeParse(withoutRecipe).success).toBe(false);
    expect(
      productCreateBodySchema.safeParse({ ...validProduct(), recipe: { ingredients: [] } }).success
    ).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        recipe: {
          ingredients: [{ ingredientId, quantity: 100, unit: 'gram' }],
          isActive: true
        }
      }).success
    ).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        recipe: {
          ingredients: [{ ingredientId: 'not-an-id', quantity: 100, unit: 'gram' }]
        }
      }).success
    ).toBe(false);
  });

  it('rejects invalid names, slugs, image URLs, flags, and category references', () => {
    expect(productCreateBodySchema.safeParse({ ...validProduct(), name: { en: 'A', ar: 'بizza' } }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), slug: 'Invalid Slug' }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), imageUrls: ['ftp://example.com/a.jpg'] }).success).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        imageUrls: Array.from({ length: 11 }, (_, index) => `https://example.com/${index}.jpg`)
      }).success
    ).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), flags: { new: true, hot: true } }).success).toBe(false);
    expect(productCreateBodySchema.safeParse({ ...validProduct(), categoryId: 'not-an-id' }).success).toBe(false);
  });

  it('rejects invalid discount values and date ranges', () => {
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        discount: { type: 'percentage', value: 101, isActive: true }
      }).success
    ).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        discount: { type: 'fixed', value: 12000, isActive: true }
      }).success
    ).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        discount: {
          type: 'percentage',
          value: 10,
          startsAt: '2026-06-30T00:00:00.000Z',
          endsAt: '2026-06-01T00:00:00.000Z',
          isActive: true
        }
      }).success
    ).toBe(false);
    expect(
      productCreateBodySchema.safeParse({
        ...validProduct(),
        discount: { type: 'fixed', value: 11999, isActive: true }
      }).success
    ).toBe(true);
  });

  it('accepts partial product updates, null discount clearing, and rejects empty updates', () => {
    expect(productUpdateBodySchema.safeParse({ isAvailable: false }).success).toBe(true);
    expect(productUpdateBodySchema.safeParse({ flags: { other: true } }).success).toBe(true);
    expect(productUpdateBodySchema.safeParse({ discount: null }).success).toBe(true);
    expect(productUpdateBodySchema.safeParse({ activeRecipeId: recipeId }).success).toBe(false);
    expect(productUpdateBodySchema.safeParse({}).success).toBe(false);
  });

  it('validates category payloads', () => {
    const category = {
      name: { en: 'Pizzas', ar: 'بيتزا' },
      description: { en: 'All pizzas', ar: 'كل البيتزا' },
      slug: 'Pizzas',
      imageUrl: 'https://cdn.example.com/category.jpg',
      sortOrder: 1
    };
    const parsed = categoryCreateBodySchema.parse(category);
    expect(parsed.slug).toBe('pizzas');
    expect(categoryCreateBodySchema.safeParse({ ...category, name: { en: 'P', ar: 'بيتزا' } }).success).toBe(false);
    expect(categoryCreateBodySchema.safeParse({ ...category, sortOrder: -1 }).success).toBe(false);
    expect(categoryCreateBodySchema.safeParse({ ...category, sortOrder: 1.5 }).success).toBe(false);
    expect(categoryCreateBodySchema.safeParse({ ...category, imageUrl: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('normalizes list query pagination and filters', () => {
    expect(publicProductListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(publicProductListQuerySchema.parse({ page: '2', limit: '10', type: 'ready_made' })).toEqual({
      page: 2,
      limit: 10,
      type: 'ready_made'
    });
    expect(publicProductListQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(publicProductListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(publicProductListQuerySchema.safeParse({ unknown: 'x' }).success).toBe(false);
    expect(adminProductListQuerySchema.parse({ isAvailable: 'false' }).isAvailable).toBe(false);
  });
});
