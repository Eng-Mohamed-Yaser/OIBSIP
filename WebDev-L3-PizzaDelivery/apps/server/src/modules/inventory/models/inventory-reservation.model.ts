import { Schema, model, type HydratedDocument } from 'mongoose';
import { INGREDIENT_UNITS } from '../types/inventory.types.js';
import { RESERVATION_STATUSES } from '../types/reservation.types.js';
import type { InventoryReservation } from '../types/reservation.types.js';

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

const reservationIngredientSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, required: true, ref: 'Ingredient' },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveFinite,
        message: 'Reservation ingredient quantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS }
  },
  { _id: false }
);

const inventoryReservationSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, required: true, ref: 'Order' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    ingredients: {
      type: [reservationIngredientSchema],
      required: true,
      validate: {
        validator: (value: unknown[]) => Array.isArray(value) && value.length > 0,
        message: 'Reservation ingredients must be a non-empty array'
      }
    },
    status: { type: String, required: true, enum: RESERVATION_STATUSES, default: 'active' },
    expiresAt: { type: Date, required: true },
    committedAt: { type: Date },
    releasedAt: { type: Date }
  },
  {
    timestamps: true,
    collection: 'inventoryReservations',
    versionKey: false,
    strict: 'throw'
  }
);

inventoryReservationSchema.pre('validate', function validateReservationState() {
  if (this.status === 'committed' && !this.committedAt) {
    throw new Error('Committed reservations require committedAt');
  }
  if ((this.status === 'released' || this.status === 'expired') && !this.releasedAt) {
    throw new Error('Released or expired reservations require releasedAt');
  }
  const seen = new Set<string>();
  for (const line of this.ingredients) {
    const key = line.ingredientId.toString();
    if (seen.has(key)) {
      throw new Error('Reservation ingredients must not contain duplicate ingredient entries');
    }
    seen.add(key);
  }
});

inventoryReservationSchema.index({ orderId: 1 }, { unique: true });
inventoryReservationSchema.index({ status: 1, expiresAt: 1 });

export type InventoryReservationDocument = HydratedDocument<InventoryReservation>;
export const InventoryReservationModel = model<InventoryReservation>(
  'InventoryReservation',
  inventoryReservationSchema
);
export { inventoryReservationSchema };
