import { describe, expect, it } from 'vitest';
import {
  ingredientCreateInputSchema,
  ingredientIdParamsSchema,
  ingredientListQuerySchema,
  ingredientUpdateInputSchema,
  stockAdjustmentBodySchema,
  stockAdjustmentRequestSchema,
  transactionListQuerySchema
} from './inventory.schemas.js';

const validCreate = {
  name: { en: 'Mozzarella', ar: 'موزاريلا' },
  category: 'cheese',
  unit: 'gram',
  lowStockThreshold: 500,
  pricing: { unitQuantity: 100, unit: 'gram', price: 2500 }
};

const validId = '507f1f77bcf86cd799439011';

describe('inventory validators', () => {
  it('accepts a valid ingredient create payload and defaults optional fields', () => {
    const parsed = ingredientCreateInputSchema.parse(validCreate);
    expect(parsed.lowStockThreshold).toBe(500);

    const minimal = ingredientCreateInputSchema.parse({
      name: validCreate.name,
      category: validCreate.category,
      unit: validCreate.unit,
      pricing: validCreate.pricing
    });
    expect(minimal.lowStockThreshold).toBe(0);
    expect('stockQuantity' in minimal).toBe(false);
    expect('reservedQuantity' in minimal).toBe(false);
    expect('isAvailable' in minimal).toBe(false);
  });

  it('rejects unknown fields, forbidden server-controlled fields, invalid enums, and invalid pricing', () => {
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, unexpected: true })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, stockQuantity: 100 })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, stockQuantity: 0 })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, reservedQuantity: 10 })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, isAvailable: false })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, isAvailable: true })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, category: 'dairy' })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, unit: 'kilogram' })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({
        ...validCreate,
        pricing: { ...validCreate.pricing, price: 25.5 }
      })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({
        ...validCreate,
        pricing: { ...validCreate.pricing, price: -1 }
      })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({
        ...validCreate,
        pricing: { ...validCreate.pricing, unitQuantity: 0 }
      })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({
        ...validCreate,
        pricing: { ...validCreate.pricing, unit: 'piece' }
      })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, lowStockThreshold: -1 })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({ ...validCreate, lowStockThreshold: Number.NaN })
    ).toThrow();
    expect(() =>
      ingredientCreateInputSchema.parse({
        ...validCreate,
        name: { en: 'M', ar: 'موزاريلا' }
      })
    ).toThrow();
  });

  it('requires at least one allowed metadata field for updates and rejects server-controlled fields', () => {
    expect(() => ingredientUpdateInputSchema.parse({})).toThrow();
    expect(ingredientUpdateInputSchema.parse({ category: 'meat' })).toEqual({ category: 'meat' });
    expect(() =>
      ingredientUpdateInputSchema.parse({
        unit: 'piece',
        pricing: { unitQuantity: 1, unit: 'gram', price: 100 }
      })
    ).toThrow();
    expect(() => ingredientUpdateInputSchema.parse({ stockQuantity: 10 })).toThrow();
    expect(() => ingredientUpdateInputSchema.parse({ reservedQuantity: 10 })).toThrow();
    expect(() => ingredientUpdateInputSchema.parse({ isAvailable: false })).toThrow();
    expect(() => ingredientUpdateInputSchema.parse({ isAvailable: true })).toThrow();
    expect(() => ingredientUpdateInputSchema.parse({ unknown: 'x' })).toThrow();
  });

  it('validates list queries and pagination bounds', () => {
    expect(ingredientListQuerySchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(
      ingredientListQuerySchema.parse({ category: 'meat', isAvailable: 'false', page: '2', limit: '50' })
    ).toEqual({ category: 'meat', isAvailable: false, page: 2, limit: 50 });
    expect(() => ingredientListQuerySchema.parse({ limit: '101' })).toThrow();
    expect(() => ingredientListQuerySchema.parse({ limit: '0' })).toThrow();
    expect(() => ingredientListQuerySchema.parse({ page: '0' })).toThrow();
    expect(() => ingredientListQuerySchema.parse({ isAvailable: 'yes' })).toThrow();
    expect(() => ingredientListQuerySchema.parse({ unknown: '1' })).toThrow();
    expect(transactionListQuerySchema.parse({ page: '3' })).toEqual({ page: 3, limit: 20 });
    expect(() => transactionListQuerySchema.parse({ limit: '101' })).toThrow();
    expect(() => transactionListQuerySchema.parse({ unknown: '1' })).toThrow();
  });

  it('validates stock adjustment bodies including required key, sign, and type rules', () => {
    const base = {
      type: 'stock_in',
      quantity: 25,
      reason: 'Delivery received',
      idempotencyKey: 'delivery-2026-01'
    };
    expect(stockAdjustmentBodySchema.parse(base).quantity).toBe(25);

    expect(() => stockAdjustmentBodySchema.parse({ ...base, quantity: -5 })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, quantity: 0 })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, quantity: -0 })).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, type: 'order_deduction' })
    ).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, type: 'reservation_release' })
    ).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, type: 'manual_adjustment', quantity: -5 })
    ).not.toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, type: 'correction', quantity: -2.5 })
    ).not.toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, type: 'manual_adjustment', quantity: 0 })
    ).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, quantity: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, reason: '   ' })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, reason: 'x'.repeat(501) })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, idempotencyKey: '   ' })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, idempotencyKey: 'k'.repeat(201) })).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, idempotencyKey: undefined })).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, ingredientId: validId })
    ).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, performedBy: validId })
    ).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, orderId: validId })
    ).toThrow();
    expect(() =>
      stockAdjustmentBodySchema.parse({ ...base, reservationId: validId })
    ).toThrow();
    expect(() => stockAdjustmentBodySchema.parse({ ...base, extra: 'x' })).toThrow();

    const parsed = stockAdjustmentBodySchema.parse({
      type: 'manual_adjustment',
      quantity: 3.5,
      reason: '  Count correction  ',
      idempotencyKey: '  key-1  '
    });
    expect(parsed.reason).toBe('Count correction');
    expect(parsed.idempotencyKey).toBe('key-1');
  });

  it('wraps params and body strictly for the HTTP route validator', () => {
    expect(
      stockAdjustmentRequestSchema.parse({
        params: { ingredientId: validId },
        body: {
          type: 'stock_in',
          quantity: 5,
          reason: 'Delivery',
          idempotencyKey: 'key-1'
        }
      }).body.quantity
    ).toBe(5);
    expect(() =>
      stockAdjustmentRequestSchema.parse({
        params: { ingredientId: validId, extra: 'x' },
        body: {
          type: 'stock_in',
          quantity: 5,
          reason: 'Delivery',
          idempotencyKey: 'key-1'
        }
      })
    ).toThrow();
  });

  it('validates object id params', () => {
    expect(ingredientIdParamsSchema.parse({ ingredientId: validId })).toEqual({
      ingredientId: validId
    });
    expect(() => ingredientIdParamsSchema.parse({ ingredientId: 'not-an-id' })).toThrow();
    expect(() =>
      ingredientIdParamsSchema.parse({ ingredientId: validId, extra: 'x' })
    ).toThrow();
  });
});
