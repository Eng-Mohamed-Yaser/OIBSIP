import express from 'express';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { notFoundHandler } from '../../middleware/not-found.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { createAuthRouter } from '../identity/auth.routes.js';
import { unconfiguredEmailSender } from '../identity/email/email-sender.js';
import { RefreshSessionModel } from '../identity/models/refresh-session.model.js';
import { UserModel } from '../identity/models/user.model.js';
import { argon2PasswordHasher } from '../identity/security/password.js';
import { ACCESS_TOKEN_COOKIE } from '../identity/security/cookies.js';
import { createAuthService } from '../identity/services/auth.service.js';
import { CategoryModel } from '../catalog/models/category.model.js';
import { ProductModel } from '../catalog/models/product.model.js';
import { createAdminCatalogRouter, createCatalogRouter } from '../catalog/routes/catalog.routes.js';
import { RecipeModel } from '../recipe/models/recipe.model.js';
import { IngredientModel, type IngredientDocument } from './models/ingredient.model.js';
import { InventoryTransactionModel } from './models/inventory-transaction.model.js';
import { createAdminInventoryRouter } from './routes/inventory.routes.js';
import { createInventoryService } from './services/inventory.service.js';

const PASSWORD = 'Pizza1234';

const authService = createAuthService({
  emailSender: unconfiguredEmailSender,
  passwordHasher: argon2PasswordHasher
});

const app = express();
app.use(express.json());
app.use('/api/v1/auth', createAuthRouter(authService));
app.use('/api/v1/catalog', createCatalogRouter());
app.use('/api/v1/admin/catalog', createAdminCatalogRouter());
app.use('/api/v1/admin/ingredients', createAdminInventoryRouter());
app.use(notFoundHandler);
app.use(errorHandler);

const inventoryService = createInventoryService();
let passwordHash = '';
let keySequence = 0;

interface AccountSession {
  id: string;
  cookie: string;
}

function recipesCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('recipes');
}

function rawTransactionsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('inventoryTransactions');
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

async function createAccountSession(
  email: string,
  role: 'customer' | 'admin'
): Promise<AccountSession> {
  const user = await UserModel.create({
    firstName: role === 'admin' ? 'Admin' : 'Customer',
    lastName: 'User',
    email,
    passwordHash,
    role,
    status: 'active',
    emailVerified: true
  });
  const login = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(login.status).toBe(200);
  return { id: user._id.toString(), cookie: accessCookie(login) };
}

function ingredientPayload(overrides: Record<string, unknown> = {}) {
  return {
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    category: 'cheese',
    unit: 'gram',
    lowStockThreshold: 20,
    pricing: { unitQuantity: 100, unit: 'gram', price: 2500 },
    ...overrides
  };
}

interface SeedIngredientOverrides {
  stockQuantity?: number;
  reservedQuantity?: number;
  lowStockThreshold?: number;
  unit?: 'piece' | 'gram' | 'milliliter';
  isAvailable?: boolean;
  category?: 'base' | 'sauce' | 'cheese' | 'vegetable' | 'meat';
  nameEn?: string;
}

async function seedIngredient(overrides: SeedIngredientOverrides = {}): Promise<IngredientDocument> {
  const unit = overrides.unit ?? 'gram';
  return IngredientModel.create({
    name: { en: overrides.nameEn ?? 'Mozzarella', ar: 'موزاريلا' },
    category: overrides.category ?? 'cheese',
    unit,
    stockQuantity: overrides.stockQuantity ?? 100,
    reservedQuantity: overrides.reservedQuantity ?? 0,
    lowStockThreshold: overrides.lowStockThreshold ?? 20,
    pricing: { unitQuantity: 100, unit, price: 2500 },
    isAvailable: overrides.isAvailable ?? true
  });
}

function adjustmentPayload(overrides: Record<string, unknown> = {}) {
  keySequence += 1;
  return {
    type: 'stock_in',
    quantity: 10,
    reason: 'Delivery received',
    idempotencyKey: `key-${keySequence}`,
    ...overrides
  };
}

function postAdjustment(
  ingredientId: string,
  cookie: string,
  overrides: Record<string, unknown> = {}
) {
  return request(app)
    .post(`/api/v1/admin/ingredients/${ingredientId}/stock-adjustments`)
    .set({ Cookie: cookie })
    .send(adjustmentPayload(overrides));
}

function createIngredientRequest(cookie: string, overrides: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/v1/admin/ingredients')
    .set({ Cookie: cookie })
    .send(ingredientPayload(overrides));
}

async function createIngredientViaHttp(
  cookie: string,
  overrides: Record<string, unknown> = {}
): Promise<{ id: string; name: { en: string; ar: string } }> {
  const response = await createIngredientRequest(cookie, overrides);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data.ingredient;
}

beforeAll(async () => {
  await connectDatabase();
  await IngredientModel.init();
  await InventoryTransactionModel.init();
  await UserModel.init();
  await RefreshSessionModel.init();
  await CategoryModel.init();
  await ProductModel.init();
  await RecipeModel.init();
  passwordHash = await argon2PasswordHasher.hash(PASSWORD);
});

beforeEach(async () => {
  keySequence = 0;
  await Promise.all([
    IngredientModel.deleteMany({}),
    rawTransactionsCollection().deleteMany({}),
    UserModel.deleteMany({}),
    RefreshSessionModel.deleteMany({}),
    CategoryModel.deleteMany({}),
    ProductModel.deleteMany({}),
    recipesCollection().deleteMany({})
  ]);
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('inventory HTTP authentication and authorization', () => {
  it('rejects anonymous and customer requests on all seven admin ingredient routes', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    await createAccountSession('customer@example.com', 'customer');
    const customerCookie = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'customer@example.com', password: PASSWORD });
    const customer = accessCookie(customerCookie);

    const ingredient = await seedIngredient();
    const id = ingredient._id.toString();
    const routes: Array<{
      method: 'get' | 'post' | 'patch' | 'delete';
      path: string;
      body?: Record<string, unknown>;
    }> = [
      { method: 'get', path: '/api/v1/admin/ingredients' },
      { method: 'post', path: '/api/v1/admin/ingredients', body: ingredientPayload() },
      { method: 'get', path: `/api/v1/admin/ingredients/${id}` },
      { method: 'patch', path: `/api/v1/admin/ingredients/${id}`, body: { category: 'meat' } },
      { method: 'delete', path: `/api/v1/admin/ingredients/${id}` },
      {
        method: 'post',
        path: `/api/v1/admin/ingredients/${id}/stock-adjustments`,
        body: adjustmentPayload()
      },
      { method: 'get', path: `/api/v1/admin/ingredients/${id}/transactions` }
    ];

    for (const route of routes) {
      let anonymousRequest = request(app)[route.method](route.path);
      let customerRequest = request(app)[route.method](route.path).set({ Cookie: customer });
      if (route.body) {
        anonymousRequest = anonymousRequest.send(route.body);
        customerRequest = customerRequest.send(route.body);
      }
      const anonymous = await anonymousRequest;
      expect(anonymous.status, `${route.method} ${route.path}`).toBe(401);
      expect(anonymous.body).toEqual({
        success: false,
        message: 'Authentication required',
        data: { code: 'UNAUTHENTICATED' }
      });
      const forbidden = await customerRequest;
      expect(forbidden.status, `${route.method} ${route.path}`).toBe(403);
      expect(forbidden.body).toEqual({
        success: false,
        message: 'Forbidden',
        data: { code: 'FORBIDDEN' }
      });
    }

    expect(admin.id).toBeTruthy();
    expect((await IngredientModel.findById(id).exec())?.isAvailable).toBe(true);
    expect(await rawTransactionsCollection().countDocuments()).toBe(0);
  });
});

describe('ingredient CRUD HTTP contract', () => {
  it('creates ingredients with system defaults, validates strict body fields, and returns computed DTO fields', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');

    const created = await createIngredientRequest(admin.cookie);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      success: true,
      message: 'Ingredient created',
      data: {
        ingredient: {
          name: { en: 'Mozzarella', ar: 'موزاريلا' },
          category: 'cheese',
          unit: 'gram',
          stockQuantity: 0,
          reservedQuantity: 0,
          availableQuantity: 0,
          lowStockThreshold: 20,
          isLowStock: true,
          pricing: { unitQuantity: 100, unit: 'gram', price: 2500 },
          isAvailable: true
        }
      }
    });
    expect(created.body.data.ingredient.id).toEqual(expect.any(String));
    expect(created.body.data.ingredient).not.toHaveProperty('_id');
    expect(created.body.data.ingredient).not.toHaveProperty('__v');

    for (const forbidden of [
      { stockQuantity: 100 },
      { stockQuantity: 0 },
      { reservedQuantity: 5 },
      { isAvailable: false },
      { isAvailable: true },
      { unexpected: 'value' }
    ]) {
      const response = await createIngredientRequest(admin.cookie, forbidden);
      expect(response.status, JSON.stringify(forbidden)).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        message: 'Request validation failed',
        data: { issues: expect.any(Array) }
      });
      expect(response.body.data.issues.length).toBeGreaterThan(0);
    }

    const badPricing = await createIngredientRequest(admin.cookie, {
      pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
    });
    expect(badPricing.status).toBe(400);
    expect(badPricing.body).toEqual({
      success: false,
      message: 'Request validation failed',
      data: {
        issues: [
          {
            path: ['body', 'pricing', 'unit'],
            message: 'pricing.unit must equal ingredient unit'
          }
        ]
      }
    });

    const badCategory = await createIngredientRequest(admin.cookie, { category: 'dairy' });
    expect(badCategory.status).toBe(400);
    expect(badCategory.body.data.issues[0].path).toEqual(['body', 'category']);
  });

  it('lists ingredients with filters, fixed sorting, pagination, and strict query validation', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    await seedIngredient({ nameEn: 'Zucchini', category: 'vegetable', isAvailable: false });
    await seedIngredient({ nameEn: 'Mozzarella', category: 'cheese' });
    await seedIngredient({ nameEn: 'Basil', category: 'vegetable' });

    const all = await request(app)
      .get('/api/v1/admin/ingredients')
      .set({ Cookie: admin.cookie });
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({
      success: true,
      message: 'Ingredients retrieved',
      data: {
        pagination: { page: 1, limit: 20, total: 3, totalPages: 1 }
      }
    });
    expect(all.body.data.items.map((item: { name: { en: string } }) => item.name.en)).toEqual([
      'Basil',
      'Mozzarella',
      'Zucchini'
    ]);
    expect(all.body.data.items[0]).toHaveProperty('availableQuantity');
    expect(all.body.data.items[0]).toHaveProperty('isLowStock', false);

    const filtered = await request(app)
      .get('/api/v1/admin/ingredients?category=vegetable&isAvailable=true&page=1&limit=1')
      .set({ Cookie: admin.cookie });
    expect(filtered.status, JSON.stringify(filtered.body)).toBe(200);
    expect(filtered.body.data.items).toHaveLength(1);
    expect(filtered.body.data.items[0].name.en).toBe('Basil');
    expect(filtered.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1
    });

    const empty = await request(app)
      .get('/api/v1/admin/ingredients?category=meat')
      .set({ Cookie: admin.cookie });
    expect(empty.status).toBe(200);
    expect(empty.body.data.items).toEqual([]);
    expect(empty.body.data.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0
    });

    for (const query of [
      'limit=101',
      'limit=0',
      'page=0',
      'isAvailable=yes',
      'unknown=1'
    ]) {
      const invalid = await request(app)
        .get(`/api/v1/admin/ingredients?${query}`)
        .set({ Cookie: admin.cookie });
      expect(invalid.status, query).toBe(400);
      expect(invalid.body.success).toBe(false);
      expect(invalid.body.data.issues.length).toBeGreaterThan(0);
    }
  });

  it('reads, updates, validates ids and missing ingredients, and keeps pricing failures as validation issues', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient();
    const id = ingredient._id.toString();

    const detail = await request(app)
      .get(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie });
    expect(detail.status).toBe(200);
    expect(detail.body.data.ingredient).toMatchObject({
      id,
      stockQuantity: 100,
      reservedQuantity: 0,
      availableQuantity: 100,
      isLowStock: false
    });

    const invalidId = await request(app)
      .get('/api/v1/admin/ingredients/not-an-object-id')
      .set({ Cookie: admin.cookie });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body).toEqual({
      success: false,
      message: 'Request validation failed',
      data: {
        issues: [
          { path: ['params', 'ingredientId'], message: 'Invalid identifier' }
        ]
      }
    });

    const missingId = new Types.ObjectId().toString();
    const missing = await request(app)
      .get(`/api/v1/admin/ingredients/${missingId}`)
      .set({ Cookie: admin.cookie });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      success: false,
      message: 'Ingredient not found',
      data: { code: 'INGREDIENT_NOT_FOUND' }
    });

    const updated = await request(app)
      .patch(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie })
      .send({ name: { en: 'Buffalo Mozzarella', ar: 'موزاريلا الجاموس' }, lowStockThreshold: 30 });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body).toMatchObject({
      success: true,
      message: 'Ingredient updated',
      data: {
        ingredient: {
          id,
          name: { en: 'Buffalo Mozzarella', ar: 'موزاريلا الجاموس' },
          lowStockThreshold: 30,
          stockQuantity: 100,
          isAvailable: true
        }
      }
    });

    for (const forbidden of [
      {},
      { stockQuantity: 10 },
      { reservedQuantity: 1 },
      { isAvailable: false },
      { unknown: true }
    ]) {
      const response = await request(app)
        .patch(`/api/v1/admin/ingredients/${id}`)
        .set({ Cookie: admin.cookie })
        .send(forbidden);
      expect(response.status, JSON.stringify(forbidden)).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.data.issues.length).toBeGreaterThan(0);
    }

    for (const mismatch of [
      { unit: 'milliliter' },
      { pricing: { unitQuantity: 1, unit: 'piece', price: 500 } }
    ]) {
      const response = await request(app)
        .patch(`/api/v1/admin/ingredients/${id}`)
        .set({ Cookie: admin.cookie })
        .send(mismatch);
      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        success: false,
        message: 'Request validation failed',
        data: {
          issues: [
            {
              path: ['body', 'pricing', 'unit'],
              message: 'pricing.unit must equal ingredient unit'
            }
          ]
        }
      });
    }

    const missingPatch = await request(app)
      .patch(`/api/v1/admin/ingredients/${missingId}`)
      .set({ Cookie: admin.cookie })
      .send({ category: 'meat' });
    expect(missingPatch.status).toBe(404);
    expect(missingPatch.body.data.code).toBe('INGREDIENT_NOT_FOUND');
  });

  it('blocks unit changes for any saved recipe whether active or inactive', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await createIngredientViaHttp(admin.cookie);
    const id = ingredient.id;
    const now = new Date();

    const recipes = [
      { isActive: true, version: 1 },
      { isActive: false, version: 2 }
    ];

    for (const recipe of recipes) {
      const recipeId = new Types.ObjectId();
      await recipesCollection().insertOne({
        _id: recipeId,
        productId: new Types.ObjectId(),
        version: recipe.version,
        ingredients: [{ ingredientId: new Types.ObjectId(id), quantity: 2, unit: 'gram' }],
        isActive: recipe.isActive,
        createdBy: new Types.ObjectId(admin.id),
        createdAt: now,
        updatedAt: now
      });

      const blocked = await request(app)
        .patch(`/api/v1/admin/ingredients/${id}`)
        .set({ Cookie: admin.cookie })
        .send({
          unit: 'piece',
          pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
        });
      expect(blocked.status, `isActive=${String(recipe.isActive)}`).toBe(409);
      expect(blocked.body).toEqual({
        success: false,
        message: 'Ingredient unit cannot change while it is referenced by a recipe',
        data: { code: 'INGREDIENT_UNIT_IN_USE' }
      });
      expect((await IngredientModel.findById(id).exec())?.unit).toBe('gram');

      await recipesCollection().deleteOne({ _id: recipeId });
    }

    const allowed = await request(app)
      .patch(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie })
      .send({
        unit: 'piece',
        pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
      });
    expect(allowed.status).toBe(200);
    expect(allowed.body.data.ingredient).toMatchObject({
      unit: 'piece',
      pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
    });
  });

  it('soft-deactivates idempotently, preserves stock, reservations, transactions, and metadata updates', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({
      stockQuantity: 40,
      reservedQuantity: 10,
      lowStockThreshold: 50
    });
    const id = ingredient._id.toString();
    await postAdjustment(id, admin.cookie, { quantity: 5, reason: 'Before deactivation' });

    const ledgerBefore = await rawTransactionsCollection().countDocuments();

    const firstDelete = await request(app)
      .delete(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie });
    expect(firstDelete.status).toBe(200);
    expect(firstDelete.body).toMatchObject({
      success: true,
      message: 'Ingredient deactivated',
      data: {
        ingredient: {
          id,
          isAvailable: false,
          stockQuantity: 45,
          reservedQuantity: 10,
          availableQuantity: 35,
          isLowStock: true
        }
      }
    });

    const secondDelete = await request(app)
      .delete(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie });
    expect(secondDelete.status).toBe(200);
    expect(secondDelete.body.data.ingredient).toMatchObject({
      id,
      isAvailable: false,
      stockQuantity: 45,
      reservedQuantity: 10
    });
    expect(await rawTransactionsCollection().countDocuments()).toBe(ledgerBefore);

    const persisted = await IngredientModel.findById(id).exec();
    expect(persisted).not.toBeNull();
    expect(persisted?.isAvailable).toBe(false);

    const metadataUpdate = await request(app)
      .patch(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie })
      .send({ lowStockThreshold: 25 });
    expect(metadataUpdate.status).toBe(200);
    expect(metadataUpdate.body.data.ingredient).toMatchObject({
      isAvailable: false,
      lowStockThreshold: 25,
      stockQuantity: 45,
      reservedQuantity: 10
    });

    const blockedAdjustment = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send(
        adjustmentPayload({
          type: 'stock_in',
          quantity: 5,
          reason: 'New key on deactivated ingredient'
        })
      );
    expect(blockedAdjustment.status).toBe(409);
    expect(blockedAdjustment.body).toEqual({
      success: false,
      message: 'Ingredient is deactivated',
      data: { code: 'INGREDIENT_DEACTIVATED' }
    });
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(45);
    expect(await rawTransactionsCollection().countDocuments()).toBe(ledgerBefore);

    const history = await request(app)
      .get(`/api/v1/admin/ingredients/${id}/transactions`)
      .set({ Cookie: admin.cookie });
    expect(history.status).toBe(200);
    expect(history.body.data.pagination.total).toBe(1);
    expect(history.body.data.items[0]).toMatchObject({
      type: 'stock_in',
      performedBy: admin.id,
      reason: 'Before deactivation'
    });

    const deletedMissing = await request(app)
      .delete(`/api/v1/admin/ingredients/${new Types.ObjectId().toString()}`)
      .set({ Cookie: admin.cookie });
    expect(deletedMissing.status).toBe(404);
    expect(deletedMissing.body.data.code).toBe('INGREDIENT_NOT_FOUND');
  });
});

describe('stock adjustments HTTP contract', () => {
  it('applies signed adjustments with actor-derived audit fields and strict request validation', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({
      stockQuantity: 100,
      reservedQuantity: 10,
      lowStockThreshold: 20
    });
    const id = ingredient._id.toString();

    const stockIn = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send({
        type: 'stock_in',
        quantity: 50,
        reason: '  Delivery received  ',
        idempotencyKey: '  delivery-1  '
      });
    expect(stockIn.status, JSON.stringify(stockIn.body)).toBe(201);
    expect(stockIn.body).toMatchObject({
      success: true,
      message: 'Stock adjusted',
      data: {
        ingredient: {
          id,
          stockQuantity: 150,
          reservedQuantity: 10,
          availableQuantity: 140,
          isLowStock: false
        },
        transaction: {
          ingredientId: id,
          type: 'stock_in',
          quantity: 50,
          unit: 'gram',
          stockBefore: 100,
          stockAfter: 150,
          reason: 'Delivery received',
          performedBy: admin.id,
          idempotencyKey: 'delivery-1'
        },
        replayed: false
      }
    });
    expect(stockIn.body.data.transaction).not.toHaveProperty('orderId');
    expect(stockIn.body.data.transaction).not.toHaveProperty('reservationId');

    const manual = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send({
        type: 'manual_adjustment',
        quantity: -30,
        reason: 'Damaged stock',
        idempotencyKey: 'manual-1'
      });
    expect(manual.status).toBe(201);
    expect(manual.body.data.ingredient.stockQuantity).toBe(120);
    expect(manual.body.data.transaction).toMatchObject({
      quantity: -30,
      stockBefore: 150,
      stockAfter: 120,
      performedBy: admin.id
    });

    const correction = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send({
        type: 'correction',
        quantity: -2.5,
        reason: 'Count correction',
        idempotencyKey: 'correction-1'
      });
    expect(correction.status).toBe(201);
    expect(correction.body.data.ingredient.stockQuantity).toBe(117.5);

    const validationCases: Array<Record<string, unknown>> = [
      { type: 'stock_in', quantity: 0, reason: 'x', idempotencyKey: 'v-1' },
      { type: 'stock_in', quantity: -5, reason: 'x', idempotencyKey: 'v-2' },
      { type: 'manual_adjustment', quantity: 0, reason: 'x', idempotencyKey: 'v-3' },
      { type: 'correction', quantity: 0, reason: 'x', idempotencyKey: 'v-4' },
      { type: 'order_deduction', quantity: 5, reason: 'x', idempotencyKey: 'v-5' },
      { type: 'reservation_release', quantity: 5, reason: 'x', idempotencyKey: 'v-6' },
      { type: 'stock_in', quantity: 5, reason: '   ', idempotencyKey: 'v-7' },
      { type: 'stock_in', quantity: 5, reason: 'x', idempotencyKey: '   ' },
      { type: 'stock_in', quantity: 5, reason: 'x' },
      { type: 'stock_in', quantity: 5, reason: 'x', idempotencyKey: 'v-8', performedBy: admin.id },
      { type: 'stock_in', quantity: 5, reason: 'x', idempotencyKey: 'v-9', ingredientId: id },
      {
        type: 'stock_in',
        quantity: 5,
        reason: 'x',
        idempotencyKey: 'v-10',
        orderId: new Types.ObjectId().toString()
      },
      {
        type: 'stock_in',
        quantity: 5,
        reason: 'x',
        idempotencyKey: 'v-11',
        reservationId: new Types.ObjectId().toString()
      },
      { type: 'stock_in', quantity: 5, reason: 'x', idempotencyKey: 'v-12', unknown: true }
    ];
    for (const body of validationCases) {
      const response = await request(app)
        .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
        .set({ Cookie: admin.cookie })
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.data.issues.length).toBeGreaterThan(0);
    }

    const invalidIngredientId = await request(app)
      .post('/api/v1/admin/ingredients/bad-id/stock-adjustments')
      .set({ Cookie: admin.cookie })
      .send(adjustmentPayload());
    expect(invalidIngredientId.status).toBe(400);
    expect(invalidIngredientId.body.data.issues[0].path).toEqual([
      'params',
      'ingredientId'
    ]);

    const missingIngredient = await request(app)
      .post(`/api/v1/admin/ingredients/${new Types.ObjectId().toString()}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send(adjustmentPayload());
    expect(missingIngredient.status).toBe(404);
    expect(missingIngredient.body.data.code).toBe('INGREDIENT_NOT_FOUND');

    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(117.5);
    expect(await rawTransactionsCollection().countDocuments()).toBe(3);
  });

  it('rejects insufficient stock and reserved-quantity violations with rollback and no ledger entry', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({
      stockQuantity: 5,
      reservedQuantity: 3,
      lowStockThreshold: 1
    });
    const id = ingredient._id.toString();

    const belowReserved = await postAdjustment(id, admin.cookie, {
      type: 'manual_adjustment',
      quantity: -3,
      reason: 'Would go below reserved'
    });
    expect(belowReserved.status).toBe(409);
    expect(belowReserved.body).toEqual({
      success: false,
      message: 'Stock adjustment would violate stock or reserved-quantity bounds',
      data: { code: 'INSUFFICIENT_STOCK' }
    });
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(5);
    expect(await rawTransactionsCollection().countDocuments()).toBe(0);

    const belowZero = await postAdjustment(id, admin.cookie, {
      type: 'correction',
      quantity: -100,
      reason: 'Too large'
    });
    expect(belowZero.status).toBe(409);
    expect(belowZero.body.data.code).toBe('INSUFFICIENT_STOCK');
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(5);
    expect(await rawTransactionsCollection().countDocuments()).toBe(0);

    const allowed = await postAdjustment(id, admin.cookie, {
      type: 'manual_adjustment',
      quantity: -2,
      reason: 'Leaves reserved intact'
    });
    expect(allowed.status).toBe(201);
    expect(allowed.body.data.ingredient).toMatchObject({
      stockQuantity: 3,
      reservedQuantity: 3,
      availableQuantity: 0,
      isLowStock: true
    });
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);
  });

  it('keeps the ledger append-only and includes audit and future-only fields in transaction history', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const otherAdmin = await createAccountSession('admin2@example.com', 'admin');
    const ingredient = await seedIngredient();
    const id = ingredient._id.toString();

    const first = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 20,
      reason: 'First delivery'
    });
    expect(first.status).toBe(201);
    const second = await postAdjustment(id, otherAdmin.cookie, {
      type: 'manual_adjustment',
      quantity: -5,
      reason: 'Second adjustment'
    });
    expect(second.status).toBe(201);

    const orderId = new Types.ObjectId();
    const reservationId = new Types.ObjectId();
    await rawTransactionsCollection().insertOne({
      _id: new Types.ObjectId(),
      ingredientId: new Types.ObjectId(id),
      type: 'order_deduction',
      quantity: -3,
      unit: 'gram',
      stockBefore: 110,
      stockAfter: 107,
      orderId,
      reservationId,
      performedBy: new Types.ObjectId(admin.id),
      createdAt: new Date(Date.now() + 5_000)
    });

    const history = await request(app)
      .get(`/api/v1/admin/ingredients/${id}/transactions?page=1&limit=2`)
      .set({ Cookie: admin.cookie });
    expect(history.status).toBe(200);
    expect(history.body).toMatchObject({
      success: true,
      message: 'Inventory transactions retrieved',
      data: {
        pagination: { page: 1, limit: 2, total: 3, totalPages: 2 }
      }
    });
    expect(history.body.data.items).toHaveLength(2);
    expect(history.body.data.items[0]).toMatchObject({
      type: 'order_deduction',
      orderId: orderId.toString(),
      reservationId: reservationId.toString(),
      performedBy: admin.id
    });
    expect(history.body.data.items[1]).toMatchObject({
      type: 'manual_adjustment',
      reason: 'Second adjustment',
      performedBy: otherAdmin.id
    });
    for (const item of history.body.data.items) {
      expect(typeof item.performedBy).toBe('string');
    }

    const pageTwo = await request(app)
      .get(`/api/v1/admin/ingredients/${id}/transactions?page=2&limit=2`)
      .set({ Cookie: admin.cookie });
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data.items).toHaveLength(1);
    expect(pageTwo.body.data.items[0]).toMatchObject({
      type: 'stock_in',
      reason: 'First delivery',
      performedBy: admin.id,
      idempotencyKey: first.body.data.transaction.idempotencyKey
    });

    for (const query of ['limit=101', 'page=0', 'unknown=1']) {
      const invalid = await request(app)
        .get(`/api/v1/admin/ingredients/${id}/transactions?${query}`)
        .set({ Cookie: admin.cookie });
      expect(invalid.status, query).toBe(400);
      expect(invalid.body.data.issues.length).toBeGreaterThan(0);
    }

    const missing = await request(app)
      .get(`/api/v1/admin/ingredients/${new Types.ObjectId().toString()}/transactions`)
      .set({ Cookie: admin.cookie });
    expect(missing.status).toBe(404);
    expect(missing.body.data.code).toBe('INGREDIENT_NOT_FOUND');

    const firstId = first.body.data.transaction.id;
    await expect(
      InventoryTransactionModel.updateOne({ _id: firstId }, { $set: { quantity: 1 } }).exec()
    ).rejects.toThrow(/append-only/);
    await expect(
      InventoryTransactionModel.deleteOne({ _id: firstId }).exec()
    ).rejects.toThrow(/append-only/);
    await expect(
      InventoryTransactionModel.findOneAndReplace(
        { _id: firstId },
        {
          ingredientId: new Types.ObjectId(id),
          type: 'stock_in',
          quantity: 1,
          unit: 'gram',
          stockBefore: 0,
          stockAfter: 1,
          performedBy: new Types.ObjectId(admin.id)
        }
      ).exec()
    ).rejects.toThrow(/append-only/);
    await expect(
      InventoryTransactionModel.bulkWrite([
        {
          updateOne: {
            filter: { _id: new Types.ObjectId(firstId) },
            update: { $set: { quantity: 1 } }
          }
        }
      ])
    ).rejects.toThrow(/append-only/);
    const storedTransaction = await InventoryTransactionModel.findById(firstId).exec();
    if (!storedTransaction) throw new Error('Expected transaction to exist');
    storedTransaction.quantity = 1;
    await expect(storedTransaction.save()).rejects.toThrow(/append-only/);
    await expect(storedTransaction.deleteOne()).rejects.toThrow(/append-only/);
    await expect(InventoryTransactionModel.create({
      ingredientId: new Types.ObjectId(id),
      type: 'stock_in',
      quantity: 1,
      unit: 'gram',
      stockBefore: 1,
      stockAfter: 2
    })).rejects.toThrow(/performedBy/);
    expect(await rawTransactionsCollection().countDocuments()).toBe(3);
    await InventoryTransactionModel.bulkWrite([
      {
        insertOne: {
          document: {
            ingredientId: new Types.ObjectId(id),
            type: 'stock_in',
            quantity: 1,
            unit: 'gram',
            stockBefore: 1,
            stockAfter: 2,
            reason: 'Appended via bulkWrite',
            performedBy: new Types.ObjectId(admin.id)
          }
        }
      }
    ]);
    expect(await rawTransactionsCollection().countDocuments()).toBe(4);
  });

  it('serializes concurrent deductions with different keys and never drops stock below bounds', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 5, lowStockThreshold: 1 });
    const id = ingredient._id.toString();

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        postAdjustment(id, admin.cookie, {
          type: 'manual_adjustment',
          quantity: -1,
          reason: `Concurrent deduction ${index}`
        })
      )
    );
    const fulfilled = results.filter((response) => response.status === 201);
    const rejected = results.filter((response) => response.status === 409);
    expect(fulfilled).toHaveLength(5);
    expect(rejected).toHaveLength(5);
    for (const response of rejected) {
      expect(response.body.data.code).toBe('INSUFFICIENT_STOCK');
    }

    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(0);
    const ledger = await rawTransactionsCollection()
      .find({ ingredientId: new Types.ObjectId(id) })
      .toArray();
    expect(ledger).toHaveLength(5);
    const ranges = ledger
      .map((entry) => ({ before: entry.stockBefore as number, after: entry.stockAfter as number }))
      .sort((left, right) => left.after - right.after);
    expect(ranges).toEqual([
      { before: 1, after: 0 },
      { before: 2, after: 1 },
      { before: 3, after: 2 },
      { before: 4, after: 3 },
      { before: 5, after: 4 }
    ]);
  });

  it('serializes concurrent deductions without dropping stock below reservedQuantity', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({
      stockQuantity: 5,
      reservedQuantity: 3,
      lowStockThreshold: 1
    });
    const id = ingredient._id.toString();

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        postAdjustment(id, admin.cookie, {
          type: 'manual_adjustment',
          quantity: -1,
          reason: `Concurrent reserved deduction ${index}`
        })
      )
    );
    const fulfilled = results.filter((response) => response.status === 201);
    const rejected = results.filter((response) => response.status === 409);
    expect(fulfilled).toHaveLength(2);
    expect(rejected).toHaveLength(8);
    for (const response of rejected) {
      expect(response.body.data.code).toBe('INSUFFICIENT_STOCK');
    }

    const reloaded = await IngredientModel.findById(id).exec();
    expect(reloaded?.stockQuantity).toBe(3);
    expect(reloaded?.reservedQuantity).toBe(3);
    const ledger = await rawTransactionsCollection()
      .find({ ingredientId: new Types.ObjectId(id) })
      .toArray();
    expect(ledger).toHaveLength(2);
    expect(ledger.map((entry) => entry.stockAfter as number).sort((left, right) => left - right)).toEqual([
      3, 4
    ]);
  });
});

describe('stock adjustment idempotency and replay', () => {
  it('replays matching requests with 200, original transaction, current ingredient state, and no extra stock change', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 100 });
    const id = ingredient._id.toString();

    const first = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 25,
      reason: 'Delivery',
      idempotencyKey: 'same-key'
    });
    expect(first.status).toBe(201);
    expect(first.body.data.replayed).toBe(false);
    expect(first.body.data.ingredient.stockQuantity).toBe(125);

    // Same canonical payload with different JSON property order must still replay.
    const replay = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send({
        idempotencyKey: 'same-key',
        reason: 'Delivery',
        quantity: 25,
        type: 'stock_in'
      });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      success: true,
      message: 'Stock adjusted',
      data: {
        ingredient: { stockQuantity: 125 },
        transaction: {
          id: first.body.data.transaction.id,
          quantity: 25,
          stockBefore: 100,
          stockAfter: 125,
          performedBy: admin.id,
          idempotencyKey: 'same-key'
        },
        replayed: true
      }
    });
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(125);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);

    // A later independent adjustment changes current stock; replay still reports current state.
    const later = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 5,
      reason: 'Later delivery',
      idempotencyKey: 'later-key'
    });
    expect(later.status).toBe(201);
    expect(later.body.data.ingredient.stockQuantity).toBe(130);

    const replayWithCurrentState = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 25,
      reason: 'Delivery',
      idempotencyKey: 'same-key'
    });
    expect(replayWithCurrentState.status).toBe(200);
    expect(replayWithCurrentState.body.data.replayed).toBe(true);
    expect(replayWithCurrentState.body.data.transaction.id).toBe(first.body.data.transaction.id);
    expect(replayWithCurrentState.body.data.ingredient.stockQuantity).toBe(130);
    expect(await rawTransactionsCollection().countDocuments()).toBe(2);
  });

  it('conflicts on same key with different canonical payloads including ingredient and actor', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const otherAdmin = await createAccountSession('admin2@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 100 });
    const otherIngredient = await seedIngredient({ stockQuantity: 50, nameEn: 'Cheddar' });
    const id = ingredient._id.toString();

    const first = await request(app)
      .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
      .set({ Cookie: admin.cookie })
      .send({
        type: 'stock_in',
        quantity: 25,
        reason: 'Delivery',
        idempotencyKey: 'global-key'
      });
    expect(first.status).toBe(201);
    expect(first.body.data.ingredient.stockQuantity).toBe(125);

    const conflictCases: Array<{ cookie: string; ingredientId: string; body: Record<string, unknown> }> = [
      {
        cookie: admin.cookie,
        ingredientId: id,
        body: { type: 'stock_in', quantity: 30, reason: 'Delivery', idempotencyKey: 'global-key' }
      },
      {
        cookie: admin.cookie,
        ingredientId: id,
        body: {
          type: 'manual_adjustment',
          quantity: 25,
          reason: 'Delivery',
          idempotencyKey: 'global-key'
        }
      },
      {
        cookie: admin.cookie,
        ingredientId: id,
        body: { type: 'stock_in', quantity: 25, reason: 'Other reason', idempotencyKey: 'global-key' }
      },
      {
        cookie: otherAdmin.cookie,
        ingredientId: id,
        body: { type: 'stock_in', quantity: 25, reason: 'Delivery', idempotencyKey: 'global-key' }
      },
      {
        cookie: admin.cookie,
        ingredientId: otherIngredient._id.toString(),
        body: { type: 'stock_in', quantity: 25, reason: 'Delivery', idempotencyKey: 'global-key' }
      }
    ];

    for (const conflictCase of conflictCases) {
      const response = await request(app)
        .post(`/api/v1/admin/ingredients/${conflictCase.ingredientId}/stock-adjustments`)
        .set({ Cookie: conflictCase.cookie })
        .send(conflictCase.body);
      expect(response.status, JSON.stringify(conflictCase.body)).toBe(409);
      expect(response.body).toEqual({
        success: false,
        message: 'Idempotency key was already used with a different request payload',
        data: { code: 'IDEMPOTENCY_KEY_CONFLICT' }
      });
    }

    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(125);
    expect((await IngredientModel.findById(otherIngredient._id).exec())?.stockQuantity).toBe(50);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);
  });

  it('returns a matching replay after deactivation but rejects a new key', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 100 });
    const id = ingredient._id.toString();

    const first = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 15,
      reason: 'Before deactivation',
      idempotencyKey: 'replay-after-deactivate'
    });
    expect(first.status).toBe(201);

    const deleted = await request(app)
      .delete(`/api/v1/admin/ingredients/${id}`)
      .set({ Cookie: admin.cookie });
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.ingredient.isAvailable).toBe(false);

    const replay = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 15,
      reason: 'Before deactivation',
      idempotencyKey: 'replay-after-deactivate'
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      success: true,
      data: {
        ingredient: { id, isAvailable: false, stockQuantity: 115 },
        transaction: { id: first.body.data.transaction.id },
        replayed: true
      }
    });
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(115);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);

    const newKey = await postAdjustment(id, admin.cookie, {
      type: 'stock_in',
      quantity: 5,
      reason: 'New key after deactivation',
      idempotencyKey: 'new-key-after-deactivate'
    });
    expect(newKey.status).toBe(409);
    expect(newKey.body.data.code).toBe('INGREDIENT_DEACTIVATED');
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(115);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);
  });

  it('handles concurrent identical-key requests with exactly one stock change and one ledger record', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 100 });
    const id = ingredient._id.toString();
    const body = {
      type: 'stock_in',
      quantity: 20,
      reason: 'Concurrent delivery',
      idempotencyKey: 'concurrent-same-key'
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
          .set({ Cookie: admin.cookie })
          .send(body)
      )
    );

    for (const response of responses) {
      expect([200, 201], JSON.stringify(response.body)).toContain(response.status);
      expect(response.body.data.transaction.idempotencyKey).toBe('concurrent-same-key');
      expect(response.body.data.transaction.quantity).toBe(20);
      expect(response.body.data.ingredient.stockQuantity).toBe(120);
    }
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(4);
    expect(responses.filter((response) => response.body.data.replayed === true)).toHaveLength(4);
    expect(new Set(responses.map((response) => response.body.data.transaction.id)).size).toBe(1);
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(120);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);
  });

  it('handles concurrent same-key requests with conflicting payloads: one commits, others conflict', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');
    const ingredient = await seedIngredient({ stockQuantity: 100 });
    const id = ingredient._id.toString();

    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        request(app)
          .post(`/api/v1/admin/ingredients/${id}/stock-adjustments`)
          .set({ Cookie: admin.cookie })
          .send({
            type: 'stock_in',
            quantity: index + 1,
            reason: `Concurrent variant ${index}`,
            idempotencyKey: 'concurrent-conflict-key'
          })
      )
    );

    const created = responses.filter((response) => response.status === 201);
    const conflicts = responses.filter((response) => response.status === 409);
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(3);
    for (const response of conflicts) {
      expect(response.body.data.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
    }
    const winner = created[0]!;
    const winnerQuantity = winner.body.data.transaction.quantity as number;
    expect((await IngredientModel.findById(id).exec())?.stockQuantity).toBe(100 + winnerQuantity);
    expect(await rawTransactionsCollection().countDocuments()).toBe(1);
  });
});

describe('inventory core integration', () => {
  it('exposes created ingredients to the catalog product detail through an active recipe', async () => {
    const admin = await createAccountSession('admin@example.com', 'admin');

    const category = await CategoryModel.create({
      name: { en: 'Pizzas', ar: 'بيتزا' },
      slug: 'pizzas',
      isActive: true,
      sortOrder: 1
    });

    const ingredient = await inventoryService.createIngredient(
      ingredientPayload({
        name: { en: 'Fresh Mozzarella', ar: 'موزاريلا طازجة' },
        lowStockThreshold: 20
      })
    );
    const created = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set({ Cookie: admin.cookie })
      .send({
        categoryId: category._id.toString(),
        name: { en: 'Margherita', ar: 'مارغريتا' },
        description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
        slug: 'margherita',
        basePrice: 12000,
        imageUrls: ['https://cdn.example.com/margherita.jpg'],
        flags: {},
        type: 'ready_made',
        recipe: {
          ingredients: [{ ingredientId: ingredient.id, quantity: 200, unit: 'gram' }]
        }
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const productId = created.body.data.product.id as string;
    expect(productId).toMatch(/^[a-f0-9]{24}$/);
    expect(created.body.data.product.activeRecipeId).toMatch(/^[a-f0-9]{24}$/);

    const detail = await request(app).get(`/api/v1/catalog/products/${productId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.product.ingredients).toEqual([
      {
        ingredientId: ingredient.id,
        name: { en: 'Fresh Mozzarella', ar: 'موزاريلا طازجة' },
        quantity: 200,
        unit: 'gram'
      }
    ]);
  });

  it('enforces model cross-field validation and approved indexes', async () => {
    await expect(
      IngredientModel.create({
        name: { en: 'Invalid Stock', ar: 'مخزون غير صالح' },
        category: 'cheese',
        unit: 'gram',
        stockQuantity: 10,
        reservedQuantity: 11,
        lowStockThreshold: 5,
        pricing: { unitQuantity: 100, unit: 'gram', price: 2500 },
        isAvailable: true
      })
    ).rejects.toThrow(/reservedQuantity/);

    await expect(
      IngredientModel.create({
        name: { en: 'Invalid Pricing', ar: 'سعر غير صالح' },
        category: 'cheese',
        unit: 'gram',
        stockQuantity: 10,
        reservedQuantity: 0,
        lowStockThreshold: 5,
        pricing: { unitQuantity: 1, unit: 'piece', price: 2500 },
        isAvailable: true
      })
    ).rejects.toThrow(/pricing.unit/);

    const ingredientIndexes = await IngredientModel.collection.indexes();
    expect(ingredientIndexes.some((index) => index.name === 'category_1_isAvailable_1')).toBe(true);

    const transactionIndexes = await InventoryTransactionModel.collection.indexes();
    expect(
      transactionIndexes.some((index) => index.name === 'ingredientId_1_createdAt_-1')
    ).toBe(true);
    const idempotencyIndex = transactionIndexes.find((index) => index.name === 'idempotencyKey_1');
    expect(idempotencyIndex?.unique).toBe(true);
    expect(idempotencyIndex?.partialFilterExpression).toEqual({
      idempotencyKey: { $type: 'string' }
    });
  });
});
