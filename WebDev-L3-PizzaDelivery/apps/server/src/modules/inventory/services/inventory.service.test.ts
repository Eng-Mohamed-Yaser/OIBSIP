import { ZodError } from 'zod';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { IngredientDocument } from '../models/ingredient.model.js';
import type { InventoryTransactionDocument } from '../models/inventory-transaction.model.js';
import { InventoryService, type InventoryServiceDependencies } from './inventory.service.js';

const ingredientId = new Types.ObjectId();
const performedBy = new Types.ObjectId();
const transactionId = new Types.ObjectId();
const now = new Date('2026-12-22T10:00:00.000Z');

function ingredientDocument(overrides: Record<string, unknown> = {}): IngredientDocument {
  return {
    _id: ingredientId,
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    category: 'cheese',
    unit: 'gram',
    stockQuantity: 1000,
    reservedQuantity: 100,
    lowStockThreshold: 200,
    pricing: { unitQuantity: 100, unit: 'gram', price: 2500 },
    isAvailable: true,
    createdAt: now,
    updatedAt: now,
    ...overrides
  } as unknown as IngredientDocument;
}

function transactionDocument(overrides: Record<string, unknown> = {}): InventoryTransactionDocument {
  return {
    _id: transactionId,
    ingredientId,
    type: 'stock_in',
    quantity: 50,
    unit: 'gram',
    stockBefore: 1000,
    stockAfter: 1050,
    reason: 'Delivery',
    performedBy,
    idempotencyKey: 'delivery-key-1',
    createdAt: now,
    ...overrides
  } as unknown as InventoryTransactionDocument;
}

function createDependencies() {
  const ingredientRepository = {
    createIngredient: vi.fn(),
    findIngredientById: vi.fn(),
    listIngredients: vi.fn(),
    updateIngredient: vi.fn(),
    deactivateIngredient: vi.fn()
  };
  const inventoryTransactionRepository = {
    listTransactionsByIngredient: vi.fn()
  };
  const stockAdjustmentRepository = {
    applyStockAdjustment: vi.fn()
  };
  const recipeReferenceRepository = {
    isIngredientReferencedByRecipe: vi.fn()
  };
  const dependencies: InventoryServiceDependencies = {
    ingredientRepository,
    inventoryTransactionRepository,
    stockAdjustmentRepository,
    recipeReferenceRepository
  };
  return {
    dependencies,
    ingredientRepository,
    inventoryTransactionRepository,
    stockAdjustmentRepository,
    recipeReferenceRepository
  };
}

const createPayload = {
  name: { en: 'Mozzarella', ar: 'موزاريلا' },
  category: 'cheese',
  unit: 'gram',
  pricing: { unitQuantity: 100, unit: 'gram', price: 2500 }
};

const adjustmentBody = {
  type: 'stock_in',
  quantity: 50,
  reason: 'Delivery',
  idempotencyKey: 'delivery-key-1'
};

describe('InventoryService', () => {
  it('creates an ingredient with system-controlled defaults and rejects forbidden fields', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.createIngredient.mockResolvedValue(ingredientDocument());
    const service = new InventoryService(deps.dependencies);

    const result = await service.createIngredient(createPayload);

    expect(deps.ingredientRepository.createIngredient).toHaveBeenCalledWith({
      name: createPayload.name,
      category: 'cheese',
      unit: 'gram',
      stockQuantity: 0,
      reservedQuantity: 0,
      lowStockThreshold: 0,
      pricing: createPayload.pricing,
      isAvailable: true
    });
    expect(result).toMatchObject({
      id: ingredientId.toString(),
      stockQuantity: 1000,
      reservedQuantity: 100,
      availableQuantity: 900,
      lowStockThreshold: 200,
      isLowStock: false,
      isAvailable: true,
      createdAt: now.toISOString()
    });

    await expect(
      service.createIngredient({ ...createPayload, stockQuantity: 10 })
    ).rejects.toThrow();
    await expect(
      service.createIngredient({ ...createPayload, isAvailable: false })
    ).rejects.toThrow();
  });

  it('computes isLowStock from available quantity inclusive of the threshold', () => {
    const deps = createDependencies();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(
      ingredientDocument({ stockQuantity: 250, reservedQuantity: 50, lowStockThreshold: 200 })
    );
    const service = new InventoryService(deps.dependencies);

    return expect(service.getIngredient(ingredientId.toString())).resolves.toMatchObject({
      availableQuantity: 200,
      lowStockThreshold: 200,
      isLowStock: true
    });
  });

  it('lists ingredients with pagination and empty totalPages', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.listIngredients.mockResolvedValue({
      items: [ingredientDocument()],
      total: 1
    });
    const service = new InventoryService(deps.dependencies);

    const result = await service.listIngredients({ category: 'cheese', page: '1', limit: '20' });

    expect(deps.ingredientRepository.listIngredients).toHaveBeenCalledWith(
      { category: 'cheese', isAvailable: undefined },
      { page: 1, limit: 20 }
    );
    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(result.items).toHaveLength(1);

    deps.ingredientRepository.listIngredients.mockResolvedValue({ items: [], total: 0 });
    const empty = await service.listIngredients({});
    expect(empty.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it('returns 404 for a missing ingredient and rejects malformed ids', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(null);
    const service = new InventoryService(deps.dependencies);

    await expect(service.getIngredient(ingredientId.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'INGREDIENT_NOT_FOUND'
    });
    await expect(service.getIngredient('bad-id')).rejects.toThrow();
  });

  it('updates metadata and blocks unit changes when a recipe references the ingredient', async () => {
    const deps = createDependencies();
    const existing = ingredientDocument();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(existing);
    deps.recipeReferenceRepository.isIngredientReferencedByRecipe.mockResolvedValue(true);
    deps.ingredientRepository.updateIngredient.mockResolvedValue(
      ingredientDocument({ unit: 'piece', pricing: { unitQuantity: 1, unit: 'piece', price: 500 } })
    );
    const service = new InventoryService(deps.dependencies);

    await expect(
      service.updateIngredient(ingredientId.toString(), {
        unit: 'piece',
        pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INGREDIENT_UNIT_IN_USE' });
    expect(deps.ingredientRepository.updateIngredient).not.toHaveBeenCalled();

    await expect(
      service.updateIngredient(ingredientId.toString(), {
        pricing: { unitQuantity: 100, unit: 'piece', price: 500 }
      })
    ).rejects.toBeInstanceOf(ZodError);

    deps.recipeReferenceRepository.isIngredientReferencedByRecipe.mockResolvedValue(false);
    const updated = await service.updateIngredient(ingredientId.toString(), {
      unit: 'piece',
      pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
    });
    expect(updated.unit).toBe('piece');
    expect(deps.ingredientRepository.updateIngredient).toHaveBeenCalledWith(ingredientId, {
      unit: 'piece',
      pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
    });
  });

  it('reports pricing/unit mismatches as validation issues with the body path', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(ingredientDocument());
    const service = new InventoryService(deps.dependencies);

    for (const input of [
      { unit: 'milliliter' },
      { pricing: { unitQuantity: 100, unit: 'piece', price: 2500 } }
    ]) {
      const error = await service.updateIngredient(ingredientId.toString(), input).catch((e) => e);
      expect(error).toBeInstanceOf(ZodError);
      expect((error as ZodError).issues).toEqual([
        expect.objectContaining({
          path: ['body', 'pricing', 'unit'],
          message: 'pricing.unit must equal ingredient unit'
        })
      ]);
    }
  });

  it('allows metadata updates on a deactivated ingredient', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(
      ingredientDocument({ isAvailable: false })
    );
    deps.ingredientRepository.updateIngredient.mockResolvedValue(
      ingredientDocument({ isAvailable: false, lowStockThreshold: 50 })
    );
    const service = new InventoryService(deps.dependencies);

    const result = await service.updateIngredient(ingredientId.toString(), {
      lowStockThreshold: 50
    });
    expect(result.lowStockThreshold).toBe(50);
    expect(result.isAvailable).toBe(false);
  });

  it('deactivates an ingredient without deleting it', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.deactivateIngredient.mockResolvedValue(
      ingredientDocument({ isAvailable: false })
    );
    const service = new InventoryService(deps.dependencies);

    const result = await service.deactivateIngredient(ingredientId.toString());
    expect(result.isAvailable).toBe(false);
    expect(deps.ingredientRepository.deactivateIngredient).toHaveBeenCalledWith(
      ingredientId.toString()
    );

    deps.ingredientRepository.deactivateIngredient.mockResolvedValue(null);
    await expect(service.deactivateIngredient(ingredientId.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'INGREDIENT_NOT_FOUND'
    });
  });

  it('maps stock adjustment outcomes to approved application errors and replay responses', async () => {
    const deps = createDependencies();
    const service = new InventoryService(deps.dependencies);

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({ status: 'not_found' });
    await expect(
      service.adjustStock(ingredientId.toString(), adjustmentBody, performedBy.toString())
    ).rejects.toMatchObject({ statusCode: 404, code: 'INGREDIENT_NOT_FOUND' });

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({
      status: 'deactivated'
    });
    await expect(
      service.adjustStock(ingredientId.toString(), adjustmentBody, performedBy.toString())
    ).rejects.toMatchObject({ statusCode: 409, code: 'INGREDIENT_DEACTIVATED' });

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({
      status: 'idempotency_conflict'
    });
    await expect(
      service.adjustStock(ingredientId.toString(), adjustmentBody, performedBy.toString())
    ).rejects.toMatchObject({ statusCode: 409, code: 'IDEMPOTENCY_KEY_CONFLICT' });

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({
      status: 'insufficient_stock'
    });
    await expect(
      service.adjustStock(ingredientId.toString(), adjustmentBody, performedBy.toString())
    ).rejects.toMatchObject({ statusCode: 409, code: 'INSUFFICIENT_STOCK' });

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({
      status: 'adjusted',
      ingredient: ingredientDocument({ stockQuantity: 1050 }),
      transaction: transactionDocument(),
      replayed: false
    });
    const adjusted = await service.adjustStock(
      ingredientId.toString(),
      adjustmentBody,
      performedBy.toString()
    );
    expect(adjusted.ingredient.stockQuantity).toBe(1050);
    expect(adjusted.replayed).toBe(false);
    expect(adjusted.transaction).toMatchObject({
      id: transactionId.toString(),
      ingredientId: ingredientId.toString(),
      quantity: 50,
      stockBefore: 1000,
      stockAfter: 1050,
      reason: 'Delivery',
      performedBy: performedBy.toString(),
      idempotencyKey: 'delivery-key-1'
    });
    expect(deps.stockAdjustmentRepository.applyStockAdjustment).toHaveBeenLastCalledWith({
      ingredientId: new Types.ObjectId(ingredientId.toString()),
      type: 'stock_in',
      quantity: 50,
      reason: 'Delivery',
      performedBy: new Types.ObjectId(performedBy.toString()),
      idempotencyKey: 'delivery-key-1'
    });

    deps.stockAdjustmentRepository.applyStockAdjustment.mockResolvedValue({
      status: 'adjusted',
      ingredient: ingredientDocument({ stockQuantity: 1050 }),
      transaction: transactionDocument(),
      replayed: true
    });
    const replay = await service.adjustStock(
      ingredientId.toString(),
      adjustmentBody,
      performedBy.toString()
    );
    expect(replay.replayed).toBe(true);
    expect(replay.transaction.id).toBe(transactionId.toString());
  });

  it('rejects stock adjustment bodies that try to supply actor or identifiers', async () => {
    const deps = createDependencies();
    const service = new InventoryService(deps.dependencies);

    await expect(
      service.adjustStock(
        ingredientId.toString(),
        { ...adjustmentBody, performedBy: performedBy.toString() },
        performedBy.toString()
      )
    ).rejects.toThrow();
    await expect(
      service.adjustStock(
        ingredientId.toString(),
        { ...adjustmentBody, ingredientId: ingredientId.toString() },
        performedBy.toString()
      )
    ).rejects.toThrow();
    await expect(
      service.adjustStock(ingredientId.toString(), { ...adjustmentBody, idempotencyKey: undefined }, performedBy.toString())
    ).rejects.toThrow();
    expect(deps.stockAdjustmentRepository.applyStockAdjustment).not.toHaveBeenCalled();
  });

  it('lists transactions only for existing ingredients with audit fields', async () => {
    const deps = createDependencies();
    deps.ingredientRepository.findIngredientById.mockResolvedValue(ingredientDocument());
    deps.inventoryTransactionRepository.listTransactionsByIngredient.mockResolvedValue({
      items: [transactionDocument()],
      total: 1
    });
    const service = new InventoryService(deps.dependencies);

    const result = await service.listIngredientTransactions(ingredientId.toString(), {});
    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(result.items[0]).toMatchObject({
      id: transactionId.toString(),
      type: 'stock_in',
      quantity: 50,
      performedBy: performedBy.toString(),
      idempotencyKey: 'delivery-key-1'
    });

    deps.ingredientRepository.findIngredientById.mockResolvedValue(null);
    await expect(
      service.listIngredientTransactions(ingredientId.toString(), {})
    ).rejects.toMatchObject({ statusCode: 404, code: 'INGREDIENT_NOT_FOUND' });
  });
});
