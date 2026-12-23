import type { Types } from 'mongoose';
import type { IngredientUnit } from './inventory.types.js';

// Approved Group 5 collection contract (docs/database/database-schema.md section 11).
export const RESERVATION_STATUSES = ['active', 'committed', 'released', 'expired'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export interface InventoryReservationIngredient {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: IngredientUnit;
}

export interface InventoryReservation {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  userId: Types.ObjectId;
  ingredients: InventoryReservationIngredient[];
  status: ReservationStatus;
  expiresAt: Date;
  committedAt?: Date;
  releasedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
