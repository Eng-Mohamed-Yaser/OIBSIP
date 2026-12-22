import { Types, type ClientSession } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { ProductModel, type ProductDocument } from '../models/product.model.js';
import type {
  DiscountConfig,
  LocalizedDescription,
  LocalizedText,
  ProductFlags
} from '../types/catalog.types.js';

export interface ProductCreateInput {
  _id?: Types.ObjectId | undefined;
  categoryId: Types.ObjectId;
  name: LocalizedText;
  description?: LocalizedDescription | undefined;
  slug: string;
  basePrice: number;
  imageUrls: string[];
  flags: ProductFlags;
  discount?: DiscountConfig | undefined;
  type: ProductType;
  isAvailable: boolean;
  activeRecipeId?: Types.ObjectId | undefined;
}

export interface ProductUpdateInput {
  categoryId?: Types.ObjectId | undefined;
  name?: LocalizedText | undefined;
  description?: LocalizedDescription | undefined;
  slug?: string | undefined;
  basePrice?: number | undefined;
  imageUrls?: string[] | undefined;
  flags?: ProductFlags | undefined;
  discount?: DiscountConfig | null | undefined;
  type?: ProductType | undefined;
  isAvailable?: boolean | undefined;
}

export interface ProductListFilter {
  categoryIds?: Types.ObjectId[] | undefined;
  categoryId?: Types.ObjectId | undefined;
  type?: ProductType | undefined;
  isAvailable?: boolean | undefined;
}

export interface ProductListOptions {
  page: number;
  limit: number;
}

export interface ProductListResult {
  items: ProductDocument[];
  total: number;
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

export async function createProduct(
  input: ProductCreateInput,
  session?: ClientSession
): Promise<ProductDocument> {
  const document = {
    ...(input._id === undefined ? {} : { _id: input._id }),
    categoryId: input.categoryId,
    name: input.name,
    ...(input.description === undefined ? {} : { description: input.description }),
    slug: input.slug,
    basePrice: input.basePrice,
    imageUrls: input.imageUrls,
    flags: input.flags,
    ...(input.discount === undefined ? {} : { discount: input.discount }),
    type: input.type,
    isAvailable: input.isAvailable,
    ...(input.activeRecipeId === undefined ? {} : { activeRecipeId: input.activeRecipeId })
  };

  try {
    const [created] = await ProductModel.create([document], session ? { session } : {});
    if (!created) throw new Error('Product creation returned no document');
    return created;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Product slug already exists', 'SLUG_CONFLICT');
    }
    throw error;
  }
}

export async function findProductById(
  productId: string | Types.ObjectId,
  session?: ClientSession
): Promise<ProductDocument | null> {
  if (typeof productId === 'string' && !isObjectIdString(productId)) return null;
  const query = ProductModel.findById(productId);
  if (session) query.session(session);
  return query.exec();
}

export async function findProductBySlug(slug: string): Promise<ProductDocument | null> {
  return ProductModel.findOne({ slug: slug.trim().toLowerCase() }).exec();
}

export async function listProducts(
  filter: ProductListFilter,
  options: ProductListOptions
): Promise<ProductListResult> {
  const query: Record<string, unknown> = {};

  if (filter.categoryIds !== undefined) {
    query.categoryId = { $in: filter.categoryIds };
  }
  if (filter.categoryId !== undefined) {
    query.categoryId = filter.categoryId;
  }
  if (filter.type !== undefined) {
    query.type = filter.type;
  }
  if (filter.isAvailable !== undefined) {
    query.isAvailable = filter.isAvailable;
  }
  // Only completed products (those with an active recipe linkage) are exposed by Catalog reads.
  query.activeRecipeId = { $exists: true, $ne: null };

  const skip = (options.page - 1) * options.limit;
  const [items, total] = await Promise.all([
    ProductModel.find(query)
      .sort({ createdAt: -1, _id: 1 })
      .skip(skip)
      .limit(options.limit)
      .exec(),
    ProductModel.countDocuments(query).exec()
  ]);

  return { items, total };
}

export async function updateProduct(
  productId: string | Types.ObjectId,
  updates: ProductUpdateInput
): Promise<ProductDocument | null> {
  if (typeof productId === 'string' && !isObjectIdString(productId)) return null;
  if (Object.keys(updates).length === 0) return findProductById(productId);

  const setFields: Record<string, unknown> = {};
  const unsetFields: Record<string, 1> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    if (key === 'discount' && value === null) {
      unsetFields.discount = 1;
      continue;
    }
    setFields[key] = value;
  }

  const update: Record<string, unknown> = {};
  if (Object.keys(setFields).length > 0) update.$set = setFields;
  if (Object.keys(unsetFields).length > 0) update.$unset = unsetFields;
  if (Object.keys(update).length === 0) return findProductById(productId);

  try {
    return await ProductModel.findByIdAndUpdate(productId, update, {
      returnDocument: 'after',
      runValidators: true
    }).exec();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Product slug already exists', 'SLUG_CONFLICT');
    }
    throw error;
  }
}

export async function deactivateProduct(
  productId: string | Types.ObjectId
): Promise<ProductDocument | null> {
  if (typeof productId === 'string' && !isObjectIdString(productId)) return null;
  return ProductModel.findOneAndUpdate(
    { _id: productId, activeRecipeId: { $exists: true, $ne: null } },
    { $set: { isAvailable: false } },
    { returnDocument: 'after', runValidators: true }
  ).exec();
}
