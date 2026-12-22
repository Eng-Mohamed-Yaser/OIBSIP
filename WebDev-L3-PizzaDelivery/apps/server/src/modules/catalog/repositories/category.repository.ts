import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { CategoryModel, type CategoryDocument } from '../models/category.model.js';
import type { LocalizedDescription, LocalizedText } from '../types/catalog.types.js';

export interface CategoryCreateInput {
  name: LocalizedText;
  description?: LocalizedDescription | undefined;
  slug: string;
  imageUrl?: string | undefined;
  isActive?: boolean | undefined;
  sortOrder?: number | undefined;
}

export interface CategoryUpdateInput {
  name?: LocalizedText | undefined;
  description?: LocalizedDescription | undefined;
  slug?: string | undefined;
  imageUrl?: string | undefined;
  isActive?: boolean | undefined;
  sortOrder?: number | undefined;
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

export async function createCategory(input: CategoryCreateInput): Promise<CategoryDocument> {
  const document = {
    name: input.name,
    ...(input.description === undefined ? {} : { description: input.description }),
    slug: input.slug,
    ...(input.imageUrl === undefined ? {} : { imageUrl: input.imageUrl }),
    ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
    ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder })
  };

  try {
    return await CategoryModel.create(document);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Category slug already exists', 'SLUG_CONFLICT');
    }
    throw error;
  }
}

export async function findCategoryById(
  categoryId: string | Types.ObjectId
): Promise<CategoryDocument | null> {
  if (typeof categoryId === 'string' && !isObjectIdString(categoryId)) return null;
  return CategoryModel.findById(categoryId).exec();
}

export async function findCategoryBySlug(slug: string): Promise<CategoryDocument | null> {
  return CategoryModel.findOne({ slug: slug.trim().toLowerCase() }).exec();
}

export async function findCategoriesByIds(
  categoryIds: Types.ObjectId[]
): Promise<CategoryDocument[]> {
  if (categoryIds.length === 0) return [];
  return CategoryModel.find({ _id: { $in: categoryIds } }).exec();
}

export async function listCategories(options: { activeOnly: boolean }): Promise<CategoryDocument[]> {
  const filter = options.activeOnly ? { isActive: true } : {};
  return CategoryModel.find(filter).sort({ sortOrder: 1, 'name.en': 1, _id: 1 }).exec();
}

export async function listActiveCategoryIds(): Promise<Types.ObjectId[]> {
  const categories = await CategoryModel.find({ isActive: true }).select('_id').lean().exec();
  return categories.map((category) => category._id);
}

export async function updateCategory(
  categoryId: string | Types.ObjectId,
  updates: CategoryUpdateInput
): Promise<CategoryDocument | null> {
  if (typeof categoryId === 'string' && !isObjectIdString(categoryId)) return null;
  if (Object.keys(updates).length === 0) return findCategoryById(categoryId);

  try {
    return await CategoryModel.findByIdAndUpdate(
      categoryId,
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    ).exec();
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Category slug already exists', 'SLUG_CONFLICT');
    }
    throw error;
  }
}

export async function deactivateCategory(
  categoryId: string | Types.ObjectId
): Promise<CategoryDocument | null> {
  if (typeof categoryId === 'string' && !isObjectIdString(categoryId)) return null;
  return CategoryModel.findByIdAndUpdate(
    categoryId,
    { $set: { isActive: false } },
    { returnDocument: 'after', runValidators: true }
  ).exec();
}
