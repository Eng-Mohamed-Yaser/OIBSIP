import type { ClientSession, Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as reservationRepository from '../repositories/inventory-reservation.repository.js';
import type { IngredientUnit } from '../types/inventory.types.js';
import type { InventoryReservationDocument } from '../models/inventory-reservation.model.js';
import type { ReservationStatus } from '../types/reservation.types.js';

export interface ReserveOrderIngredientsInput {
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  ingredients: Array<{
    ingredientId: Types.ObjectId;
    quantity: number;
    unit: IngredientUnit;
  }>;
  expiresAt: Date;
}

function reservationOutcomeError(
  outcome: Exclude<
    reservationRepository.ReserveOutcome,
    { status: 'reserved' }
  >
): AppError {
  if (outcome.status === 'ingredient_not_found') {
    return new AppError(409, 'Required ingredient no longer exists', 'INGREDIENT_NOT_FOUND');
  }
  if (outcome.status === 'ingredient_unavailable') {
    return new AppError(409, 'Required ingredient is not available', 'INGREDIENT_UNAVAILABLE');
  }
  return new AppError(409, 'Insufficient ingredient availability', 'INSUFFICIENT_INVENTORY');
}

// Transaction-participating reservation operations used by Checkout and Payments. Every method
// expects the caller to own the MongoDB session/transaction so order, payment, reservation, and
// inventory transitions commit or roll back together.
export class InventoryReservationService {
  async reserve(
    input: ReserveOrderIngredientsInput,
    session: ClientSession
  ): Promise<InventoryReservationDocument> {
    if (input.ingredients.length === 0) {
      throw new AppError(409, 'Order requires no ingredients', 'RESERVATION_EMPTY');
    }
    const outcome = await reservationRepository.reserveIngredients(input, session);
    if (outcome.status !== 'reserved') {
      throw reservationOutcomeError(outcome);
    }
    return outcome.reservation;
  }

  async commit(
    reservationId: Types.ObjectId,
    performedBy: Types.ObjectId,
    session: ClientSession
  ): Promise<{ reservation: InventoryReservationDocument; replayed: boolean }> {
    const outcome = await reservationRepository.commitReservation(
      { reservationId, performedBy },
      session
    );
    if (outcome.status === 'not_found') {
      throw new AppError(409, 'Inventory reservation not found', 'RESERVATION_NOT_FOUND');
    }
    if (outcome.status === 'already_committed') {
      return { reservation: outcome.reservation, replayed: true };
    }
    if (outcome.status === 'not_active') {
      throw new AppError(409, 'Inventory reservation is no longer active', 'RESERVATION_NOT_ACTIVE');
    }
    if (outcome.status === 'inventory_inconsistent') {
      throw new AppError(
        409,
        'Reserved ingredient balances are inconsistent',
        'RESERVATION_INVENTORY_INCONSISTENT'
      );
    }
    return { reservation: outcome.reservation, replayed: outcome.replayed };
  }

  async release(
    reservationId: Types.ObjectId,
    targetStatus: Extract<ReservationStatus, 'released' | 'expired'>,
    performedBy: Types.ObjectId,
    reason: string,
    session: ClientSession
  ): Promise<{ reservation: InventoryReservationDocument; replayed: boolean }> {
    const outcome = await reservationRepository.releaseReservation(
      { reservationId, targetStatus, performedBy, reason },
      session
    );
    if (outcome.status === 'not_found') {
      throw new AppError(409, 'Inventory reservation not found', 'RESERVATION_NOT_FOUND');
    }
    if (outcome.status === 'already_released') {
      return { reservation: outcome.reservation, replayed: true };
    }
    if (outcome.status === 'already_committed') {
      throw new AppError(409, 'Inventory reservation is already committed', 'RESERVATION_COMMITTED');
    }
    if (outcome.status === 'inventory_inconsistent') {
      throw new AppError(
        409,
        'Reserved ingredient balances are inconsistent',
        'RESERVATION_INVENTORY_INCONSISTENT'
      );
    }
    return { reservation: outcome.reservation, replayed: outcome.replayed };
  }
}

export function createInventoryReservationService(): InventoryReservationService {
  return new InventoryReservationService();
}
