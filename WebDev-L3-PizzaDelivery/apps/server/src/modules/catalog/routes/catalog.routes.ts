import { Router, type Request } from 'express';
import { AppError } from '../../../shared/errors/app-error.js';
import { validate } from '../../../middleware/validate.js';
import { authenticate, getRequestAuth } from '../../../middleware/authenticate.js';
import { authorize, authorizeRoles } from '../../../middleware/authorize.js';
import { authenticatedRateLimiter } from '../../../middleware/rate-limit.js';
import {
  adminProductListRequestSchema,
  categoryCreateRequestSchema,
  categoryIdParamsRequestSchema,
  categoryUpdateRequestSchema,
  productCreateRequestSchema,
  productIdParamsRequestSchema,
  productListRequestSchema,
  productUpdateRequestSchema,
  type AdminProductListQuery,
  type CategoryCreateBody,
  type CategoryUpdateBody,
  type ProductCreateBody,
  type ProductUpdateBody,
  type PublicProductListQuery
} from '../validators/catalog.schemas.js';
import { createCatalogService, type CatalogService } from '../services/catalog.service.js';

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
    throw new Error(`Catalog handler reached without validated ${part}`);
  }
  return value as T;
}

interface ProductIdParams {
  productId: string;
}

interface CategoryIdParams {
  categoryId: string;
}

export function createCatalogRouter(service: CatalogService = createCatalogService()): Router {
  const router = Router();

  router.get('/categories', async (_req, res) => {
    const items = await service.listPublicCategories();
    res.status(200).json({ success: true, message: 'Categories retrieved', data: { items } });
  });

  router.get(
    '/products',
    validate(productListRequestSchema),
    async (req, res) => {
      const query = validatedPart<PublicProductListQuery>(req, 'query');
      const data = await service.listPublicProducts(query);
      res.status(200).json({ success: true, message: 'Products retrieved', data });
    }
  );

  router.get(
    '/products/:productId',
    validate(productIdParamsRequestSchema),
    async (req, res) => {
      const { productId } = validatedPart<ProductIdParams>(req, 'params');
      const product = await service.getPublicProduct(productId);
      res.status(200).json({ success: true, message: 'Product retrieved', data: { product } });
    }
  );

  return router;
}

export function createAdminCatalogRouter(service: CatalogService = createCatalogService()): Router {
  const router = Router();

  router.use(authenticate, authenticatedRateLimiter);

  router.get('/categories', authorizeRoles('admin'), async (_req, res) => {
    const items = await service.listAdminCategories();
    res.status(200).json({ success: true, message: 'Categories retrieved', data: { items } });
  });

  router.post(
    '/categories',
    authorize('Products.Create'),
    validate(categoryCreateRequestSchema),
    async (req, res) => {
      const body = validatedPart<CategoryCreateBody>(req, 'body');
      const category = await service.createCategory(body);
      res.status(201).json({ success: true, message: 'Category created', data: { category } });
    }
  );

  router.patch(
    '/categories/:categoryId',
    authorize('Products.Update'),
    validate(categoryUpdateRequestSchema),
    async (req, res) => {
      const { categoryId } = validatedPart<CategoryIdParams>(req, 'params');
      const body = validatedPart<CategoryUpdateBody>(req, 'body');
      const category = await service.updateCategory(categoryId, body);
      res.status(200).json({ success: true, message: 'Category updated', data: { category } });
    }
  );

  router.delete(
    '/categories/:categoryId',
    authorize('Products.Delete'),
    validate(categoryIdParamsRequestSchema),
    async (req, res) => {
      const { categoryId } = validatedPart<CategoryIdParams>(req, 'params');
      const category = await service.deactivateCategory(categoryId);
      res.status(200).json({ success: true, message: 'Category deactivated', data: { category } });
    }
  );

  router.get(
    '/products',
    authorizeRoles('admin'),
    validate(adminProductListRequestSchema),
    async (req, res) => {
      const query = validatedPart<AdminProductListQuery>(req, 'query');
      const data = await service.listAdminProducts(query);
      res.status(200).json({ success: true, message: 'Products retrieved', data });
    }
  );

  router.post(
    '/products',
    authorize('Products.Create'),
    authorize('Recipe.Manage'),
    validate(productCreateRequestSchema),
    async (req, res) => {
      const body = validatedPart<ProductCreateBody>(req, 'body');
      const auth = getRequestAuth(req);
      if (!auth) throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
      const product = await service.createProduct(body, auth.userId);
      res.status(201).json({ success: true, message: 'Product created', data: { product } });
    }
  );

  router.patch(
    '/products/:productId',
    authorize('Products.Update'),
    validate(productUpdateRequestSchema),
    async (req, res) => {
      const { productId } = validatedPart<ProductIdParams>(req, 'params');
      const body = validatedPart<ProductUpdateBody>(req, 'body');
      const product = await service.updateProduct(productId, body);
      res.status(200).json({ success: true, message: 'Product updated', data: { product } });
    }
  );

  router.delete(
    '/products/:productId',
    authorize('Products.Delete'),
    validate(productIdParamsRequestSchema),
    async (req, res) => {
      const { productId } = validatedPart<ProductIdParams>(req, 'params');
      const product = await service.deactivateProduct(productId);
      res.status(200).json({ success: true, message: 'Product deactivated', data: { product } });
    }
  );

  return router;
}
