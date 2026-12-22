import { Schema, model, type HydratedDocument } from 'mongoose';
import { CATALOG_CURRENCY, DISCOUNT_TYPES, PRODUCT_FLAG_KEYS, PRODUCT_TYPES } from '../types/catalog.types.js';
import type { Product } from '../types/catalog.types.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;

const localizedNameSchema = new Schema(
  {
    en: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    ar: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 }
  },
  { _id: false }
);

const localizedDescriptionSchema = new Schema(
  {
    en: { type: String, trim: true, maxlength: 1000 },
    ar: { type: String, trim: true, maxlength: 1000 }
  },
  { _id: false }
);

const flagsSchema = new Schema(
  {
    new: { type: Boolean, required: true, default: false },
    discount: { type: Boolean, required: true, default: false },
    special: { type: Boolean, required: true, default: false },
    other: { type: Boolean, required: true, default: false }
  },
  { _id: false }
);

const discountSchema = new Schema(
  {
    type: { type: String, required: true, enum: DISCOUNT_TYPES },
    value: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'Discount value must be an integer'
      }
    },
    startsAt: { type: Date },
    endsAt: { type: Date },
    isActive: { type: Boolean, required: true }
  },
  { _id: false }
);

const productSchema = new Schema(
  {
    categoryId: { type: Schema.Types.ObjectId, required: true, ref: 'Category' },
    name: { type: localizedNameSchema, required: true },
    description: { type: localizedDescriptionSchema, required: false },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: [SLUG_PATTERN, 'Slug must be lowercase and URL-safe']
    },
    basePrice: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'basePrice must be an integer in EGP minor units'
      }
    },
    currency: { type: String, required: true, enum: [CATALOG_CURRENCY], default: CATALOG_CURRENCY },
    imageUrls: {
      type: [
        {
          type: String,
          trim: true,
          maxlength: 2048,
          match: [HTTP_URL_PATTERN, 'Image URL must use http or https']
        }
      ],
      required: true,
      default: []
    },
    flags: { type: flagsSchema, required: true, default: () => ({ new: false, discount: false, special: false, other: false }) },
    discount: { type: discountSchema, required: false },
    type: { type: String, required: true, enum: PRODUCT_TYPES },
    isAvailable: { type: Boolean, required: true, default: true },
    // Optional internally only so transactional product bootstrap can create the product before
    // its initial recipe exists in the same uncommitted transaction. Completed products always
    // have activeRecipeId, and Catalog reads/query filters expose only completed products.
    activeRecipeId: { type: Schema.Types.ObjectId, required: false }
  },
  {
    timestamps: true,
    collection: 'products',
    versionKey: false,
    strict: 'throw'
  }
);

// Defence-in-depth for cross-field discount rules. The service validates the same rules before
// persistence and returns stable application errors; these validators protect direct model use.
productSchema.pre('validate', function validateDiscountConfig() {
  const discount = this.discount;
  if (!discount) return;

  if (discount.type === 'percentage' && (discount.value < 1 || discount.value > 100)) {
    throw new Error('Percentage discount value must be between 1 and 100');
  }

  if (discount.type === 'fixed' && discount.value >= this.basePrice) {
    throw new Error('Fixed discount value must be less than basePrice');
  }

  if (discount.startsAt && discount.endsAt && discount.endsAt <= discount.startsAt) {
    throw new Error('Discount endsAt must be later than startsAt');
  }
});

productSchema.index({ slug: 1 }, { unique: true });
productSchema.index({ categoryId: 1, isAvailable: 1 });
productSchema.index({ type: 1, isAvailable: 1 });
productSchema.index({ activeRecipeId: 1 });

export type ProductDocument = HydratedDocument<Product>;
export const ProductModel = model<Product>('Product', productSchema);
export { productSchema, PRODUCT_FLAG_KEYS };
