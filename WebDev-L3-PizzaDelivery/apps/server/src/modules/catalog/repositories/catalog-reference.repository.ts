import mongoose, { Types } from 'mongoose';
import type { LocalizedText } from '../types/catalog.types.js';

// Read-only views of the approved Group 2 collections owned by future modules (recipes and
// ingredients). Catalog only reads these collections to validate activeRecipeId and to expose
// product ingredient details; it never writes recipe or ingredient documents.

export interface RecipeIngredientLineRecord {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: string;
}

export interface RecipeRecord {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  version: number;
  ingredients: RecipeIngredientLineRecord[];
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IngredientRecord {
  _id: Types.ObjectId;
  name: LocalizedText;
  unit: string;
}

function recipesCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<RecipeRecord>('recipes');
}

function ingredientsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<IngredientRecord>('ingredients');
}

export async function findActiveRecipeById(
  recipeId: Types.ObjectId
): Promise<RecipeRecord | null> {
  return recipesCollection().findOne({ _id: recipeId, isActive: true });
}

export async function findIngredientsByIds(
  ingredientIds: Types.ObjectId[]
): Promise<Map<string, IngredientRecord>> {
  if (ingredientIds.length === 0) return new Map();
  const ingredients = await ingredientsCollection()
    .find({ _id: { $in: ingredientIds } })
    .toArray();
  return new Map(ingredients.map((ingredient) => [ingredient._id.toString(), ingredient]));
}
