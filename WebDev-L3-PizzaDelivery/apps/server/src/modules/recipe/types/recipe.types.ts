import type { Types } from 'mongoose';
import type { MeasurementUnit } from '@oibsip/shared-types';

// Approved Group 2 recipe units (docs/database/database-schema.md section 7).
export const RECIPE_UNITS = ['piece', 'gram', 'milliliter'] as const satisfies readonly MeasurementUnit[];

export const RECIPE_LIST_DEFAULT_PAGE = 1;
export const RECIPE_LIST_DEFAULT_LIMIT = 20;
export const RECIPE_LIST_MAX_LIMIT = 100;

export type RecipeUnit = (typeof RECIPE_UNITS)[number];

export interface RecipeIngredient {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: RecipeUnit;
}

export interface Recipe {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  version: number;
  ingredients: RecipeIngredient[];
  isActive: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface RecipeIngredientResponse {
  ingredientId: string;
  quantity: number;
  unit: RecipeUnit;
}

export interface RecipeResponse {
  id: string;
  productId: string;
  version: number;
  ingredients: RecipeIngredientResponse[];
  isActive: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecipePaginationResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface RecipeListResponse {
  items: RecipeResponse[];
  pagination: RecipePaginationResponse;
}
