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
import { createAdminCatalogRouter, createCatalogRouter } from './routes/catalog.routes.js';
import { CategoryModel } from './models/category.model.js';
import { ProductModel } from './models/product.model.js';
import { RecipeModel } from '../recipe/models/recipe.model.js';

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
app.use(notFoundHandler);
app.use(errorHandler);

let passwordHash = '';

function recipesCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('recipes');
}

function ingredientsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('ingredients');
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

function asCookie(pair: string) {
  return { Cookie: pair };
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

type IngredientUnit = 'piece' | 'gram' | 'milliliter';

function initialRecipe(ingredientId: Types.ObjectId, quantity = 100, unit: IngredientUnit = 'gram') {
  return {
    recipe: {
      ingredients: [{ ingredientId: ingredientId.toString(), quantity, unit }]
    }
  };
}

async function seedIngredient(nameEn: string, nameAr: string, unit: IngredientUnit) {
  const ingredientId = new Types.ObjectId();
  await ingredientsCollection().insertOne({
    _id: ingredientId,
    name: { en: nameEn, ar: nameAr },
    unit
  });
  return ingredientId;
}

interface CategorySeed {
  nameEn: string;
  nameAr: string;
  slug: string;
  isActive?: boolean;
  sortOrder?: number;
}

async function seedCategory(seed: CategorySeed) {
  return CategoryModel.create({
    name: { en: seed.nameEn, ar: seed.nameAr },
    slug: seed.slug,
    isActive: seed.isActive ?? true,
    sortOrder: seed.sortOrder ?? 0
  });
}

function productPayload(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: '',
    name: { en: 'Margherita', ar: 'مارغريتا' },
    description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
    slug: 'margherita',
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    flags: { new: true, special: true },
    type: 'ready_made',
    recipe: {
      ingredients: [{ ingredientId: '', quantity: 100, unit: 'gram' }]
    },
    ...overrides
  };
}

beforeAll(async () => {
  await connectDatabase();
  await CategoryModel.init();
  await ProductModel.init();
  await RecipeModel.init();
  await UserModel.init();
  await RefreshSessionModel.init();
  passwordHash = await argon2PasswordHasher.hash(PASSWORD);
});

beforeEach(async () => {
  await Promise.all([
    CategoryModel.deleteMany({}),
    ProductModel.deleteMany({}),
    UserModel.deleteMany({}),
    RefreshSessionModel.deleteMany({}),
    recipesCollection().deleteMany({}),
    ingredientsCollection().deleteMany({})
  ]);
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('catalog integration', () => {
  it('serves public categories, filtered product lists, and product detail with discount and ingredients', async () => {
    await createAccount('admin@example.com', 'admin');
    const adminCookie = await loginCookie('admin@example.com');

    const pizzas = await seedCategory({
      nameEn: 'Pizzas',
      nameAr: 'بيتزا',
      slug: 'pizzas',
      sortOrder: 1
    });
    const sides = await seedCategory({
      nameEn: 'Sides',
      nameAr: 'أطباق جانبية',
      slug: 'sides',
      sortOrder: 2
    });
    const hidden = await seedCategory({
      nameEn: 'Hidden',
      nameAr: 'مخفي',
      slug: 'hidden',
      isActive: false,
      sortOrder: 0
    });

    const mozzarella = await seedIngredient('Mozzarella', 'موزاريلا', 'gram');
    const pepperoni = await seedIngredient('Pepperoni', 'بيبروني', 'gram');

    const startsAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const createMargherita = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: pizzas._id.toString(),
          slug: 'margherita',
          ...initialRecipe(mozzarella, 200),
          discount: { type: 'percentage', value: 15, startsAt, endsAt, isActive: true }
        })
      );
    expect(createMargherita.status, JSON.stringify(createMargherita.body)).toBe(201);
    expect(createMargherita.body.success).toBe(true);
    const margheritaId = createMargherita.body.data.product.id as string;
    const margheritaRecipeId = createMargherita.body.data.product.activeRecipeId as string;
    expect(margheritaId).toMatch(/^[a-f0-9]{24}$/);
    expect(margheritaRecipeId).toMatch(/^[a-f0-9]{24}$/);
    expect(
      await recipesCollection().countDocuments({
        _id: new Types.ObjectId(margheritaRecipeId),
        productId: new Types.ObjectId(margheritaId),
        isActive: true,
        version: 1
      })
    ).toBe(1);

    const createCustom = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: pizzas._id.toString(),
          name: { en: 'Build Your Own', ar: 'اصنع بنفسك' },
          slug: 'build-your-own',
          basePrice: 15000,
          flags: {},
          type: 'customizable',
          isAvailable: false,
          ...initialRecipe(pepperoni, 100)
        })
      );
    expect(createCustom.status, JSON.stringify(createCustom.body)).toBe(201);

    const createSide = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: sides._id.toString(),
          name: { en: 'Garlic Bread', ar: 'خبز بالثوم' },
          slug: 'garlic-bread',
          ...initialRecipe(mozzarella, 50)
        })
      );
    expect(createSide.status, JSON.stringify(createSide.body)).toBe(201);

    const createHidden = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: hidden._id.toString(),
          name: { en: 'Secret Pizza', ar: 'بيتزا سرية' },
          slug: 'secret-pizza',
          ...initialRecipe(mozzarella, 50)
        })
      );
    expect(createHidden.status, JSON.stringify(createHidden.body)).toBe(201);
    const hiddenProductId = createHidden.body.data.product.id as string;

    const categoriesResponse = await request(app).get('/api/v1/catalog/categories');
    expect(categoriesResponse.status).toBe(200);
    expect(categoriesResponse.body.success).toBe(true);
    expect(categoriesResponse.body.data.items.map((item: { slug: string }) => item.slug)).toEqual([
      'pizzas',
      'sides'
    ]);

    const productsResponse = await request(app).get('/api/v1/catalog/products');
    expect(productsResponse.status).toBe(200);
    const listedSlugs = productsResponse.body.data.items
      .map((item: { slug: string }) => item.slug)
      .sort();
    expect(listedSlugs).toEqual(['build-your-own', 'garlic-bread', 'margherita']);
    expect(productsResponse.body.data.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 3,
      totalPages: 1
    });
    const listedMargherita = productsResponse.body.data.items.find(
      (item: { slug: string }) => item.slug === 'margherita'
    );
    expect(listedMargherita.effectivePrice).toBe(10200);
    expect(listedMargherita.currency).toBe('EGP');
    expect(listedMargherita.category).toEqual({
      id: pizzas._id.toString(),
      name: { en: 'Pizzas', ar: 'بيتزا' },
      slug: 'pizzas'
    });
    expect(listedMargherita.ingredients).toBeUndefined();
    expect(listedMargherita).not.toHaveProperty('activeRecipeId');

    const filteredResponse = await request(app)
      .get('/api/v1/catalog/products')
      .query({ category: 'pizzas', type: 'customizable', page: '1', limit: '1' });
    expect(filteredResponse.status).toBe(200);
    expect(filteredResponse.body.data.items).toHaveLength(1);
    expect(filteredResponse.body.data.items[0].slug).toBe('build-your-own');
    expect(filteredResponse.body.data.pagination).toEqual({
      page: 1,
      limit: 1,
      total: 1,
      totalPages: 1
    });

    const hiddenCategoryFilter = await request(app)
      .get('/api/v1/catalog/products')
      .query({ category: 'hidden' });
    expect(hiddenCategoryFilter.status).toBe(404);
    expect(hiddenCategoryFilter.body).toEqual({
      success: false,
      message: 'Category not found',
      data: { code: 'CATEGORY_NOT_FOUND' }
    });

    const invalidLimit = await request(app).get('/api/v1/catalog/products').query({ limit: '101' });
    expect(invalidLimit.status).toBe(400);
    expect(invalidLimit.body.success).toBe(false);
    expect(invalidLimit.body.message).toBe('Request validation failed');

    const detailResponse = await request(app).get(
      `/api/v1/catalog/products/${margheritaId}`
    );
    expect(detailResponse.status).toBe(200);
    expect(detailResponse.body.data.product).toMatchObject({
      id: margheritaId,
      slug: 'margherita',
      basePrice: 12000,
      effectivePrice: 10200,
      currency: 'EGP',
      type: 'ready_made',
      isAvailable: true,
      flags: { new: true, discount: false, special: true, other: false },
      discount: {
        type: 'percentage',
        value: 15,
        startsAt,
        endsAt,
        isActive: true
      }
    });
    expect(detailResponse.body.data.product).not.toHaveProperty('activeRecipeId');
    expect(detailResponse.body.data.product.ingredients).toEqual([
      {
        ingredientId: mozzarella.toString(),
        name: { en: 'Mozzarella', ar: 'موزاريلا' },
        quantity: 200,
        unit: 'gram'
      }
    ]);

    const hiddenDetail = await request(app).get(
      `/api/v1/catalog/products/${hiddenProductId}`
    );
    expect(hiddenDetail.status).toBe(404);
    expect(hiddenDetail.body.data).toEqual({ code: 'PRODUCT_NOT_FOUND' });

    const unknownDetail = await request(app).get(
      `/api/v1/catalog/products/${new Types.ObjectId().toString()}`
    );
    expect(unknownDetail.status).toBe(404);
    expect(unknownDetail.body.data).toEqual({ code: 'PRODUCT_NOT_FOUND' });

    const invalidDetail = await request(app).get('/api/v1/catalog/products/not-an-id');
    expect(invalidDetail.status).toBe(400);
    expect(invalidDetail.body.success).toBe(false);
  });

  it('enforces admin authorization and category management rules', async () => {
    await createAccount('customer@example.com', 'customer');
    await createAccount('admin@example.com', 'admin');
    const customerCookie = await loginCookie('customer@example.com');
    const adminCookie = await loginCookie('admin@example.com');

    const anonymousList = await request(app).get('/api/v1/admin/catalog/categories');
    expect(anonymousList.status).toBe(401);
    expect(anonymousList.body.data).toEqual({ code: 'UNAUTHENTICATED' });

    const anonymousCreate = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .send({ name: { en: 'Pizzas', ar: 'بيتزا' }, slug: 'pizzas' });
    expect(anonymousCreate.status).toBe(401);

    const customerList = await request(app)
      .get('/api/v1/admin/catalog/categories')
      .set(asCookie(customerCookie));
    expect(customerList.status).toBe(403);
    expect(customerList.body.data).toEqual({ code: 'FORBIDDEN' });

    const customerCreate = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .set(asCookie(customerCookie))
      .send({ name: { en: 'Pizzas', ar: 'بيتزا' }, slug: 'pizzas' });
    expect(customerCreate.status).toBe(403);

    const createCategory = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .set(asCookie(adminCookie))
      .send({
        name: { en: 'Pizzas', ar: 'بيتزا' },
        description: { en: 'All pizzas', ar: 'كل البيتزا' },
        slug: '  Pizzas  ',
        imageUrl: 'https://cdn.example.com/pizzas.jpg',
        sortOrder: 2
      });
    expect(createCategory.status).toBe(201);
    expect(createCategory.body).toMatchObject({
      success: true,
      message: 'Category created',
      data: {
        category: {
          name: { en: 'Pizzas', ar: 'بيتزا' },
          description: { en: 'All pizzas', ar: 'كل البيتزا' },
          slug: 'pizzas',
          imageUrl: 'https://cdn.example.com/pizzas.jpg',
          isActive: true,
          sortOrder: 2
        }
      }
    });
    const categoryId = createCategory.body.data.category.id as string;

    const duplicateSlug = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .set(asCookie(adminCookie))
      .send({ name: { en: 'More Pizzas', ar: 'المزيد من البيتزا' }, slug: 'PIZZAS' });
    expect(duplicateSlug.status).toBe(409);
    expect(duplicateSlug.body).toEqual({
      success: false,
      message: 'Category slug already exists',
      data: { code: 'SLUG_CONFLICT' }
    });

    const invalidCategory = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .set(asCookie(adminCookie))
      .send({ name: { en: 'Sides', ar: 'أطباق جانبية' }, slug: 'sides', isActive: 'yes' });
    expect(invalidCategory.status).toBe(400);
    expect(invalidCategory.body.success).toBe(false);

    const unknownField = await request(app)
      .post('/api/v1/admin/catalog/categories')
      .set(asCookie(adminCookie))
      .send({ name: { en: 'Sides', ar: 'أطباق جانبية' }, slug: 'sides', extra: true });
    expect(unknownField.status).toBe(400);

    const updateCategory = await request(app)
      .patch(`/api/v1/admin/catalog/categories/${categoryId}`)
      .set(asCookie(adminCookie))
      .send({ name: { en: 'Pizza Pies', ar: 'فطائر البيتزا' }, sortOrder: 5 });
    expect(updateCategory.status).toBe(200);
    expect(updateCategory.body.data.category).toMatchObject({
      id: categoryId,
      name: { en: 'Pizza Pies', ar: 'فطائر البيتزا' },
      slug: 'pizzas',
      sortOrder: 5,
      isActive: true
    });

    const emptyUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/categories/${categoryId}`)
      .set(asCookie(adminCookie))
      .send({});
    expect(emptyUpdate.status).toBe(400);

    const missingUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/categories/${new Types.ObjectId().toString()}`)
      .set(asCookie(adminCookie))
      .send({ sortOrder: 1 });
    expect(missingUpdate.status).toBe(404);
    expect(missingUpdate.body.data).toEqual({ code: 'CATEGORY_NOT_FOUND' });

    const customerUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/categories/${categoryId}`)
      .set(asCookie(customerCookie))
      .send({ sortOrder: 1 });
    expect(customerUpdate.status).toBe(403);

    const deactivate = await request(app)
      .delete(`/api/v1/admin/catalog/categories/${categoryId}`)
      .set(asCookie(adminCookie));
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.message).toBe('Category deactivated');
    expect(deactivate.body.data.category.isActive).toBe(false);

    const persisted = await CategoryModel.findById(categoryId).exec();
    expect(persisted?.isActive).toBe(false);

    const publicAfter = await request(app).get('/api/v1/catalog/categories');
    expect(publicAfter.body.data.items).toEqual([]);

    const adminAfter = await request(app)
      .get('/api/v1/admin/catalog/categories')
      .set(asCookie(adminCookie));
    expect(adminAfter.status).toBe(200);
    expect(adminAfter.body.data.items.map((item: { id: string }) => item.id)).toEqual([categoryId]);

    const deactivateMissing = await request(app)
      .delete(`/api/v1/admin/catalog/categories/${new Types.ObjectId().toString()}`)
      .set(asCookie(adminCookie));
    expect(deactivateMissing.status).toBe(404);
    expect(deactivateMissing.body.data).toEqual({ code: 'CATEGORY_NOT_FOUND' });
  });

  it('manages products with initial recipe bootstrap, discount, flags, and soft-deactivation rules', async () => {
    await createAccount('admin@example.com', 'admin');
    await createAccount('customer@example.com', 'customer');
    const adminCookie = await loginCookie('admin@example.com');
    const customerCookie = await loginCookie('customer@example.com');

    const activeCategory = await seedCategory({
      nameEn: 'Pizzas',
      nameAr: 'بيتزا',
      slug: 'pizzas',
      sortOrder: 1
    });
    const secondCategory = await seedCategory({
      nameEn: 'Specials',
      nameAr: 'عروض',
      slug: 'specials',
      sortOrder: 2
    });
    const inactiveCategory = await seedCategory({
      nameEn: 'Archive',
      nameAr: 'أرشيف',
      slug: 'archive',
      isActive: false
    });

    const mozzarella = await seedIngredient('Mozzarella', 'موزاريلا', 'gram');
    const initialBody = productPayload({
      categoryId: activeCategory._id.toString(),
      ...initialRecipe(mozzarella, 200)
    });

    const anonymousCreate = await request(app)
      .post('/api/v1/admin/catalog/products')
      .send(initialBody);
    expect(anonymousCreate.status).toBe(401);

    const customerCreate = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(customerCookie))
      .send(initialBody);
    expect(customerCreate.status).toBe(403);

    const customerList = await request(app)
      .get('/api/v1/admin/catalog/products')
      .set(asCookie(customerCookie));
    expect(customerList.status).toBe(403);
    expect(customerList.body.data).toEqual({ code: 'FORBIDDEN' });

    const invalidDiscount = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          ...initialRecipe(mozzarella, 200),
          basePrice: 5000,
          discount: { type: 'fixed', value: 5000, isActive: true }
        })
      );
    expect(invalidDiscount.status).toBe(400);
    expect(invalidDiscount.body.success).toBe(false);

    const unknownField = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          ...initialRecipe(mozzarella, 200),
          currency: 'USD'
        })
      );
    expect(unknownField.status).toBe(400);

    const directRecipeAssignment = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send({ ...initialBody, activeRecipeId: new Types.ObjectId().toString() });
    expect(directRecipeAssignment.status).toBe(400);

    const missingCategory = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: new Types.ObjectId().toString(),
          ...initialRecipe(mozzarella, 200)
        })
      );
    expect(missingCategory.status).toBe(404);
    expect(missingCategory.body.data).toEqual({ code: 'CATEGORY_NOT_FOUND' });

    const missingIngredient = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          ...initialRecipe(new Types.ObjectId(), 100)
        })
      );
    expect(missingIngredient.status).toBe(400);
    expect(missingIngredient.body.data).toEqual({ code: 'RECIPE_INGREDIENT_NOT_FOUND' });

    const unitMismatch = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          ...initialRecipe(mozzarella, 100, 'piece')
        })
      );
    expect(unitMismatch.status).toBe(400);
    expect(unitMismatch.body.data).toEqual({ code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' });
    expect(await ProductModel.countDocuments()).toBe(0);
    expect(await recipesCollection().countDocuments()).toBe(0);

    const created = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          ...initialRecipe(mozzarella, 200),
          discount: { type: 'fixed', value: 1000, isActive: true }
        })
      );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const plannedProductId = created.body.data.product.id as string;
    const recipeId = created.body.data.product.activeRecipeId as string;
    expect(created.body.data.product).toMatchObject({
      id: plannedProductId,
      categoryId: activeCategory._id.toString(),
      slug: 'margherita',
      basePrice: 12000,
      effectivePrice: 11000,
      currency: 'EGP',
      flags: { new: true, discount: false, special: true, other: false },
      isAvailable: true,
      activeRecipeId: recipeId
    });
    expect(created.body.data.product.ingredients).toEqual([
      {
        ingredientId: mozzarella.toString(),
        name: { en: 'Mozzarella', ar: 'موزاريلا' },
        quantity: 200,
        unit: 'gram'
      }
    ]);
    const persistedCreated = await ProductModel.findById(plannedProductId).lean().exec();
    expect(persistedCreated?.activeRecipeId?.toString()).toBe(recipeId);
    expect(
      await recipesCollection().countDocuments({
        _id: new Types.ObjectId(recipeId),
        productId: new Types.ObjectId(plannedProductId),
        version: 1,
        isActive: true
      })
    ).toBe(1);

    const duplicateSlug = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: activeCategory._id.toString(),
          slug: 'margherita',
          ...initialRecipe(mozzarella, 25)
        })
      );
    expect(duplicateSlug.status).toBe(409);
    expect(duplicateSlug.body).toEqual({
      success: false,
      message: 'Product slug already exists',
      data: { code: 'SLUG_CONFLICT' }
    });
    expect(await ProductModel.countDocuments()).toBe(1);
    expect(await recipesCollection().countDocuments()).toBe(1);

    const secondCreated = await request(app)
      .post('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie))
      .send(
        productPayload({
          categoryId: inactiveCategory._id.toString(),
          name: { en: 'Archived Pizza', ar: 'بيتزا مؤرشفة' },
          slug: 'archived-pizza',
          ...initialRecipe(mozzarella, 75)
        })
      );
    expect(secondCreated.status, JSON.stringify(secondCreated.body)).toBe(201);
    const secondRecipeId = secondCreated.body.data.product.activeRecipeId as string;

    const updateFlags = await request(app)
      .patch(`/api/v1/admin/catalog/products/${plannedProductId}`)
      .set(asCookie(adminCookie))
      .send({ flags: { other: true } });
    expect(updateFlags.status, JSON.stringify(updateFlags.body)).toBe(200);
    expect(updateFlags.body.data.product.flags).toEqual({
      new: true,
      discount: false,
      special: true,
      other: true
    });

    // Catalog product updates must reject direct activeRecipeId changes; only the transactional
    // Recipe activation flow may move the product pointer.
    const directRecipeUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/products/${plannedProductId}`)
      .set(asCookie(adminCookie))
      .send({ activeRecipeId: secondRecipeId });
    expect(directRecipeUpdate.status).toBe(400);
    expect(directRecipeUpdate.body.success).toBe(false);
    expect(directRecipeUpdate.body.message).toBe('Request validation failed');
    const recipeUnchanged = await ProductModel.findById(plannedProductId).exec();
    expect(recipeUnchanged?.activeRecipeId?.toString()).toBe(recipeId);

    const invalidDiscountUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/products/${plannedProductId.toString()}`)
      .set(asCookie(adminCookie))
      .send({ basePrice: 1000 });
    expect(invalidDiscountUpdate.status).toBe(400);
    expect(invalidDiscountUpdate.body.data).toEqual({ code: 'INVALID_DISCOUNT_CONFIG' });

    const invalidCategoryUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/products/${plannedProductId.toString()}`)
      .set(asCookie(adminCookie))
      .send({ categoryId: new Types.ObjectId().toString() });
    expect(invalidCategoryUpdate.status).toBe(404);
    expect(invalidCategoryUpdate.body.data).toEqual({ code: 'CATEGORY_NOT_FOUND' });

    const missingProductUpdate = await request(app)
      .patch(`/api/v1/admin/catalog/products/${new Types.ObjectId().toString()}`)
      .set(asCookie(adminCookie))
      .send({ isAvailable: false });
    expect(missingProductUpdate.status).toBe(404);
    expect(missingProductUpdate.body.data).toEqual({ code: 'PRODUCT_NOT_FOUND' });

    const clearDiscount = await request(app)
      .patch(`/api/v1/admin/catalog/products/${plannedProductId.toString()}`)
      .set(asCookie(adminCookie))
      .send({ discount: null, categoryId: secondCategory._id.toString(), slug: 'margherita-special' });
    expect(clearDiscount.status).toBe(200);
    expect(clearDiscount.body.data.product.discount).toBeUndefined();
    expect(clearDiscount.body.data.product.effectivePrice).toBe(12000);
    expect(clearDiscount.body.data.product.category.slug).toBe('specials');
    expect(clearDiscount.body.data.product.slug).toBe('margherita-special');

    const adminAvailableFilter = await request(app)
      .get('/api/v1/admin/catalog/products')
      .query({ isAvailable: 'true' })
      .set(asCookie(adminCookie));
    expect(adminAvailableFilter.status).toBe(200);
    const availableSlugs = adminAvailableFilter.body.data.items
      .map((item: { slug: string }) => item.slug)
      .sort();
    expect(availableSlugs).toEqual(['archived-pizza', 'margherita-special']);

    const adminListAll = await request(app)
      .get('/api/v1/admin/catalog/products')
      .set(asCookie(adminCookie));
    expect(adminListAll.body.data.pagination.total).toBe(2);

    const publicListBeforeDeactivate = await request(app).get('/api/v1/catalog/products');
    expect(
      publicListBeforeDeactivate.body.data.items.map((item: { slug: string }) => item.slug)
    ).toEqual(['margherita-special']);

    const deactivate = await request(app)
      .delete(`/api/v1/admin/catalog/products/${plannedProductId.toString()}`)
      .set(asCookie(adminCookie));
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.data.product.isAvailable).toBe(false);

    const persisted = await ProductModel.findById(plannedProductId).exec();
    expect(persisted?.isAvailable).toBe(false);

    const adminUnavailableFilter = await request(app)
      .get('/api/v1/admin/catalog/products')
      .query({ isAvailable: 'false' })
      .set(asCookie(adminCookie));
    expect(adminUnavailableFilter.status).toBe(200);
    expect(
      adminUnavailableFilter.body.data.items.map((item: { id: string }) => item.id)
    ).toEqual([plannedProductId.toString()]);

    const publicDetailAfterDeactivate = await request(app).get(
      `/api/v1/catalog/products/${plannedProductId.toString()}`
    );
    expect(publicDetailAfterDeactivate.status).toBe(200);
    expect(publicDetailAfterDeactivate.body.data.product.isAvailable).toBe(false);

    const deactivateMissing = await request(app)
      .delete(`/api/v1/admin/catalog/products/${new Types.ObjectId().toString()}`)
      .set(asCookie(adminCookie));
    expect(deactivateMissing.status).toBe(404);
    expect(deactivateMissing.body.data).toEqual({ code: 'PRODUCT_NOT_FOUND' });

    expect(await recipesCollection().countDocuments()).toBe(2);
    expect(await ingredientsCollection().countDocuments()).toBe(1);
  });

  it('rejects customer access to all admin catalog endpoints', async () => {
    await createAccount('customer@example.com', 'customer');
    const customerCookie = await loginCookie('customer@example.com');
    const productId = new Types.ObjectId().toString();
    const categoryId = new Types.ObjectId().toString();

    const responses = await Promise.all([
      request(app)
        .get('/api/v1/admin/catalog/categories')
        .set(asCookie(customerCookie)),
      request(app)
        .get('/api/v1/admin/catalog/products')
        .set(asCookie(customerCookie)),
      request(app)
        .patch(`/api/v1/admin/catalog/categories/${categoryId}`)
        .set(asCookie(customerCookie))
        .send({ sortOrder: 1 }),
      request(app)
        .delete(`/api/v1/admin/catalog/categories/${categoryId}`)
        .set(asCookie(customerCookie)),
      request(app)
        .patch(`/api/v1/admin/catalog/products/${productId}`)
        .set(asCookie(customerCookie))
        .send({ isAvailable: false }),
      request(app)
        .delete(`/api/v1/admin/catalog/products/${productId}`)
        .set(asCookie(customerCookie))
    ]);

    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body.data).toEqual({ code: 'FORBIDDEN' });
    }
  });
});
