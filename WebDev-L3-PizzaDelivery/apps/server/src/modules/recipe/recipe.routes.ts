import { Router, type Request } from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { validate } from '../../middleware/validate.js';
import { authenticate, getRequestAuth } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { authenticatedRateLimiter } from '../../middleware/rate-limit.js';
import {
  recipeActivateRequestSchema,
  recipeByIdRequestSchema,
  recipeListRequestSchema,
  recipeVersionCreateRequestSchema,
  type RecipeListQuery,
  type RecipeProductIdParams,
  type RecipeVersionCreateInput
} from './validators/recipe.schemas.js';
import { createRecipeService, type RecipeService } from './services/recipe.service.js';

interface ValidatedRequestData {
  body?: unknown;
  params?: unknown;
  query?: unknown;
}

interface RequestWithValidated {
  validated?: ValidatedRequestData;
}

// Reads the typed output produced by the `validate` middleware without re-running schema
// validation. The middleware parsed this part with the route's schema immediately before the
// handler, so the assertion reflects a verified runtime boundary.
function validatedPart<T>(req: Request, part: keyof ValidatedRequestData): T {
  const validated = (req as Request & RequestWithValidated).validated;
  const value = validated?.[part];
  if (value === undefined) {
    throw new Error(`Recipe handler reached without validated ${part}`);
  }
  return value as T;
}

function requireAuth(req: Request) {
  const auth = getRequestAuth(req);
  if (!auth) throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
  return auth;
}

// The internal Recipe service reports persisted-actor eligibility as
// RECIPE_ACTOR_NOT_AUTHORIZED. At the HTTP boundary the approved contract maps that condition
// to the standard 403 FORBIDDEN envelope.
async function mapRecipeBoundaryError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AppError && error.code === 'RECIPE_ACTOR_NOT_AUTHORIZED') {
      throw new AppError(403, 'Forbidden', 'FORBIDDEN');
    }
    throw error;
  }
}

interface RecipeIdParams {
  recipeId: string;
}

export function createProductRecipeRouter(
  service: RecipeService = createRecipeService()
): Router {
  const router = Router();

  router.post(
    '/products/:productId/recipes',
    authenticate,
    authenticatedRateLimiter,
    authorize('Recipe.Manage'),
    validate(recipeVersionCreateRequestSchema),
    async (req, res) => {
      const { productId } = validatedPart<RecipeProductIdParams>(req, 'params');
      const body = validatedPart<RecipeVersionCreateInput>(req, 'body');
      const auth = requireAuth(req);
      const recipe = await mapRecipeBoundaryError(() =>
        service.createRecipeVersion(productId, body, auth.userId)
      );
      res.status(201).json({
        success: true,
        message: 'Recipe version created',
        data: { recipe }
      });
    }
  );

  router.get(
    '/products/:productId/recipes',
    authenticate,
    authenticatedRateLimiter,
    authorize('Recipe.Read'),
    validate(recipeListRequestSchema),
    async (req, res) => {
      const { productId } = validatedPart<RecipeProductIdParams>(req, 'params');
      const query = validatedPart<RecipeListQuery>(req, 'query');
      const data = await service.listProductRecipes(productId, query);
      res.status(200).json({ success: true, message: 'Recipes retrieved', data });
    }
  );

  return router;
}

export function createRecipeRouter(service: RecipeService = createRecipeService()): Router {
  const router = Router();

  router.get(
    '/:recipeId',
    authenticate,
    authenticatedRateLimiter,
    authorize('Recipe.Read'),
    validate(recipeByIdRequestSchema),
    async (req, res) => {
      const { recipeId } = validatedPart<RecipeIdParams>(req, 'params');
      const recipe = await service.getRecipe(recipeId);
      res.status(200).json({
        success: true,
        message: 'Recipe retrieved',
        data: { recipe }
      });
    }
  );

  router.post(
    '/:recipeId/activate',
    authenticate,
    authenticatedRateLimiter,
    authorize('Recipe.Manage'),
    validate(recipeActivateRequestSchema),
    async (req, res) => {
      const { recipeId } = validatedPart<RecipeIdParams>(req, 'params');
      const recipe = await service.activateRecipe(recipeId);
      res.status(200).json({
        success: true,
        message: 'Recipe activated',
        data: { recipe }
      });
    }
  );

  return router;
}
