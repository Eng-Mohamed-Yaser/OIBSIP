import { Schema, model, type HydratedDocument } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';
import { INGREDIENT_UNITS } from '../../inventory/types/inventory.types.js';
import { CART_CURRENCY } from '../types/cart.types.js';
import type { Cart } from '../types/cart.types.js';

const PRODUCT_TYPES = ['ready_made', 'customizable'] as const satisfies readonly ProductType[];

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 1;
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

const pricingSnapshotSchema = new Schema(
  {
    unitQuantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveFinite,
        message: 'pricingSnapshot.unitQuantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    price: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'pricingSnapshot.price must be a non-negative integer in EGP minor units'
      }
    }
  },
  { _id: false }
);

const ingredientSelectionSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, required: true, ref: 'Ingredient' },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveFinite,
        message: 'Added ingredient quantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    pricingSnapshot: { type: pricingSnapshotSchema, required: true },
    additionalPrice: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'additionalPrice must be a non-negative integer in EGP minor units'
      }
    },
    replacesIngredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' }
  },
  { _id: false }
);

const customizationSchema = new Schema(
  {
    removedIngredientIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Ingredient' }],
      required: true,
      default: []
    },
    addedIngredients: {
      type: [ingredientSelectionSchema],
      required: true,
      default: []
    }
  },
  { _id: false }
);

const cartItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, ref: 'Product' },
    productType: { type: String, required: true, enum: PRODUCT_TYPES },
    recipeId: { type: Schema.Types.ObjectId, required: true, ref: 'Recipe' },
    recipeVersion: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveInteger,
        message: 'recipeVersion must be a positive integer'
      }
    },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveInteger,
        message: 'quantity must be a positive integer'
      }
    },
    customization: { type: customizationSchema, required: false },
    unitPrice: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'unitPrice must be a non-negative integer in EGP minor units'
      }
    },
    lineTotal: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'lineTotal must be a non-negative integer in EGP minor units'
      }
    },
    addedAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true }
  },
  { _id: true }
);

// Defence-in-depth for approved Group 3 invariants; services validate the same rules and remap
// failures to stable application errors before persistence.
cartItemSchema.pre('validate', function validateCartItemRules() {
  if (this.lineTotal !== this.unitPrice * this.quantity) {
    throw new Error('lineTotal must equal unitPrice multiplied by quantity');
  }
  if (this.productType === 'ready_made' && this.customization !== undefined) {
    throw new Error('Ready-made products cannot contain customization data');
  }
  if (this.customization) {
    const removed = new Set<string>();
    for (const id of this.customization.removedIngredientIds) {
      const key = id.toString();
      if (removed.has(key)) throw new Error('removedIngredientIds must not contain duplicates');
      removed.add(key);
    }
    for (const selection of this.customization.addedIngredients) {
      if (selection.pricingSnapshot.unit !== selection.unit) {
        throw new Error('pricingSnapshot.unit must equal the selected ingredient unit');
      }
      if (
        selection.replacesIngredientId != null &&
        !removed.has(selection.replacesIngredientId.toString())
      ) {
        throw new Error(
          'A replacement ingredient must also appear in removedIngredientIds'
        );
      }
    }
  }
});

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    items: {
      type: [cartItemSchema],
      required: true,
      default: []
    },
    currency: { type: String, required: true, enum: [CART_CURRENCY], default: CART_CURRENCY },
    version: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: (value: number) => isNonNegativeInteger(value),
        message: 'version must be a non-negative integer'
      }
    }
  },
  {
    timestamps: true,
    collection: 'carts',
    versionKey: false,
    strict: 'throw'
  }
);

cartSchema.index({ userId: 1 }, { unique: true });
cartSchema.index({ updatedAt: -1 });

export type CartDocument = HydratedDocument<Cart>;
export type CartItemSubdocument = CartDocument['items'][number];
export const CartModel = model<Cart>('Cart', cartSchema);
export { cartSchema, cartItemSchema };
