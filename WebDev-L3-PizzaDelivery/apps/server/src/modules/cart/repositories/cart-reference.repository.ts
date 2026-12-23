import mongoose, { Types, type ClientSession } from 'mongoose';
import type { ProductType } from '@oibsip/shared-types';
import type { DiscountConfig, LocalizedText } from '../../catalog/types/catalog.types.js';
import type { IngredientCategory, IngredientPricing, IngredientUnit } from '../../inventory/types/inventory.types.js';
import type { RecipeUnit } from '../../recipe/types/recipe.types.js';

// Read-only reference views of approved Group 2 collections. Cart and Checkout never write
// product, category, recipe, or ingredient documents; inventory balance writes are delegated to
// the Inventory reservation repository.

export interface ProductReferenceRecord {
  _id: Types.ObjectId;
  categoryId: Types.ObjectId;
  name: LocalizedText;
  type: ProductType;
  basePrice: number;
  discount?: DiscountConfig;
  isAvailable: boolean;
  activeRecipeId?: Types.ObjectId;
}

export interface CategoryReferenceRecord {
  _id: Types.ObjectId;
  isActive: boolean;
}

export interface RecipeReferenceRecord {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  version: number;
  ingredients: Array<{
    ingredientId: Types.ObjectId;
    quantity: number;
    unit: RecipeUnit;
  }>;
  isActive: boolean;
}

export interface IngredientReferenceRecord {
  _id: Types.ObjectId;
  name: LocalizedText;
  category: IngredientCategory;
  unit: IngredientUnit;
  pricing: IngredientPricing;
  isAvailable: boolean;
}

function database() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection is not established');
  return db;
}

export async function findProductById(
  productId: Types.ObjectId,
  session?: ClientSession
): Promise<ProductReferenceRecord | null> {
  return database()
    .collection<ProductReferenceRecord>('products')
    .findOne(
      { _id: productId },
      {
        projection: {
          _id: 1,
          categoryId: 1,
          name: 1,
          type: 1,
          basePrice: 1,
          discount: 1,
          isAvailable: 1,
          activeRecipeId: 1
        },
        ...(session ? { session } : {})
      }
    );
}

export async function findCategoryById(
  categoryId: Types.ObjectId,
  session?: ClientSession
): Promise<CategoryReferenceRecord | null> {
  return database()
    .collection<CategoryReferenceRecord>('categories')
    .findOne(
      { _id: categoryId },
      { projection: { _id: 1, isActive: 1 }, ...(session ? { session } : {}) }
    );
}

export async function findRecipeVersion(
  recipeId: Types.ObjectId,
  version: number,
  session?: ClientSession
): Promise<RecipeReferenceRecord | null> {
  return database()
    .collection<RecipeReferenceRecord>('recipes')
    .findOne(
      { _id: recipeId, version },
      {
        projection: {
          _id: 1,
          productId: 1,
          version: 1,
          ingredients: 1,
          isActive: 1
        },
        ...(session ? { session } : {})
      }
    );
}

export async function findIngredientsByIds(
  ingredientIds: Types.ObjectId[],
  session?: ClientSession
): Promise<Map<string, IngredientReferenceRecord>> {
  if (ingredientIds.length === 0) return new Map();
  const ingredients = await database()
    .collection<IngredientReferenceRecord>('ingredients')
    .find(
      { _id: { $in: ingredientIds } },
      {
        projection: {
          _id: 1,
          name: 1,
          category: 1,
          unit: 1,
          pricing: 1,
          isAvailable: 1
        },
        ...(session ? { session } : {})
      }
    )
    .toArray();
  return new Map(ingredients.map((ingredient) => [ingredient._id.toString(), ingredient]));
}
