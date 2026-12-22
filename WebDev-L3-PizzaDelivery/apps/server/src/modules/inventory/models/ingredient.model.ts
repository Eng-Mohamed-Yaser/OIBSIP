import { Schema, model, type HydratedDocument } from 'mongoose';
import { INGREDIENT_CATEGORIES, INGREDIENT_UNITS } from '../types/inventory.types.js';
import type { Ingredient } from '../types/inventory.types.js';

const localizedNameSchema = new Schema(
  {
    en: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    ar: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 }
  },
  { _id: false }
);

const pricingSchema = new Schema(
  {
    unitQuantity: {
      type: Number,
      required: true,
      validate: {
        validator: (value: number) => Number.isFinite(value) && value > 0,
        message: 'pricing.unitQuantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    price: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'pricing.price must be an integer in EGP minor units'
      }
    }
  },
  { _id: false }
);

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

const ingredientSchema = new Schema(
  {
    name: { type: localizedNameSchema, required: true },
    category: { type: String, required: true, enum: INGREDIENT_CATEGORIES },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    stockQuantity: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeFinite,
        message: 'stockQuantity must be a non-negative finite number'
      }
    },
    reservedQuantity: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeFinite,
        message: 'reservedQuantity must be a non-negative finite number'
      }
    },
    lowStockThreshold: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeFinite,
        message: 'lowStockThreshold must be a non-negative finite number'
      }
    },
    pricing: { type: pricingSchema, required: true },
    isAvailable: { type: Boolean, required: true, default: true }
  },
  {
    timestamps: true,
    collection: 'ingredients',
    versionKey: false,
    strict: 'throw'
  }
);

// Defence-in-depth for cross-field rules. The service validates the same rules before persistence
// and returns stable application errors; these validators protect direct model use.
ingredientSchema.pre('validate', function validateIngredientRules() {
  if (this.reservedQuantity > this.stockQuantity) {
    throw new Error('reservedQuantity must not exceed stockQuantity');
  }
  if (this.pricing && this.pricing.unit !== this.unit) {
    throw new Error('pricing.unit must equal ingredient unit');
  }
});

ingredientSchema.index({ category: 1, isAvailable: 1 });

export type IngredientDocument = HydratedDocument<Ingredient>;
export const IngredientModel = model<Ingredient>('Ingredient', ingredientSchema);
export { ingredientSchema };
