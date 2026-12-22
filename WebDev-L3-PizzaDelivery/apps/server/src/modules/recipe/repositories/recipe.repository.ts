import { Types, type ClientSession } from 'mongoose';
import { RecipeModel, type RecipeDocument } from '../models/recipe.model.js';
import type { RecipeIngredient } from '../types/recipe.types.js';

export interface RecipeCreateData {
  productId: Types.ObjectId;
  version: number;
  ingredients: RecipeIngredient[];
  isActive: boolean;
  createdBy: Types.ObjectId;
}

export interface RecipeListOptions {
  page: number;
  limit: number;
}

export interface RecipeListResult {
  items: RecipeDocument[];
  total: number;
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

export async function createRecipe(
  input: RecipeCreateData,
  session?: ClientSession
): Promise<RecipeDocument> {
  const document = {
    productId: input.productId,
    version: input.version,
    ingredients: input.ingredients,
    isActive: input.isActive,
    createdBy: input.createdBy
  };
  const [created] = await RecipeModel.create([document], session ? { session } : {});
  if (!created) throw new Error('Recipe creation returned no document');
  return created;
}

export async function findLatestRecipeVersion(
  productId: Types.ObjectId,
  session?: ClientSession
): Promise<number | null> {
  const query = RecipeModel.findOne({ productId })
    .sort({ version: -1 })
    .select('version')
    .lean();
  if (session) query.session(session);
  const latest = await query.exec();
  return latest ? latest.version : null;
}

export async function findRecipeById(
  recipeId: string | Types.ObjectId,
  session?: ClientSession
): Promise<RecipeDocument | null> {
  if (typeof recipeId === 'string' && !isObjectIdString(recipeId)) return null;
  const query = RecipeModel.findById(recipeId);
  if (session) query.session(session);
  return query.exec();
}

export async function findRecipeVersion(
  recipeId: Types.ObjectId,
  version: number,
  session?: ClientSession
): Promise<RecipeDocument | null> {
  const query = RecipeModel.findOne({ _id: recipeId, version });
  if (session) query.session(session);
  return query.exec();
}

export async function listRecipesByProduct(
  productId: Types.ObjectId,
  options: RecipeListOptions,
  session?: ClientSession
): Promise<RecipeListResult> {
  const filter = { productId };
  const skip = (options.page - 1) * options.limit;
  const findQuery = RecipeModel.find(filter)
    .sort({ version: -1, _id: 1 })
    .skip(skip)
    .limit(options.limit);
  const countQuery = RecipeModel.countDocuments(filter);
  if (session) {
    findQuery.session(session);
    countQuery.session(session);
  }
  const [items, total] = await Promise.all([findQuery.exec(), countQuery.exec()]);

  return { items, total };
}
