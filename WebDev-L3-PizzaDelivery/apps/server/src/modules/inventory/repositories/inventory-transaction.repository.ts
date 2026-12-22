import type { ClientSession, Types } from 'mongoose';
import {
  InventoryTransactionModel,
  type InventoryTransactionDocument
} from '../models/inventory-transaction.model.js';
import type {
  IngredientUnit,
  InventoryTransactionType
} from '../types/inventory.types.js';

export interface InventoryTransactionCreateData {
  ingredientId: Types.ObjectId;
  type: InventoryTransactionType;
  quantity: number;
  unit: IngredientUnit;
  stockBefore: number;
  stockAfter: number;
  orderId?: Types.ObjectId | undefined;
  reservationId?: Types.ObjectId | undefined;
  reason?: string | undefined;
  performedBy: Types.ObjectId;
  idempotencyKey?: string | undefined;
}

export interface TransactionListOptions {
  page: number;
  limit: number;
}

export interface TransactionListResult {
  items: InventoryTransactionDocument[];
  total: number;
}

export async function createInventoryTransaction(
  input: InventoryTransactionCreateData,
  session?: ClientSession
): Promise<InventoryTransactionDocument> {
  const document = {
    ingredientId: input.ingredientId,
    type: input.type,
    quantity: input.quantity,
    unit: input.unit,
    stockBefore: input.stockBefore,
    stockAfter: input.stockAfter,
    ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
    ...(input.reservationId === undefined ? {} : { reservationId: input.reservationId }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    performedBy: input.performedBy,
    ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey })
  };

  const [created] = await InventoryTransactionModel.create(
    [document],
    session ? { session } : {}
  );
  if (!created) throw new Error('Inventory transaction creation returned no document');
  return created;
}

export async function findTransactionByIdempotencyKey(
  idempotencyKey: string,
  session?: ClientSession
): Promise<InventoryTransactionDocument | null> {
  const query = InventoryTransactionModel.findOne({ idempotencyKey });
  if (session) query.session(session);
  return query.exec();
}

export async function listTransactionsByIngredient(
  ingredientId: Types.ObjectId,
  options: TransactionListOptions
): Promise<TransactionListResult> {
  const filter = { ingredientId };
  const skip = (options.page - 1) * options.limit;
  const [items, total] = await Promise.all([
    InventoryTransactionModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(options.limit)
      .exec(),
    InventoryTransactionModel.countDocuments(filter).exec()
  ]);

  return { items, total };
}
