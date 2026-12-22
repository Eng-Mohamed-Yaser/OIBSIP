import mongoose, { Types, type ClientSession } from 'mongoose';
import type { RecipeUnit } from '../types/recipe.types.js';

// Read-only reference checks against approved Group 2 collections plus the single approved
// cross-collection write: products.activeRecipeId during transactional activation. Recipe
// documents are written only through the recipe repositories.

export interface ProductReferenceRecord {
  _id: Types.ObjectId;
  activeRecipeId?: Types.ObjectId;
}

export interface IngredientReferenceRecord {
  _id: Types.ObjectId;
  unit: string;
}

interface UserReferenceRecord {
  _id: Types.ObjectId;
  role: string;
  status: string;
  emailVerified: boolean;
}

function productsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<ProductReferenceRecord & { updatedAt: Date }>('products');
}

function ingredientsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<IngredientReferenceRecord & { unit: RecipeUnit }>('ingredients');
}

function usersCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection<UserReferenceRecord>('users');
}

export async function findProductById(
  productId: Types.ObjectId,
  session?: ClientSession
): Promise<ProductReferenceRecord | null> {
  return productsCollection().findOne(
    { _id: productId },
    { projection: { _id: 1, activeRecipeId: 1 }, ...(session ? { session } : {}) }
  );
}

export async function findIngredientsByIds(
  ingredientIds: Types.ObjectId[],
  session?: ClientSession
): Promise<Map<string, IngredientReferenceRecord>> {
  if (ingredientIds.length === 0) return new Map();
  const ingredients = await ingredientsCollection()
    .find(
      { _id: { $in: ingredientIds } },
      { projection: { _id: 1, unit: 1 }, ...(session ? { session } : {}) }
    )
    .toArray();
  return new Map(ingredients.map((ingredient) => [ingredient._id.toString(), ingredient]));
}

export async function isAuthorizedAdmin(
  userId: Types.ObjectId,
  session?: ClientSession
): Promise<boolean> {
  const found = await usersCollection().findOne(
    { _id: userId, role: 'admin', status: 'active', emailVerified: true },
    { projection: { _id: 1 }, ...(session ? { session } : {}) }
  );
  return found !== null;
}

export async function updateProductActiveRecipe(
  productId: Types.ObjectId,
  recipeId: Types.ObjectId,
  session: ClientSession
): Promise<boolean> {
  const result = await productsCollection().updateOne(
    { _id: productId },
    { $set: { activeRecipeId: recipeId, updatedAt: new Date() } },
    { session }
  );
  return result.matchedCount === 1;
}
