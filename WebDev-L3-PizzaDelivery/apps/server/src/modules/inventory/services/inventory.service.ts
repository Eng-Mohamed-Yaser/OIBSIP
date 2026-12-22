import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { IngredientDocument } from '../models/ingredient.model.js';
import type { InventoryTransactionDocument } from '../models/inventory-transaction.model.js';
import * as ingredientRepository from '../repositories/ingredient.repository.js';
import * as inventoryTransactionRepository from '../repositories/inventory-transaction.repository.js';
import * as recipeReferenceRepository from '../repositories/recipe-reference.repository.js';
import * as stockAdjustmentRepository from '../repositories/stock-adjustment.repository.js';
import { computeAvailableQuantity } from './stock-rules.js';
import {
  effectiveIngredientUnitPricingSchema,
  ingredientCreateInputSchema,
  ingredientIdParamsSchema,
  ingredientListQuerySchema,
  ingredientUpdateInputSchema,
  objectIdSchema,
  stockAdjustmentBodySchema,
  transactionListQuerySchema
} from '../validators/inventory.schemas.js';
import type {
  IngredientListResponse,
  IngredientResponse,
  InventoryTransactionListResponse,
  InventoryTransactionResponse,
  PaginationResponse,
  StockAdjustmentResponse,
  StockAdjustmentTransactionResponse
} from '../types/inventory.types.js';

export interface InventoryServiceDependencies {
  ingredientRepository: Pick<
    typeof ingredientRepository,
    'createIngredient' | 'findIngredientById' | 'listIngredients' | 'updateIngredient' | 'deactivateIngredient'
  >;
  inventoryTransactionRepository: Pick<
    typeof inventoryTransactionRepository,
    'listTransactionsByIngredient'
  >;
  stockAdjustmentRepository: Pick<typeof stockAdjustmentRepository, 'applyStockAdjustment'>;
  recipeReferenceRepository: Pick<typeof recipeReferenceRepository, 'isIngredientReferencedByRecipe'>;
}

const defaultDependencies: InventoryServiceDependencies = {
  ingredientRepository,
  inventoryTransactionRepository,
  stockAdjustmentRepository,
  recipeReferenceRepository
};

function pagination(page: number, limit: number, total: number): PaginationResponse {
  return { page, limit, total, totalPages: total === 0 ? 0 : Math.ceil(total / limit) };
}

function toIngredientResponse(document: IngredientDocument): IngredientResponse {
  const availableQuantity = computeAvailableQuantity(
    document.stockQuantity,
    document.reservedQuantity
  );
  return {
    id: document._id.toString(),
    name: { en: document.name.en, ar: document.name.ar },
    category: document.category,
    unit: document.unit,
    stockQuantity: document.stockQuantity,
    reservedQuantity: document.reservedQuantity,
    availableQuantity,
    lowStockThreshold: document.lowStockThreshold,
    isLowStock: availableQuantity <= document.lowStockThreshold,
    pricing: {
      unitQuantity: document.pricing.unitQuantity,
      unit: document.pricing.unit,
      price: document.pricing.price
    },
    isAvailable: document.isAvailable,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

function toTransactionResponse(document: InventoryTransactionDocument): InventoryTransactionResponse {
  return {
    id: document._id.toString(),
    ingredientId: document.ingredientId.toString(),
    type: document.type,
    quantity: document.quantity,
    unit: document.unit,
    stockBefore: document.stockBefore,
    stockAfter: document.stockAfter,
    ...(document.orderId === undefined ? {} : { orderId: document.orderId.toString() }),
    ...(document.reservationId === undefined
      ? {}
      : { reservationId: document.reservationId.toString() }),
    ...(document.reason === undefined ? {} : { reason: document.reason }),
    performedBy: document.performedBy.toString(),
    ...(document.idempotencyKey === undefined ? {} : { idempotencyKey: document.idempotencyKey }),
    createdAt: document.createdAt.toISOString()
  };
}

function toStockAdjustmentTransactionResponse(
  document: InventoryTransactionDocument
): StockAdjustmentTransactionResponse {
  const transaction = toTransactionResponse(document);
  if (
    document.reason === undefined ||
    document.idempotencyKey === undefined
  ) {
    throw new Error('Stock adjustment transaction is missing required audit or idempotency fields');
  }
  return {
    id: transaction.id,
    ingredientId: transaction.ingredientId,
    type: transaction.type,
    quantity: transaction.quantity,
    unit: transaction.unit,
    stockBefore: transaction.stockBefore,
    stockAfter: transaction.stockAfter,
    reason: document.reason,
    performedBy: transaction.performedBy,
    idempotencyKey: document.idempotencyKey,
    createdAt: transaction.createdAt
  };
}

export class InventoryService {
  constructor(private readonly dependencies: InventoryServiceDependencies = defaultDependencies) {}

  async createIngredient(rawInput: unknown): Promise<IngredientResponse> {
    const input = ingredientCreateInputSchema.parse(rawInput);
    const created = await this.dependencies.ingredientRepository.createIngredient({
      name: input.name,
      category: input.category,
      unit: input.unit,
      // System-controlled creation defaults; stock changes only through stock adjustments.
      stockQuantity: 0,
      reservedQuantity: 0,
      lowStockThreshold: input.lowStockThreshold,
      pricing: input.pricing,
      isAvailable: true
    });
    return toIngredientResponse(created);
  }

  async listIngredients(rawQuery: unknown): Promise<IngredientListResponse> {
    const query = ingredientListQuerySchema.parse(rawQuery);
    const result = await this.dependencies.ingredientRepository.listIngredients(
      { category: query.category, isAvailable: query.isAvailable },
      { page: query.page, limit: query.limit }
    );
    return {
      items: result.items.map(toIngredientResponse),
      pagination: pagination(query.page, query.limit, result.total)
    };
  }

  async getIngredient(rawIngredientId: string): Promise<IngredientResponse> {
    const { ingredientId } = ingredientIdParamsSchema.parse({ ingredientId: rawIngredientId });
    const document = await this.dependencies.ingredientRepository.findIngredientById(ingredientId);
    if (!document) throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');
    return toIngredientResponse(document);
  }

  async updateIngredient(rawIngredientId: string, rawInput: unknown): Promise<IngredientResponse> {
    const { ingredientId } = ingredientIdParamsSchema.parse({ ingredientId: rawIngredientId });
    const input = ingredientUpdateInputSchema.parse(rawInput);

    const existing = await this.dependencies.ingredientRepository.findIngredientById(ingredientId);
    if (!existing) throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');

    const effectiveUnit = input.unit ?? existing.unit;
    const effectivePricing = input.pricing ?? {
      unitQuantity: existing.pricing.unitQuantity,
      unit: existing.pricing.unit,
      price: existing.pricing.price
    };
    // Pricing/unit relationship failures are request validation failures (400 with issues).
    effectiveIngredientUnitPricingSchema.parse({
      unit: effectiveUnit,
      pricing: effectivePricing
    });

    if (input.unit !== undefined && input.unit !== existing.unit) {
      const referenced = await this.dependencies.recipeReferenceRepository.isIngredientReferencedByRecipe(
        existing._id
      );
      if (referenced) {
        throw new AppError(
          409,
          'Ingredient unit cannot change while it is referenced by a recipe',
          'INGREDIENT_UNIT_IN_USE'
        );
      }
    }

    const updated = await this.dependencies.ingredientRepository.updateIngredient(
      existing._id,
      input
    );
    if (!updated) throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');
    return toIngredientResponse(updated);
  }

  async deactivateIngredient(rawIngredientId: string): Promise<IngredientResponse> {
    const { ingredientId } = ingredientIdParamsSchema.parse({ ingredientId: rawIngredientId });
    const updated = await this.dependencies.ingredientRepository.deactivateIngredient(ingredientId);
    if (!updated) throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');
    return toIngredientResponse(updated);
  }

  async adjustStock(
    rawIngredientId: string,
    rawInput: unknown,
    rawPerformedBy: string
  ): Promise<StockAdjustmentResponse> {
    const { ingredientId } = ingredientIdParamsSchema.parse({ ingredientId: rawIngredientId });
    const input = stockAdjustmentBodySchema.parse(rawInput);
    const performedBy = new Types.ObjectId(objectIdSchema.parse(rawPerformedBy));
    const quantity = Object.is(input.quantity, -0) ? 0 : input.quantity;

    const outcome = await this.dependencies.stockAdjustmentRepository.applyStockAdjustment({
      ingredientId: new Types.ObjectId(ingredientId),
      type: input.type,
      quantity,
      reason: input.reason,
      performedBy,
      idempotencyKey: input.idempotencyKey
    });

    if (outcome.status === 'not_found') {
      throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');
    }
    if (outcome.status === 'deactivated') {
      throw new AppError(409, 'Ingredient is deactivated', 'INGREDIENT_DEACTIVATED');
    }
    if (outcome.status === 'idempotency_conflict') {
      throw new AppError(
        409,
        'Idempotency key was already used with a different request payload',
        'IDEMPOTENCY_KEY_CONFLICT'
      );
    }
    if (outcome.status === 'insufficient_stock') {
      throw new AppError(
        409,
        'Stock adjustment would violate stock or reserved-quantity bounds',
        'INSUFFICIENT_STOCK'
      );
    }
    return {
      ingredient: toIngredientResponse(outcome.ingredient),
      transaction: toStockAdjustmentTransactionResponse(outcome.transaction),
      replayed: outcome.replayed
    };
  }

  async listIngredientTransactions(
    rawIngredientId: string,
    rawQuery: unknown
  ): Promise<InventoryTransactionListResponse> {
    const { ingredientId } = ingredientIdParamsSchema.parse({ ingredientId: rawIngredientId });
    const query = transactionListQuerySchema.parse(rawQuery);
    const objectId = new Types.ObjectId(ingredientId);

    const existing = await this.dependencies.ingredientRepository.findIngredientById(objectId);
    if (!existing) throw new AppError(404, 'Ingredient not found', 'INGREDIENT_NOT_FOUND');

    const result = await this.dependencies.inventoryTransactionRepository.listTransactionsByIngredient(
      objectId,
      { page: query.page, limit: query.limit }
    );
    return {
      items: result.items.map(toTransactionResponse),
      pagination: pagination(query.page, query.limit, result.total)
    };
  }
}

export function createInventoryService(
  dependencies: InventoryServiceDependencies = defaultDependencies
): InventoryService {
  return new InventoryService(dependencies);
}
