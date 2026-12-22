import { Types } from 'mongoose';
import { IngredientModel, type IngredientDocument } from '../models/ingredient.model.js';
import type {
  IngredientCategory,
  IngredientPricing,
  IngredientUnit,
  LocalizedText
} from '../types/inventory.types.js';

export interface IngredientCreateData {
  name: LocalizedText;
  category: IngredientCategory;
  unit: IngredientUnit;
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  pricing: IngredientPricing;
  isAvailable: boolean;
}

export interface IngredientUpdateData {
  name?: LocalizedText | undefined;
  category?: IngredientCategory | undefined;
  unit?: IngredientUnit | undefined;
  lowStockThreshold?: number | undefined;
  pricing?: IngredientPricing | undefined;
}

export interface IngredientListFilter {
  category?: IngredientCategory | undefined;
  isAvailable?: boolean | undefined;
}

export interface IngredientListOptions {
  page: number;
  limit: number;
}

export interface IngredientListResult {
  items: IngredientDocument[];
  total: number;
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

export async function createIngredient(input: IngredientCreateData): Promise<IngredientDocument> {
  return IngredientModel.create(input);
}

export async function findIngredientById(
  ingredientId: string | Types.ObjectId
): Promise<IngredientDocument | null> {
  if (typeof ingredientId === 'string' && !isObjectIdString(ingredientId)) return null;
  return IngredientModel.findById(ingredientId).exec();
}

export async function listIngredients(
  filter: IngredientListFilter,
  options: IngredientListOptions
): Promise<IngredientListResult> {
  const query: Record<string, unknown> = {};
  if (filter.category !== undefined) query.category = filter.category;
  if (filter.isAvailable !== undefined) query.isAvailable = filter.isAvailable;

  const skip = (options.page - 1) * options.limit;
  const [items, total] = await Promise.all([
    IngredientModel.find(query)
      .sort({ 'name.en': 1, _id: 1 })
      .skip(skip)
      .limit(options.limit)
      .exec(),
    IngredientModel.countDocuments(query).exec()
  ]);

  return { items, total };
}

// Loads and saves the document so Mongoose document-level cross-field validation runs on
// metadata updates. Stock quantities are never mutated here; they change only through the
// transactional stock-adjustment path that writes an inventory ledger entry.
export async function updateIngredient(
  ingredientId: string | Types.ObjectId,
  updates: IngredientUpdateData
): Promise<IngredientDocument | null> {
  if (typeof ingredientId === 'string' && !isObjectIdString(ingredientId)) return null;
  const document = await IngredientModel.findById(ingredientId).exec();
  if (!document) return null;

  if (updates.name !== undefined) document.name = updates.name;
  if (updates.category !== undefined) document.category = updates.category;
  if (updates.unit !== undefined) document.unit = updates.unit;
  if (updates.lowStockThreshold !== undefined) document.lowStockThreshold = updates.lowStockThreshold;
  if (updates.pricing !== undefined) document.pricing = updates.pricing;

  return document.save();
}

export async function deactivateIngredient(
  ingredientId: string | Types.ObjectId
): Promise<IngredientDocument | null> {
  if (typeof ingredientId === 'string' && !isObjectIdString(ingredientId)) return null;
  return IngredientModel.findByIdAndUpdate(
    ingredientId,
    { $set: { isAvailable: false } },
    { returnDocument: 'after', runValidators: true }
  ).exec();
}
