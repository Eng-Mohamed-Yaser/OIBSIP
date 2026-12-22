import { Router, type Request } from 'express';
import { AppError } from '../../../shared/errors/app-error.js';
import { validate } from '../../../middleware/validate.js';
import { authenticate, getRequestAuth } from '../../../middleware/authenticate.js';
import { authorize } from '../../../middleware/authorize.js';
import { authenticatedRateLimiter } from '../../../middleware/rate-limit.js';
import {
  ingredientCreateRequestSchema,
  ingredientIdParamsRequestSchema,
  ingredientListRequestSchema,
  ingredientUpdateRequestSchema,
  stockAdjustmentRequestSchema,
  transactionListRequestSchema,
  type IngredientCreateInput,
  type IngredientIdParams,
  type IngredientListQuery,
  type IngredientUpdateInput,
  type StockAdjustmentBody,
  type TransactionListQuery
} from '../validators/inventory.schemas.js';
import { createInventoryService, type InventoryService } from '../services/inventory.service.js';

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
    throw new Error(`Inventory handler reached without validated ${part}`);
  }
  return value as T;
}

export function createAdminInventoryRouter(
  service: InventoryService = createInventoryService()
): Router {
  const router = Router();

  router.use(authenticate, authenticatedRateLimiter);

  router.get(
    '/',
    authorize('Inventory.Read'),
    validate(ingredientListRequestSchema),
    async (req, res) => {
      const query = validatedPart<IngredientListQuery>(req, 'query');
      const data = await service.listIngredients(query);
      res.status(200).json({ success: true, message: 'Ingredients retrieved', data });
    }
  );

  router.post(
    '/',
    authorize('Inventory.Manage'),
    validate(ingredientCreateRequestSchema),
    async (req, res) => {
      const body = validatedPart<IngredientCreateInput>(req, 'body');
      const ingredient = await service.createIngredient(body);
      res.status(201).json({ success: true, message: 'Ingredient created', data: { ingredient } });
    }
  );

  router.get(
    '/:ingredientId',
    authorize('Inventory.Read'),
    validate(ingredientIdParamsRequestSchema),
    async (req, res) => {
      const { ingredientId } = validatedPart<IngredientIdParams>(req, 'params');
      const ingredient = await service.getIngredient(ingredientId);
      res.status(200).json({ success: true, message: 'Ingredient retrieved', data: { ingredient } });
    }
  );

  router.patch(
    '/:ingredientId',
    authorize('Inventory.Manage'),
    validate(ingredientUpdateRequestSchema),
    async (req, res) => {
      const { ingredientId } = validatedPart<IngredientIdParams>(req, 'params');
      const body = validatedPart<IngredientUpdateInput>(req, 'body');
      const ingredient = await service.updateIngredient(ingredientId, body);
      res.status(200).json({ success: true, message: 'Ingredient updated', data: { ingredient } });
    }
  );

  router.delete(
    '/:ingredientId',
    authorize('Inventory.Manage'),
    validate(ingredientIdParamsRequestSchema),
    async (req, res) => {
      const { ingredientId } = validatedPart<IngredientIdParams>(req, 'params');
      const ingredient = await service.deactivateIngredient(ingredientId);
      res.status(200).json({
        success: true,
        message: 'Ingredient deactivated',
        data: { ingredient }
      });
    }
  );

  router.post(
    '/:ingredientId/stock-adjustments',
    authorize('Inventory.Manage'),
    validate(stockAdjustmentRequestSchema),
    async (req, res) => {
      const { ingredientId } = validatedPart<IngredientIdParams>(req, 'params');
      const body = validatedPart<StockAdjustmentBody>(req, 'body');
      const auth = getRequestAuth(req);
      if (!auth) {
        throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
      }
      const data = await service.adjustStock(ingredientId, body, auth.userId);
      res.status(data.replayed ? 200 : 201).json({
        success: true,
        message: 'Stock adjusted',
        data
      });
    }
  );

  router.get(
    '/:ingredientId/transactions',
    authorize('Inventory.Read'),
    validate(transactionListRequestSchema),
    async (req, res) => {
      const { ingredientId } = validatedPart<IngredientIdParams>(req, 'params');
      const query = validatedPart<TransactionListQuery>(req, 'query');
      const data = await service.listIngredientTransactions(ingredientId, query);
      res.status(200).json({
        success: true,
        message: 'Inventory transactions retrieved',
        data
      });
    }
  );

  return router;
}
