import mongoose, { Types } from 'mongoose';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { IngredientModel, type IngredientDocument } from '../models/ingredient.model.js';
import type { InventoryTransactionDocument } from '../models/inventory-transaction.model.js';
import {
  createInventoryTransaction,
  findTransactionByIdempotencyKey
} from './inventory-transaction.repository.js';
import {
  createLowStockAlertEvent,
  isLowStockTransition
} from '../services/low-stock-alert.js';
import type { ManualAdjustmentType } from '../types/inventory.types.js';

// Canonical comparison tuple for idempotent stock adjustments. Property order and raw JSON
// formatting are irrelevant; only the validated/normalized values are compared.
export interface CanonicalStockAdjustmentPayload {
  ingredientId: Types.ObjectId;
  type: ManualAdjustmentType;
  quantity: number;
  reason: string;
  performedBy: Types.ObjectId;
}

export interface StockAdjustmentPersistenceInput extends CanonicalStockAdjustmentPayload {
  idempotencyKey: string;
}

export type StockAdjustmentOutcome =
  | { status: 'not_found' }
  | { status: 'deactivated' }
  | { status: 'idempotency_conflict' }
  | { status: 'insufficient_stock' }
  | {
      status: 'adjusted';
      ingredient: IngredientDocument;
      transaction: InventoryTransactionDocument;
      replayed: boolean;
    };

function normalizeQuantity(value: number): number {
  return value === 0 ? 0 : value;
}

function transactionMatchesCanonicalPayload(
  transaction: InventoryTransactionDocument,
  payload: CanonicalStockAdjustmentPayload
): boolean {
  return (
    transaction.ingredientId.equals(payload.ingredientId) &&
    transaction.type === payload.type &&
    normalizeQuantity(transaction.quantity) === normalizeQuantity(payload.quantity) &&
    transaction.reason === payload.reason &&
    transaction.performedBy !== undefined &&
    transaction.performedBy.equals(payload.performedBy)
  );
}

async function replayIdempotentAdjustment(
  input: StockAdjustmentPersistenceInput
): Promise<StockAdjustmentOutcome | null> {
  const transaction = await findTransactionByIdempotencyKey(input.idempotencyKey);
  if (!transaction) return null;
  if (!transactionMatchesCanonicalPayload(transaction, input)) {
    return { status: 'idempotency_conflict' };
  }
  const ingredient = await IngredientModel.findById(input.ingredientId).exec();
  if (!ingredient) return { status: 'not_found' };
  return { status: 'adjusted', ingredient, transaction, replayed: true };
}

// Applies the stock change and writes the immutable ledger record in one MongoDB replica-set
// transaction. Required check order: idempotency key/payload comparison -> load ingredient ->
// deactivation guard -> conditional atomic stock bounds -> append-only ledger insert.
// A matching replay is returned even when the ingredient has since been deactivated.
export async function applyStockAdjustment(
  input: StockAdjustmentPersistenceInput
): Promise<StockAdjustmentOutcome> {
  const session = await mongoose.startSession();
  let outcome: StockAdjustmentOutcome | undefined;

  try {
    await session.withTransaction(async () => {
      // 1. Idempotency key lookup and canonical payload comparison happen before the ingredient is
      //    loaded so a valid replay still succeeds after deactivation.
      const existingTransaction = await findTransactionByIdempotencyKey(
        input.idempotencyKey,
        session
      );
      if (existingTransaction) {
        if (!transactionMatchesCanonicalPayload(existingTransaction, input)) {
          outcome = { status: 'idempotency_conflict' };
          return;
        }
        const currentIngredient = await IngredientModel.findById(input.ingredientId)
          .session(session)
          .exec();
        if (!currentIngredient) {
          outcome = { status: 'not_found' };
          return;
        }
        outcome = {
          status: 'adjusted',
          ingredient: currentIngredient,
          transaction: existingTransaction,
          replayed: true
        };
        return;
      }

      // 2. Load the ingredient and reject a new adjustment against a deactivated ingredient.
      const existing = await IngredientModel.findById(input.ingredientId)
        .session(session)
        .exec();
      if (!existing) {
        outcome = { status: 'not_found' };
        return;
      }
      if (!existing.isAvailable) {
        outcome = { status: 'deactivated' };
        return;
      }

      // 3. Conditional atomic update: resulting stock must stay >= 0 and >= reservedQuantity.
      const nextStockExpression = { $add: ['$stockQuantity', input.quantity] };
      const updated = await IngredientModel.findOneAndUpdate(
        {
          _id: existing._id,
          isAvailable: true,
          $expr: {
            $and: [
              { $gte: [nextStockExpression, '$reservedQuantity'] },
              { $gte: [nextStockExpression, 0] }
            ]
          }
        },
        { $inc: { stockQuantity: input.quantity } },
        { returnDocument: 'after', runValidators: true, session }
      ).exec();

      if (!updated) {
        // Distinguish a concurrent deactivation from a stock-bounds failure.
        const current = await IngredientModel.findById(existing._id).session(session).exec();
        if (!current) {
          outcome = { status: 'not_found' };
        } else if (!current.isAvailable) {
          outcome = { status: 'deactivated' };
        } else {
          outcome = { status: 'insufficient_stock' };
        }
        return;
      }

      // 4. Append the immutable ledger entry in the same transaction.
      const transaction = await createInventoryTransaction(
        {
          ingredientId: updated._id,
          type: input.type,
          quantity: input.quantity,
          unit: updated.unit,
          stockBefore: existing.stockQuantity,
          stockAfter: updated.stockQuantity,
          reason: input.reason,
          performedBy: input.performedBy,
          idempotencyKey: input.idempotencyKey
        },
        session
      );

      // 5. Emit a low-stock event only when this mutation crosses Normal -> Low. The event is
      //    written in the same transaction as the stock change and ledger entry.
      const availableBefore = existing.stockQuantity - existing.reservedQuantity;
      const availableAfter = updated.stockQuantity - updated.reservedQuantity;
      if (
        isLowStockTransition({
          isAvailableBefore: existing.isAvailable,
          isAvailableAfter: updated.isAvailable,
          availableBefore,
          availableAfter,
          lowStockThresholdBefore: existing.lowStockThreshold,
          lowStockThresholdAfter: updated.lowStockThreshold
        })
      ) {
        await createLowStockAlertEvent(updated._id, session);
      }

      outcome = { status: 'adjusted', ingredient: updated, transaction, replayed: false };
    });
  } catch (error) {
    // Concurrent same-key requests: the unique partial index allows at most one committed insert.
    // The loser rolls back its stock change and resolves against the committed transaction.
    if (isDuplicateKeyError(error)) {
      const replay = await replayIdempotentAdjustment(input);
      if (replay) return replay;
    }
    throw error;
  } finally {
    await session.endSession();
  }

  if (!outcome) throw new Error('Stock adjustment transaction produced no outcome');
  return outcome;
}
