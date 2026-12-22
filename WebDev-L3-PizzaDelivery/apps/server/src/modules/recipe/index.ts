// Recipe Management & Activation domain and HTTP routes.
// Database invariants are approved (Group 2); the external HTTP baseline is implemented in
// docs/api/api-contract.md section 6.8.
export { RecipeModel, recipeSchema } from './models/recipe.model.js';
export type { RecipeDocument } from './models/recipe.model.js';
export {
  createRecipeService,
  RecipeService,
  RECIPE_VERSION_MAX_ATTEMPTS
} from './services/recipe.service.js';
export type {
  RecipeOperationOptions,
  RecipeServiceDependencies
} from './services/recipe.service.js';
export { createProductRecipeRouter, createRecipeRouter } from './recipe.routes.js';
export {
  validateAndConsolidateRecipeIngredients
} from './services/recipe-validation.js';
export type {
  RecipeIngredientDraft,
  RecipeIngredientReference
} from './services/recipe-validation.js';
export * as recipeRepository from './repositories/recipe.repository.js';
export * as recipeReferenceRepository from './repositories/recipe-reference.repository.js';
export * as recipeActivationRepository from './repositories/recipe-activation.repository.js';
export type { RecipeActivationOutcome } from './repositories/recipe-activation.repository.js';
export {
  RECIPE_LIST_DEFAULT_LIMIT,
  RECIPE_LIST_DEFAULT_PAGE,
  RECIPE_LIST_MAX_LIMIT,
  RECIPE_UNITS
} from './types/recipe.types.js';
export type {
  Recipe,
  RecipeIngredient,
  RecipeIngredientResponse,
  RecipeListResponse,
  RecipePaginationResponse,
  RecipeResponse,
  RecipeUnit
} from './types/recipe.types.js';
export type {
  RecipeIdParams,
  RecipeIngredientInput,
  RecipeListQuery,
  RecipeProductIdParams,
  RecipeVersionCreateInput,
  RecipeVersionLookup
} from './validators/recipe.schemas.js';
