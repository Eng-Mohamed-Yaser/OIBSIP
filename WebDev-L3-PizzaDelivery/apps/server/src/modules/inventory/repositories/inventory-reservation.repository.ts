import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { IngredientModel } from '../models/ingredient.model.js';
import type { IngredientUnit } from '../types/inventory.types.js';
import {
  InventoryReservationModel,
  type InventoryReservationDocument
} from '../models/inventory-reservation.model.js';
import type { ReservationStatus } from '../types/reservation.types.js';
import { createInventoryTransaction } from './inventory-transaction.repository.js';
import {
  createLowStockAlertEvent,
  isLowStockTransition
} from '../services/low-stock-alert.js';

export interface ReserveIngredientsInput {
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  ingredients: Array<{
    ingredientId: Types.ObjectId;
    quantity: number;
    unit: IngredientUnit;
  }>;
  expiresAt: Date;
}

export type ReserveOutcome =
  | { status: 'reserved'; reservation: InventoryReservationDocument }
  | { status: 'ingredient_not_found'; ingredientId: Types.ObjectId }
  | { status: 'ingredient_unavailable'; ingredientId: Types.ObjectId }
  | { status: 'insufficient_availability'; ingredientId: Types.ObjectId };

export interface CommitReservationInput {
  reservationId: Types.ObjectId;
  performedBy: Types.ObjectId;
}

export type CommitOutcome =
  | { status: 'committed'; reservation: InventoryReservationDocument; replayed: boolean }
  | { status: 'not_found' }
  | { status: 'already_committed'; reservation: InventoryReservationDocument }
  | { status: 'not_active'; reservation: InventoryReservationDocument }
  | { status: 'inventory_inconsistent'; ingredientId: Types.ObjectId };

export interface ReleaseReservationInput {
  reservationId: Types.ObjectId;
  targetStatus: Extract<ReservationStatus, 'released' | 'expired'>;
  performedBy: Types.ObjectId;
  reason: string;
}

export type ReleaseOutcome =
  | {
      status: 'released';
      reservation: InventoryReservationDocument;
      replayed: boolean;
    }
  | { status: 'not_found' }
  | { status: 'already_released'; reservation: InventoryReservationDocument }
  | { status: 'already_committed'; reservation: InventoryReservationDocument }
  | { status: 'inventory_inconsistent'; ingredientId: Types.ObjectId };

async function findReservationById(
  reservationId: Types.ObjectId,
  session?: ClientSession
): Promise<InventoryReservationDocument | null> {
  const query = InventoryReservationModel.findById(reservationId);
  if (session) query.session(session);
  return query.exec();
}

export async function findReservationByOrderId(
  orderId: Types.ObjectId,
  session?: ClientSession
): Promise<InventoryReservationDocument | null> {
  const query = InventoryReservationModel.findOne({ orderId });
  if (session) query.session(session);
  return query.exec();
}

// Atomically reserves each ingredient's requested quantity and creates the reservation document
// in the caller's active MongoDB transaction. availableQuantity = stockQuantity - reservedQuantity
// is enforced by a conditional update so concurrent checkouts cannot oversell.
export async function reserveIngredients(
  input: ReserveIngredientsInput,
  session: ClientSession
): Promise<ReserveOutcome> {
  if (input.ingredients.length === 0) {
    throw new AppError(400, 'At least one ingredient is required', 'RESERVATION_EMPTY');
  }
  const transitionedIngredientIds = new Map<string, Types.ObjectId>();
  for (const line of input.ingredients) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new AppError(400, 'Reservation quantities must be positive', 'INVALID_RESERVATION');
    }
    const before = await IngredientModel.findOneAndUpdate(
      {
        _id: line.ingredientId,
        isAvailable: true,
        $expr: {
          $gte: [
            { $subtract: ['$stockQuantity', '$reservedQuantity'] },
            line.quantity
          ]
        }
      },
      { $inc: { reservedQuantity: line.quantity } },
      { returnDocument: 'before', runValidators: true, session }
    ).exec();
    if (before) {
      if (before.unit !== line.unit) {
        throw new AppError(
          409,
          'Reservation unit does not match the ingredient unit',
          'RESERVATION_UNIT_MISMATCH'
        );
      }
      // Reserving reduces availableQuantity = stockQuantity - reservedQuantity by the reserved
      // quantity, which can cross Normal -> Low.
      const availableBefore = before.stockQuantity - before.reservedQuantity;
      const availableAfter = availableBefore - line.quantity;
      if (
        isLowStockTransition({
          isAvailableBefore: before.isAvailable,
          isAvailableAfter: true,
          availableBefore,
          availableAfter,
          lowStockThresholdBefore: before.lowStockThreshold,
          lowStockThresholdAfter: before.lowStockThreshold
        })
      ) {
        transitionedIngredientIds.set(line.ingredientId.toString(), line.ingredientId);
      }
      continue;
    }
    const existing = await IngredientModel.findById(line.ingredientId).session(session).exec();
    if (!existing) return { status: 'ingredient_not_found', ingredientId: line.ingredientId };
    if (!existing.isAvailable) {
      return { status: 'ingredient_unavailable', ingredientId: line.ingredientId };
    }
    return { status: 'insufficient_availability', ingredientId: line.ingredientId };
  }

  const [reservation] = await InventoryReservationModel.create(
    [
      {
        orderId: input.orderId,
        userId: input.userId,
        ingredients: input.ingredients,
        status: 'active',
        expiresAt: input.expiresAt
      }
    ],
    { session }
  );
  if (!reservation) throw new Error('Reservation creation returned no document');

  // Low-stock events are written in the caller's transaction so reservation, balances, ledger,
  // and outbox event commit or roll back together. Commit keeps availableQuantity unchanged
  // and release only increases availability, so neither can trigger a Normal -> Low transition.
  for (const ingredientId of transitionedIngredientIds.values()) {
    await createLowStockAlertEvent(ingredientId, session);
  }

  return { status: 'reserved', reservation };
}

// Commits an active reservation exactly once: deducts each reserved quantity from physical
// stock, releases the corresponding reserved balance, transitions active -> committed, and
// appends immutable order_deduction ledger entries. All work shares the caller's transaction.
export async function commitReservation(
  input: CommitReservationInput,
  session: ClientSession
): Promise<CommitOutcome> {
  const existing = await findReservationById(input.reservationId, session);
  if (!existing) return { status: 'not_found' };
  if (existing.status === 'committed') {
    return { status: 'already_committed', reservation: existing };
  }
  if (existing.status !== 'active') {
    return { status: 'not_active', reservation: existing };
  }

  const committedAt = new Date();
  const reservation = await InventoryReservationModel.findOneAndUpdate(
    { _id: existing._id, status: 'active' },
    { $set: { status: 'committed', committedAt } },
    { returnDocument: 'after', runValidators: true, session }
  ).exec();
  if (!reservation) {
    const current = await findReservationById(existing._id, session);
    if (!current) return { status: 'not_found' };
    if (current.status === 'committed') {
      return { status: 'already_committed', reservation: current };
    }
    return { status: 'not_active', reservation: current };
  }

  for (const line of reservation.ingredients) {
    const before = await IngredientModel.findOneAndUpdate(
      {
        _id: line.ingredientId,
        $expr: {
          $and: [
            { $gte: ['$reservedQuantity', line.quantity] },
            { $gte: ['$stockQuantity', line.quantity] }
          ]
        }
      },
      { $inc: { stockQuantity: -line.quantity, reservedQuantity: -line.quantity } },
      { returnDocument: 'before', runValidators: true, session }
    ).exec();
    if (!before) {
      return { status: 'inventory_inconsistent', ingredientId: line.ingredientId };
    }
    const stockAfter = before.stockQuantity - line.quantity;
    await createInventoryTransaction(
      {
        ingredientId: line.ingredientId,
        type: 'order_deduction',
        quantity: line.quantity,
        unit: line.unit,
        stockBefore: before.stockQuantity,
        stockAfter,
        orderId: reservation.orderId,
        reservationId: reservation._id,
        reason: 'Order payment confirmed',
        performedBy: input.performedBy,
        idempotencyKey: `order-deduction:${reservation.orderId.toString()}:${line.ingredientId.toString()}`
      },
      session
    );
  }

  return { status: 'committed', reservation, replayed: false };
}

// Releases an active reservation exactly once without changing physical stock. Unavailable or
// physical stock is never restored here; only the reserved balance allocated by this reservation
// is decremented and an immutable reservation_release ledger entry is appended.
export async function releaseReservation(
  input: ReleaseReservationInput,
  session: ClientSession
): Promise<ReleaseOutcome> {
  const existing = await findReservationById(input.reservationId, session);
  if (!existing) return { status: 'not_found' };
  if (existing.status === 'released' || existing.status === 'expired') {
    return { status: 'already_released', reservation: existing };
  }
  if (existing.status === 'committed') {
    return { status: 'already_committed', reservation: existing };
  }

  const releasedAt = new Date();
  const reservation = await InventoryReservationModel.findOneAndUpdate(
    { _id: existing._id, status: 'active' },
    { $set: { status: input.targetStatus, releasedAt } },
    { returnDocument: 'after', runValidators: true, session }
  ).exec();
  if (!reservation) {
    const current = await findReservationById(existing._id, session);
    if (!current) return { status: 'not_found' };
    if (current.status === 'released' || current.status === 'expired') {
      return { status: 'already_released', reservation: current };
    }
    return { status: 'already_committed', reservation: current };
  }

  for (const line of reservation.ingredients) {
    const before = await IngredientModel.findOneAndUpdate(
      {
        _id: line.ingredientId,
        $expr: { $gte: ['$reservedQuantity', line.quantity] }
      },
      { $inc: { reservedQuantity: -line.quantity } },
      { returnDocument: 'before', runValidators: true, session }
    ).exec();
    if (!before) {
      return { status: 'inventory_inconsistent', ingredientId: line.ingredientId };
    }
    await createInventoryTransaction(
      {
        ingredientId: line.ingredientId,
        type: 'reservation_release',
        quantity: line.quantity,
        unit: line.unit,
        stockBefore: before.stockQuantity,
        stockAfter: before.stockQuantity,
        orderId: reservation.orderId,
        reservationId: reservation._id,
        reason: input.reason,
        performedBy: input.performedBy,
        idempotencyKey: `reservation-release:${reservation._id.toString()}:${line.ingredientId.toString()}`
      },
      session
    );
  }

  return { status: 'released', reservation, replayed: false };
}
