import { Schema, model, type HydratedDocument } from 'mongoose';
import type { Category } from '../types/catalog.types.js';

const SOURCE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;

const localizedNameSchema = new Schema(
  {
    en: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    ar: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 }
  },
  { _id: false }
);

const localizedDescriptionSchema = new Schema(
  {
    en: { type: String, trim: true, maxlength: 300 },
    ar: { type: String, trim: true, maxlength: 300 }
  },
  { _id: false }
);

const categorySchema = new Schema(
  {
    name: { type: localizedNameSchema, required: true },
    description: { type: localizedDescriptionSchema, required: false },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: [SOURCE_SLUG_PATTERN, 'Slug must be lowercase and URL-safe']
    },
    imageUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      match: [HTTP_URL_PATTERN, 'Image URL must use http or https']
    },
    isActive: { type: Boolean, required: true, default: true },
    sortOrder: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'sortOrder must be an integer'
      }
    }
  },
  {
    timestamps: true,
    collection: 'categories',
    versionKey: false,
    strict: 'throw'
  }
);

categorySchema.index({ slug: 1 }, { unique: true });
categorySchema.index({ isActive: 1, sortOrder: 1 });

export type CategoryDocument = HydratedDocument<Category>;
export const CategoryModel = model<Category>('Category', categorySchema);
export { categorySchema };
