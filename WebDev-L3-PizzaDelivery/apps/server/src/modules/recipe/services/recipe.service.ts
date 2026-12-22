import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import type { RecipeDocument } from '../models/recipe.model.js';
import * as recipeRepository from '../repositories/recipe.repository.js';
import * as recipeReferenceRepository from '../repositories/recipe-reference.repository.js';
import * as recipeActivationRepository from '../repositories/recipe-activation.repository.js';
import { validateAndConsolidateRecipeIngredients } from './recipe-validation.js';
import {
  objectIdSchema,
  recipeIdParamsSchema,
  recipeListQuerySchema,
  recipeProductIdParamsSchema,
  recipeVersionCreateInputSchema,
  recipeVersionLookupSchema
} from '../validators/recipe.schemas.js';
import type {
  RecipeListResponse,
  RecipePaginationResponse,
  RecipeResponse
} from '../types/recipe.types.js';

export const RECIPE_VERSION_MAX_ATTEMPTS = 3;

export interface RecipeOperationOptions {
  session?: ClientSession | undefined;
}

export interface RecipeServiceDependencies {
  recipeRepository: Pick<
    typeof recipeRepository,
    | 'createRecipe'
    | 'findLatestRecipeVersion'
    | 'findRecipeById'
    | 'findRecipeVersion'
    | 'listRecipesByProduct'
  >;
  recipeReferenceRepository: Pick<
    typeof recipeReferenceRepository,
    'findProductById' | 'findIngredientsByIds' | 'isAuthorizedAdmin'
  >;
  recipeActivationRepository: Pick<typeof recipeActivationRepository, 'activateRecipeVersion'>;
}

const defaultDependencies: RecipeServiceDependencies = {
  recipeRepository,
  recipeReferenceRepository,
  recipeActivationRepository
};

function pagination(page: number, limit: number, total: number): RecipePaginationResponse {
  return { page, limit, total, totalPages: total === 0 ? 0 : Math.ceil(total / limit) };
}

function toRecipeResponse(document: RecipeDocument): RecipeResponse {
  return {
    id: document._id.toString(),
    productId: document.productId.toString(),
    version: document.version,
    ingredients: document.ingredients.map((line) => ({
      ingredientId: line.ingredientId.toString(),
      quantity: line.quantity,
      unit: line.unit
    })),
    isActive: document.isActive,
    createdBy: document.createdBy.toString(),
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

export class RecipeService {
  constructor(private readonly dependencies: RecipeServiceDependencies = defaultDependencies) {}

  async createRecipeVersion(
    rawProductId: string,
    rawInput: unknown,
    rawCreatedBy: string,
    options?: RecipeOperationOptions
  ): Promise<RecipeResponse> {
    const { productId } = recipeProductIdParamsSchema.parse({ productId: rawProductId });
    const input = recipeVersionCreateInputSchema.parse(rawInput);
    const createdBy = new Types.ObjectId(objectIdSchema.parse(rawCreatedBy));
    const session = options?.session;

    const actorIsAdmin = session
      ? await this.dependencies.recipeReferenceRepository.isAuthorizedAdmin(createdBy, session)
      : await this.dependencies.recipeReferenceRepository.isAuthorizedAdmin(createdBy);
    if (!actorIsAdmin) {
      throw new AppError(
        403,
        'Authorized admin account required',
        'RECIPE_ACTOR_NOT_AUTHORIZED'
      );
    }

    const productObjectId = new Types.ObjectId(productId);
    const product = session
      ? await this.dependencies.recipeReferenceRepository.findProductById(
          productObjectId,
          session
        )
      : await this.dependencies.recipeReferenceRepository.findProductById(productObjectId);
    if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');

    const draftIngredients = input.ingredients.map((line) => ({
      ingredientId: new Types.ObjectId(line.ingredientId),
      quantity: line.quantity,
      unit: line.unit
    }));
    const uniqueIngredientIds = [
      ...new Map(
        draftIngredients.map((line) => [line.ingredientId.toString(), line.ingredientId])
      ).values()
    ];
    const ingredientReferences = session
      ? await this.dependencies.recipeReferenceRepository.findIngredientsByIds(
          uniqueIngredientIds,
          session
        )
      : await this.dependencies.recipeReferenceRepository.findIngredientsByIds(
          uniqueIngredientIds
        );
    const ingredients = validateAndConsolidateRecipeIngredients(
      draftIngredients,
      ingredientReferences
    );

    for (let attempt = 0; attempt < RECIPE_VERSION_MAX_ATTEMPTS; attempt += 1) {
      const latestVersion = session
        ? await this.dependencies.recipeRepository.findLatestRecipeVersion(product._id, session)
        : await this.dependencies.recipeRepository.findLatestRecipeVersion(product._id);
      const version = (latestVersion ?? 0) + 1;
      try {
        const inputDocument = {
          productId: product._id,
          version,
          ingredients,
          isActive: false,
          createdBy
        };
        const created = session
          ? await this.dependencies.recipeRepository.createRecipe(inputDocument, session)
          : await this.dependencies.recipeRepository.createRecipe(inputDocument);
        return toRecipeResponse(created);
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // Another concurrent version creation claimed this version number; recompute max+1.
      }
    }

    throw new AppError(
      409,
      'Recipe version conflict; retry the operation',
      'RECIPE_VERSION_CONFLICT'
    );
  }

  async listProductRecipes(
    rawProductId: string,
    rawQuery: unknown = {}
  ): Promise<RecipeListResponse> {
    const { productId } = recipeProductIdParamsSchema.parse({ productId: rawProductId });
    const query = recipeListQuerySchema.parse(rawQuery);
    const productObjectId = new Types.ObjectId(productId);

    const product = await this.dependencies.recipeReferenceRepository.findProductById(
      productObjectId
    );
    if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');

    const result = await this.dependencies.recipeRepository.listRecipesByProduct(
      productObjectId,
      { page: query.page, limit: query.limit }
    );
    return {
      items: result.items.map(toRecipeResponse),
      pagination: pagination(query.page, query.limit, result.total)
    };
  }

  async getRecipe(rawRecipeId: string): Promise<RecipeResponse> {
    const { recipeId } = recipeIdParamsSchema.parse({ recipeId: rawRecipeId });
    const document = await this.dependencies.recipeRepository.findRecipeById(recipeId);
    if (!document) throw new AppError(404, 'Recipe not found', 'RECIPE_NOT_FOUND');
    return toRecipeResponse(document);
  }

  async activateRecipe(
    rawRecipeId: string,
    options?: RecipeOperationOptions
  ): Promise<RecipeResponse> {
    const { recipeId } = recipeIdParamsSchema.parse({ recipeId: rawRecipeId });
    const recipeObjectId = new Types.ObjectId(recipeId);
    const session = options?.session;
    const outcome = session
      ? await this.dependencies.recipeActivationRepository.activateRecipeVersion(
          recipeObjectId,
          session
        )
      : await this.dependencies.recipeActivationRepository.activateRecipeVersion(recipeObjectId);
    if (outcome.status === 'recipe_not_found') {
      throw new AppError(404, 'Recipe not found', 'RECIPE_NOT_FOUND');
    }
    if (outcome.status === 'product_not_found') {
      throw new AppError(404, 'Product not found for recipe', 'PRODUCT_NOT_FOUND');
    }
    return toRecipeResponse(outcome.recipe);
  }

  // Cart-side compatibility: cart items retain recipeId + recipeVersion. Both active and
  // inactive historical versions remain resolvable; the returned productId lets Cart validate
  // the item's productId/recipeId relationship.
  async resolveRecipeVersion(
    rawRecipeId: string,
    rawVersion: unknown
  ): Promise<RecipeResponse> {
    const { recipeId, version } = recipeVersionLookupSchema.parse({
      recipeId: rawRecipeId,
      version: rawVersion
    });
    const document = await this.dependencies.recipeRepository.findRecipeVersion(
      new Types.ObjectId(recipeId),
      version
    );
    if (!document) {
      throw new AppError(404, 'Recipe version not found', 'RECIPE_VERSION_NOT_FOUND');
    }
    return toRecipeResponse(document);
  }
}

export function createRecipeService(
  dependencies: RecipeServiceDependencies = defaultDependencies
): RecipeService {
  return new RecipeService(dependencies);
}
