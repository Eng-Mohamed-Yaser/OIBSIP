import express from 'express';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { notFoundHandler } from '../../middleware/not-found.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { createAdminCatalogRouter, createCatalogRouter } from '../catalog/routes/catalog.routes.js';
import { CategoryModel } from '../catalog/models/category.model.js';
import { ProductModel } from '../catalog/models/product.model.js';
import { createAuthRouter } from '../identity/auth.routes.js';
import { unconfiguredEmailSender } from '../identity/email/email-sender.js';
import { RefreshSessionModel } from '../identity/models/refresh-session.model.js';
import { UserModel } from '../identity/models/user.model.js';
import { argon2PasswordHasher } from '../identity/security/password.js';
import { ACCESS_TOKEN_COOKIE } from '../identity/security/cookies.js';
import { createAuthService } from '../identity/services/auth.service.js';
import { IngredientModel } from '../inventory/models/ingredient.model.js';
import {
  createProductRecipeRouter,
  createRecipeRouter
} from './recipe.routes.js';
import { RecipeModel } from './models/recipe.model.js';

const PASSWORD = 'Pizza1234';

const authService = createAuthService({
  emailSender: unconfiguredEmailSender,
  passwordHasher: argon2PasswordHasher
});

const app = express();
app.use(express.json());
app.use('/api/v1/auth', createAuthRouter(authService));
app.use('/api/v1/catalog', createCatalogRouter());
// Mirror the production mount order: Product Recipe routes are declared before the shared
// Catalog admin router with route-level middleware.
app.use('/api/v1/admin/catalog', createProductRecipeRouter());
app.use('/api/v1/admin/catalog', createAdminCatalogRouter());
app.use('/api/v1/admin/recipes', createRecipeRouter());
app.use(notFoundHandler);
app.use(errorHandler);

let passwordHash = '';
let sequence = 0;

function recipesCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('recipes');
}

function unique(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

function setCookiesOf(response: request.Response): string[] {
  const header = response.headers['set-cookie'] as string | string[] | undefined;
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [header];
}

function accessCookie(response: request.Response): string {
  const entry = setCookiesOf(response).find((cookie) => cookie.startsWith(`${ACCESS_TOKEN_COOKIE}=`));
  expect(entry, 'access token cookie').toBeDefined();
  return entry!.split(';')[0]!;
}

async function createAccount(email: string, role: 'customer' | 'admin') {
  return UserModel.create({
    firstName: role === 'admin' ? 'Admin' : 'Customer',
    lastName: 'User',
    email,
    passwordHash,
    role,
    status: 'active',
    emailVerified: true
  });
}

async function loginCookie(email: string): Promise<string> {
  const response = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(response.status).toBe(200);
  return accessCookie(response);
}

async function seedCategory() {
  return CategoryModel.create({
    name: { en: 'Pizzas', ar: 'بيتزا' },
    slug: unique('pizzas'),
    isActive: true,
    sortOrder: 1
  });
}

async function seedIngredient(nameEn = 'Mozzarella') {
  return IngredientModel.create({
    name: { en: nameEn, ar: 'جبنة' },
    category: 'cheese',
    unit: 'gram',
    stockQuantity: 500,
    reservedQuantity: 25,
    lowStockThreshold: 20,
    pricing: { unitQuantity: 100, unit: 'gram', price: 2500 },
    isAvailable: true
  });
}

function recipeInput(
  ingredientId: Types.ObjectId | string,
  quantity = 100,
  unit: 'gram' | 'piece' | 'milliliter' = 'gram'
) {
  return {
    ingredients: [{ ingredientId: ingredientId.toString(), quantity, unit }]
  };
}

async function createProductViaHttp(
  cookie: string,
  categoryId: Types.ObjectId,
  ingredientId: Types.ObjectId,
  overrides: Record<string, unknown> = {}
): Promise<{ id: string; activeRecipeId: string }> {
  const response = await request(app)
    .post('/api/v1/admin/catalog/products')
    .set({ Cookie: cookie })
    .send({
      categoryId: categoryId.toString(),
      name: { en: 'Margherita', ar: 'مارغريتا' },
      description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
      slug: unique('margherita'),
      basePrice: 12000,
      imageUrls: ['https://cdn.example.com/margherita.jpg'],
      flags: { new: true },
      type: 'ready_made',
      recipe: recipeInput(ingredientId, 200),
      ...overrides
    });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.product as { id: string; activeRecipeId: string };
}

beforeAll(async () => {
  await connectDatabase();
  await Promise.all([
    CategoryModel.init(),
    ProductModel.init(),
    RecipeModel.init(),
    IngredientModel.init(),
    UserModel.init(),
    RefreshSessionModel.init()
  ]);
  passwordHash = await argon2PasswordHasher.hash(PASSWORD);
});

beforeEach(async () => {
  await Promise.all([
    recipesCollection().deleteMany({}),
    ProductModel.deleteMany({}),
    CategoryModel.deleteMany({}),
    IngredientModel.deleteMany({}),
    UserModel.deleteMany({}),
    RefreshSessionModel.deleteMany({})
  ]);
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('recipe HTTP integration', () => {
  it('requires authentication and admin Recipe permissions on all four routes', async () => {
    const admin = await createAccount('admin@example.com', 'admin');
    await createAccount('customer@example.com', 'customer');
    const adminCookie = await loginCookie('admin@example.com');
    const customerCookie = await loginCookie('customer@example.com');
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const product = await createProductViaHttp(adminCookie, category._id, ingredient._id);

    const createResponse = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send(recipeInput(ingredient._id, 125));
    expect(createResponse.status, JSON.stringify(createResponse.body)).toBe(201);
    expect(createResponse.body).toMatchObject({
      success: true,
      message: 'Recipe version created',
      data: {
        recipe: {
          productId: product.id,
          version: 2,
          isActive: false,
          createdBy: admin._id.toString()
        }
      }
    });
    const recipeId = createResponse.body.data.recipe.id as string;

    const routes = [
      {
        method: 'post' as const,
        path: `/api/v1/admin/catalog/products/${product.id}/recipes`,
        body: recipeInput(ingredient._id, 150)
      },
      {
        method: 'get' as const,
        path: `/api/v1/admin/catalog/products/${product.id}/recipes`
      },
      { method: 'get' as const, path: `/api/v1/admin/recipes/${recipeId}` },
      { method: 'post' as const, path: `/api/v1/admin/recipes/${recipeId}/activate` }
    ];

    for (const route of routes) {
      const anonymous = await request(app)[route.method](route.path).send(route.body);
      expect(anonymous.status, `${route.method} ${route.path}`).toBe(401);
      expect(anonymous.body.data).toEqual({ code: 'UNAUTHENTICATED' });

      const customer = await request(app)[route.method](route.path)
        .set({ Cookie: customerCookie })
        .send(route.body);
      expect(customer.status, `${route.method} ${route.path}`).toBe(403);
      expect(customer.body.data).toEqual({ code: 'FORBIDDEN' });
    }

    const list = await request(app)
      .get(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie });
    expect(list.status).toBe(200);
    expect(list.body.message).toBe('Recipes retrieved');

    const detail = await request(app)
      .get(`/api/v1/admin/recipes/${recipeId}`)
      .set({ Cookie: adminCookie });
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      success: true,
      message: 'Recipe retrieved',
      data: { recipe: { id: recipeId, version: 2 } }
    });

    const activate = await request(app)
      .post(`/api/v1/admin/recipes/${recipeId}/activate`)
      .set({ Cookie: adminCookie });
    expect(activate.status).toBe(200);
    expect(activate.body).toMatchObject({
      success: true,
      message: 'Recipe activated',
      data: { recipe: { id: recipeId, isActive: true } }
    });
  });

  it('enforces strict validation, ingredient checks, and rejects mass assignment', async () => {
    await createAccount('admin@example.com', 'admin');
    const adminCookie = await loginCookie('admin@example.com');
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const product = await createProductViaHttp(adminCookie, category._id, ingredient._id);

    const invalidBodies: Array<Record<string, unknown>> = [
      { ingredients: [] },
      recipeInput(new Types.ObjectId(), 100),
      recipeInput(ingredient._id, 100, 'piece'),
      { ...recipeInput(ingredient._id), isActive: true },
      { ...recipeInput(ingredient._id), version: 2 },
      { ...recipeInput(ingredient._id), createdBy: new Types.ObjectId().toString() },
      { ...recipeInput(ingredient._id), productId: product.id },
      { ingredients: [{ ...recipeInput(ingredient._id).ingredients[0], extra: true }] }
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
        .set({ Cookie: adminCookie })
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.success).toBe(false);
    }

    const missingIngredient = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send(recipeInput(new Types.ObjectId(), 100));
    expect(missingIngredient.status).toBe(400);
    expect(missingIngredient.body.data).toEqual({ code: 'RECIPE_INGREDIENT_NOT_FOUND' });

    const unitMismatch = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send(recipeInput(ingredient._id, 100, 'piece'));
    expect(unitMismatch.status).toBe(400);
    expect(unitMismatch.body.data).toEqual({ code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' });

    const invalidProductId = await request(app)
      .get('/api/v1/admin/catalog/products/not-an-id/recipes')
      .set({ Cookie: adminCookie });
    expect(invalidProductId.status).toBe(400);

    const missingProduct = await request(app)
      .get(`/api/v1/admin/catalog/products/${new Types.ObjectId().toString()}/recipes`)
      .set({ Cookie: adminCookie });
    expect(missingProduct.status).toBe(404);
    expect(missingProduct.body.data).toEqual({ code: 'PRODUCT_NOT_FOUND' });

    for (const query of [{ limit: '101' }, { page: '0' }, { unknown: 'x' }]) {
      const invalidList = await request(app)
        .get(`/api/v1/admin/catalog/products/${product.id}/recipes`)
        .query(query)
        .set({ Cookie: adminCookie });
      expect(invalidList.status, JSON.stringify(query)).toBe(400);
    }

    const missingRecipeId = new Types.ObjectId().toString();
    const invalidGet = await request(app)
      .get('/api/v1/admin/recipes/not-an-id')
      .set({ Cookie: adminCookie });
    expect(invalidGet.status).toBe(400);

    const missingGet = await request(app)
      .get(`/api/v1/admin/recipes/${missingRecipeId}`)
      .set({ Cookie: adminCookie });
    expect(missingGet.status).toBe(404);
    expect(missingGet.body.data).toEqual({ code: 'RECIPE_NOT_FOUND' });

    const invalidActivate = await request(app)
      .post('/api/v1/admin/recipes/not-an-id/activate')
      .set({ Cookie: adminCookie });
    expect(invalidActivate.status).toBe(400);

    const missingActivate = await request(app)
      .post(`/api/v1/admin/recipes/${missingRecipeId}/activate`)
      .set({ Cookie: adminCookie });
    expect(missingActivate.status).toBe(404);
    expect(missingActivate.body.data).toEqual({ code: 'RECIPE_NOT_FOUND' });

    expect(await recipesCollection().countDocuments({ productId: new Types.ObjectId(product.id) })).toBe(1);
    const storedProduct = await ProductModel.findById(product.id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(product.activeRecipeId);
  });

  it('creates inactive versions, resolves history, activates and reactivates transactionally', async () => {
    const admin = await createAccount('admin@example.com', 'admin');
    const adminCookie = await loginCookie('admin@example.com');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const pepperoni = await seedIngredient('Pepperoni');
    const product = await createProductViaHttp(adminCookie, category._id, mozzarella._id);
    const initialRecipeId = product.activeRecipeId;

    const createV2 = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send({
        ingredients: [
          { ingredientId: mozzarella._id.toString(), quantity: 60, unit: 'gram' },
          { ingredientId: pepperoni._id.toString(), quantity: 30, unit: 'gram' },
          { ingredientId: mozzarella._id.toString(), quantity: 40, unit: 'gram' }
        ]
      });
    expect(createV2.status, JSON.stringify(createV2.body)).toBe(201);
    expect(createV2.body.data.recipe).toMatchObject({
      productId: product.id,
      version: 2,
      isActive: false,
      createdBy: admin._id.toString(),
      ingredients: [
        { ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' },
        { ingredientId: pepperoni._id.toString(), quantity: 30, unit: 'gram' }
      ]
    });
    const v2Id = createV2.body.data.recipe.id as string;

    const createV3 = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send(recipeInput(pepperoni._id, 45));
    expect(createV3.status).toBe(201);
    const v3Id = createV3.body.data.recipe.id as string;

    const defaultList = await request(app)
      .get(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie });
    expect(defaultList.status).toBe(200);
    expect(defaultList.body.data.items.map((item: { version: number }) => item.version)).toEqual([
      3, 2, 1
    ]);
    expect(defaultList.body.data.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 3,
      totalPages: 1
    });

    const paginated = await request(app)
      .get(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .query({ page: '1', limit: '2' })
      .set({ Cookie: adminCookie });
    expect(paginated.body.data.items.map((item: { version: number }) => item.version)).toEqual([
      3, 2
    ]);
    expect(paginated.body.data.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2
    });

    const activateV2 = await request(app)
      .post(`/api/v1/admin/recipes/${v2Id}/activate`)
      .set({ Cookie: adminCookie });
    expect(activateV2.status).toBe(200);
    expect(activateV2.body.data.recipe).toMatchObject({ id: v2Id, isActive: true });
    expect((await ProductModel.findById(product.id).lean().exec())?.activeRecipeId?.toString()).toBe(
      v2Id
    );

    const historyV1 = await request(app)
      .get(`/api/v1/admin/recipes/${initialRecipeId}`)
      .set({ Cookie: adminCookie });
    expect(historyV1.status).toBe(200);
    expect(historyV1.body.data.recipe).toMatchObject({
      id: initialRecipeId,
      version: 1,
      isActive: false
    });

    const publicAfterV2 = await request(app).get(`/api/v1/catalog/products/${product.id}`);
    expect(publicAfterV2.status).toBe(200);
    expect(publicAfterV2.body.data.product.ingredients).toEqual([
      {
        ingredientId: mozzarella._id.toString(),
        name: { en: 'Mozzarella', ar: 'جبنة' },
        quantity: 100,
        unit: 'gram'
      },
      {
        ingredientId: pepperoni._id.toString(),
        name: { en: 'Pepperoni', ar: 'جبنة' },
        quantity: 30,
        unit: 'gram'
      }
    ]);

    const activateV3 = await request(app)
      .post(`/api/v1/admin/recipes/${v3Id}/activate`)
      .set({ Cookie: adminCookie });
    expect(activateV3.status).toBe(200);
    expect((await ProductModel.findById(product.id).lean().exec())?.activeRecipeId?.toString()).toBe(
      v3Id
    );

    const historyV2 = await request(app)
      .get(`/api/v1/admin/recipes/${v2Id}`)
      .set({ Cookie: adminCookie });
    expect(historyV2.body.data.recipe.isActive).toBe(false);

    const reactivateV2 = await request(app)
      .post(`/api/v1/admin/recipes/${v2Id}/activate`)
      .set({ Cookie: adminCookie });
    expect(reactivateV2.status).toBe(200);
    expect(reactivateV2.body.data.recipe.isActive).toBe(true);
    const idempotentV2 = await request(app)
      .post(`/api/v1/admin/recipes/${v2Id}/activate`)
      .set({ Cookie: adminCookie });
    expect(idempotentV2.status).toBe(200);
    expect(idempotentV2.body.data.recipe.isActive).toBe(true);

    const createV4 = await request(app)
      .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
      .set({ Cookie: adminCookie })
      .send(recipeInput(mozzarella._id, 120));
    expect(createV4.status).toBe(201);
    expect(createV4.body.data.recipe).toMatchObject({ version: 4, isActive: false });

    expect((await ProductModel.findById(product.id).lean().exec())?.activeRecipeId?.toString()).toBe(
      v2Id
    );
    expect(
      await recipesCollection().countDocuments({
        productId: new Types.ObjectId(product.id),
        isActive: true
      })
    ).toBe(1);
    const publicAfterReactivation = await request(app).get(
      `/api/v1/catalog/products/${product.id}`
    );
    expect(publicAfterReactivation.body.data.product.ingredients).toHaveLength(2);
  });

  it('serializes concurrent HTTP activations so one active version matches the product pointer', async () => {
    await createAccount('admin@example.com', 'admin');
    const adminCookie = await loginCookie('admin@example.com');
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const product = await createProductViaHttp(adminCookie, category._id, ingredient._id);

    const recipeIds: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      const created = await request(app)
        .post(`/api/v1/admin/catalog/products/${product.id}/recipes`)
        .set({ Cookie: adminCookie })
        .send(recipeInput(ingredient._id, 110 + index));
      expect(created.status).toBe(201);
      recipeIds.push(created.body.data.recipe.id as string);
    }

    const responses = await Promise.all(
      recipeIds.map((recipeId) =>
        request(app)
          .post(`/api/v1/admin/recipes/${recipeId}/activate`)
          .set({ Cookie: adminCookie })
      )
    );

    expect(responses.some((response) => response.status === 200)).toBe(true);
    for (const response of responses) {
      expect([200, 409], JSON.stringify(response.body)).toContain(response.status);
      if (response.status === 409) {
        expect(response.body.data).toEqual({ code: 'RECIPE_ACTIVATION_CONFLICT' });
      }
    }

    const storedProduct = await ProductModel.findById(product.id).lean().exec();
    const activeRecipes = await recipesCollection()
      .find({ productId: new Types.ObjectId(product.id), isActive: true })
      .toArray();
    expect(activeRecipes).toHaveLength(1);
    expect(storedProduct?.activeRecipeId?.toString()).toBe(activeRecipes[0]!._id.toString());
  });
});
