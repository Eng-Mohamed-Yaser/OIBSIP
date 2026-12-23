import { Schema, model, type HydratedDocument } from 'mongoose';
import { INGREDIENT_CATEGORIES, INGREDIENT_UNITS } from '../../inventory/types/inventory.types.js';
import {
  ORDER_CURRENCY,
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES
} from '../types/order.types.js';
import type { Order } from '../types/order.types.js';

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 1;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

const localizedNameSchema = new Schema(
  {
    en: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    ar: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 }
  },
  { _id: false }
);

const orderItemCustomizationSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, required: true, ref: 'Ingredient' },
    name: { type: localizedNameSchema, required: true },
    category: { type: String, required: true, enum: INGREDIENT_CATEGORIES },
    quantity: {
      type: Number,
      required: true,
      validate: {
        validator: isPositiveFinite,
        message: 'Customization quantity must be a positive finite number'
      }
    },
    unit: { type: String, required: true, enum: INGREDIENT_UNITS },
    unitPrice: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'Customization unitPrice must be a non-negative integer in EGP minor units'
      }
    }
  },
  { _id: false }
);

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, required: true, ref: 'Product' },
    recipeId: { type: Schema.Types.ObjectId, ref: 'Recipe' },
    recipeVersion: {
      type: Number,
      validate: {
        validator: (value: number) => isPositiveInteger(value),
        message: 'recipeVersion must be a positive integer'
      }
    },
    productName: { type: localizedNameSchema, required: true },
    customization: { type: [orderItemCustomizationSchema], required: true, default: [] },
    unitPrice: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'unitPrice must be a non-negative integer in EGP minor units'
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
    lineTotal: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: 'lineTotal must be a non-negative integer in EGP minor units'
      }
    }
  },
  { _id: false }
);

const orderPricingSchema = new Schema(
  {
    subtotal: {
      type: Number,
      required: true,
      validate: { validator: isNonNegativeInteger, message: 'subtotal must be a non-negative integer' }
    },
    discount: {
      type: Number,
      required: true,
      validate: { validator: isNonNegativeInteger, message: 'discount must be a non-negative integer' }
    },
    deliveryFee: {
      type: Number,
      required: true,
      validate: { validator: isNonNegativeInteger, message: 'deliveryFee must be a non-negative integer' }
    },
    total: {
      type: Number,
      required: true,
      validate: { validator: isNonNegativeInteger, message: 'total must be a non-negative integer' }
    },
    currency: { type: String, required: true, enum: [ORDER_CURRENCY], default: ORDER_CURRENCY }
  },
  { _id: false }
);

const deliveryAddressSchema = new Schema(
  {
    recipientName: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    phone: { type: String, required: true, trim: true, minlength: 5, maxlength: 30 },
    addressLine: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 },
    city: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    additionalDetails: { type: String, trim: true, maxlength: 500 }
  },
  { _id: false }
);

const statusHistorySchema = new Schema(
  {
    status: { type: String, required: true, enum: ORDER_STATUSES },
    changedAt: { type: Date, required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    note: { type: String, trim: true, maxlength: 500 }
  },
  { _id: false }
);

const orderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, trim: true, maxlength: 80 },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (value: unknown[]) => Array.isArray(value) && value.length > 0,
        message: 'Order items must be a non-empty array'
      }
    },
    pricing: { type: orderPricingSchema, required: true },
    deliveryAddress: { type: deliveryAddressSchema, required: true },
    status: { type: String, required: true, enum: ORDER_STATUSES, default: 'order_received' },
    paymentStatus: { type: String, required: true, enum: ORDER_PAYMENT_STATUSES, default: 'pending' },
    statusHistory: {
      type: [statusHistorySchema],
      required: true,
      validate: {
        validator: (value: unknown[]) => Array.isArray(value) && value.length > 0,
        message: 'Order statusHistory must be a non-empty array'
      }
    },
    paidAt: { type: Date },
    deliveredAt: { type: Date },
    cancelledAt: { type: Date }
  },
  {
    timestamps: true,
    collection: 'orders',
    versionKey: false,
    strict: 'throw'
  }
);

// Defence-in-depth for approved Group 4 invariants. Services enforce the same rules and map
// failures to stable application errors.
orderSchema.pre('validate', function validateOrderRules() {
  for (const item of this.items) {
    if (item.lineTotal !== item.unitPrice * item.quantity) {
      throw new Error('Order item lineTotal must equal unitPrice multiplied by quantity');
    }
  }
  let itemSubtotal = 0;
  for (const item of this.items) itemSubtotal += item.lineTotal;
  if (!Number.isSafeInteger(itemSubtotal)) {
    throw new Error('Order subtotal exceeds supported integer range');
  }
  if (this.pricing.subtotal !== itemSubtotal) {
    throw new Error('pricing.subtotal must equal the sum of item line totals');
  }
  if (this.pricing.discount > this.pricing.subtotal) {
    throw new Error('pricing.discount must not exceed pricing.subtotal');
  }
  if (this.pricing.total !== this.pricing.subtotal - this.pricing.discount + this.pricing.deliveryFee) {
    throw new Error('pricing.total must equal subtotal - discount + deliveryFee');
  }
  const history = this.statusHistory;
  const last = history[history.length - 1];
  if (!last || last.status !== this.status) {
    throw new Error('The latest statusHistory entry must match the order status');
  }
  if (this.status === 'delivered' && !this.deliveredAt) {
    throw new Error('Delivered orders require deliveredAt');
  }
  if (this.status === 'cancelled' && !this.cancelledAt) {
    throw new Error('Cancelled orders require cancelledAt');
  }
  if (this.paymentStatus === 'paid' && !this.paidAt) {
    throw new Error('Paid orders require paidAt');
  }
});

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: 1 });

export type OrderDocument = HydratedDocument<Order>;
export const OrderModel = model<Order>('Order', orderSchema);
export { orderSchema };
