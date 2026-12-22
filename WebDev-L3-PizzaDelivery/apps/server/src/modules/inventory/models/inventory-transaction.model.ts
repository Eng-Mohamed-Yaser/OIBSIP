import { Schema, model, type HydratedDocument } from 'mongoose';
import {
  INGREDIENT_UNITS,
  INVENTORY_REASON_MAX_LENGTH,
  INVENTORY_IDEMPOTENCY_KEY_MAX_LENGTH,
  INVENTORY_TRANSACTION_TYPES
} from '../types/inventory.types.js';
import type { InventoryTransaction } from '../types/inventory.types.js';

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value);
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

const inventoryTransactionSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, required: true, ref: 'Ingredient' },
    type: { type: String, required: true, enum: INVENTORY_TRANSACTION_TYPES },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isFiniteNumber,
        message: 'quantity must be a finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    stockBefore: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeFinite,
        message: 'stockBefore must be a non-negative finite number'
      }
    },
    stockAfter: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeFinite,
        message: 'stockAfter must be a non-negative finite number'
      }
    },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    reservationId: { type: Schema.Types.ObjectId, ref: 'InventoryReservation' },
    reason: { type: String, trim: true, maxlength: INVENTORY_REASON_MAX_LENGTH },
    // Mandatory audit actor for every record created through the Inventory API. The actor is
    // always derived from the authenticated session and never accepted from a request body.
    performedBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    idempotencyKey: { type: String, trim: true, maxlength: INVENTORY_IDEMPOTENCY_KEY_MAX_LENGTH }
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'inventoryTransactions',
    versionKey: false,
    strict: 'throw'
  }
);

// Inventory transactions are append-only (docs/database/database-schema.md section 12).
const rejectMutation = function rejectAppendOnlyMutation(): never {
  throw new Error('inventoryTransactions are append-only');
};
inventoryTransactionSchema.pre(
  [
    'updateOne',
    'updateMany',
    'findOneAndUpdate',
    'findOneAndReplace',
    'replaceOne',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete'
  ],
  rejectMutation
);
// Document save() on an existing record writes through the collection directly and bypasses query
// middleware, so reject updates here as well while allowing appends (isNew === true).
inventoryTransactionSchema.pre('save', function rejectAppendOnlySave() {
  if (!this.isNew) {
    throw new Error('inventoryTransactions are append-only');
  }
});
// bulkWrite does not run per-operation query middleware; permit append-only inserts and reject
// every mutating operation.
inventoryTransactionSchema.pre('bulkWrite', function rejectAppendOnlyBulkWrite(ops) {
  const containsMutation = ops.some((operation) => {
    const keys = Object.keys(operation);
    return keys.length !== 1 || keys[0] !== 'insertOne';
  });
  if (containsMutation) {
    throw new Error('inventoryTransactions are append-only');
  }
});

// Query-support index for stock adjustment history.
inventoryTransactionSchema.index({ ingredientId: 1, createdAt: -1 });
// Approved database rule: duplicate inventory movements must be prevented with an idempotency key.
// The partial unique index enforces a global uniqueness scope across all inventoryTransactions that
// supply a key. Records without a key (if any future movement type omits it) are not indexed.
inventoryTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export type InventoryTransactionDocument = HydratedDocument<InventoryTransaction>;
export const InventoryTransactionModel = model<InventoryTransaction>(
  'InventoryTransaction',
  inventoryTransactionSchema
);
export { inventoryTransactionSchema };
