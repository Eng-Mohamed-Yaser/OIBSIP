import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { AppError } from '../../shared/errors/app-error.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { UserModel } from '../identity/models/user.model.js';
import { IngredientModel } from '../inventory/models/ingredient.model.js';
import { RecipeModel } from '../recipe/models/recipe.model.js';
import {
  createRecipeService,
  type RecipeOperationOptions,
  type RecipeService
} from '../recipe/services/recipe.service.js';
import { CategoryModel } from './models/category.model.js';
import { ProductModel } from './models/product.model.js';
import * as categoryRepository from './repositories/category.repository.js';
import * as productRepository from './repositories/product.repository.js';
import { createCatalogService, type CatalogService } from './services/catalog.service.js';
import { createProductBootstrapService } from './services/product-bootstrap.service.js';
import { productCreateBodySchema, type ProductCreateBody } from './validators/catalog.schemas.js';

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

async function seedAdmin() {
  return UserModel.create({
    firstName: 'Admin',
    lastName: 'User',
    email: `${unique('admin')}@example.com`,
    passwordHash: 'unused-test-hash',
    role: 'admin',
    status: 'active',
    emailVerified: true
  });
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

function bootstrapBody(
  categoryId: Types.ObjectId,
  ingredientId: Types.ObjectId | string,
  overrides: Record<string, unknown> = {}
): ProductCreateBody {
  return productCreateBodySchema.parse({
    categoryId: categoryId.toString(),
    name: { en: 'Margherita', ar: 'مارغريتا' },
    description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
    slug: unique('margherita'),
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    flags: { new: true },
    type: 'ready_made',
    recipe: {
      ingredients: [{ ingredientId: ingredientId.toString(), quantity: 200, unit: 'gram' }]
    },
    ...overrides
  });
}

function catalogWithRecipeService(
  recipeService: Pick<RecipeService, 'createRecipeVersion' | 'activateRecipe'>
): CatalogService {
  return createCatalogService({
    productBootstrapService: createProductBootstrapService({
      categoryRepository,
      productRepository,
      recipeService
    })
  });
}

beforeAll(async () => {
  await connectDatabase();
  await Promise.all([
    CategoryModel.init(),
    ProductModel.init(),
    RecipeModel.init(),
    IngredientModel.init(),
    UserModel.init()
  ]);
});

beforeEach(async () => {
  await Promise.all([
    recipesCollection().deleteMany({}),
    ProductModel.deleteMany({}),
    CategoryModel.deleteMany({}),
    IngredientModel.deleteMany({}),
    UserModel.deleteMany({})
  ]);
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('product bootstrap integration', () => {
  it('commits product, initial recipe, and activation together and exposes the product only after commit', async () => {
    const admin = await seedAdmin();
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const realRecipeService = createRecipeService();
    const observer = createCatalogService();
    let observedProductId: string | undefined;
    let sawSession = false;
    let visibleDuringTransaction:
      | { publicIds: string[]; adminIds: string[]; publicDetailStatus: number }
      | undefined;

    const recipeService: Pick<RecipeService, 'createRecipeVersion' | 'activateRecipe'> = {
      createRecipeVersion: (rawProductId, rawInput, rawCreatedBy, options) => {
        observedProductId = rawProductId;
        sawSession = options?.session !== undefined;
        return realRecipeService.createRecipeVersion(rawProductId, rawInput, rawCreatedBy, options);
      },
      activateRecipe: async (rawRecipeId, options) => {
        const activated = await realRecipeService.activateRecipe(rawRecipeId, options);
        const publicList = await observer.listPublicProducts({ page: 1, limit: 20 });
        const adminList = await observer.listAdminProducts({ page: 1, limit: 20 });
        let publicDetailStatus = 200;
        try {
          await observer.getPublicProduct(observedProductId!);
        } catch (error) {
          if (error instanceof AppError) {
            publicDetailStatus = error.statusCode;
          } else {
            throw error;
          }
        }
        visibleDuringTransaction = {
          publicIds: publicList.items.map((item) => item.id),
          adminIds: adminList.items.map((item) => item.id),
          publicDetailStatus
        };
        return activated;
      }
    };

    const service = catalogWithRecipeService(recipeService);
    const created = await service.createProduct(
      bootstrapBody(category._id, ingredient._id),
      admin._id.toString()
    );

    expect(sawSession).toBe(true);
    expect(visibleDuringTransaction).toEqual({
      publicIds: [],
      adminIds: [],
      publicDetailStatus: 404
    });
    expect(created.activeRecipeId).toBeDefined();
    expect(created.ingredients).toEqual([
      {
        ingredientId: ingredient._id.toString(),
        name: { en: 'Mozzarella', ar: 'جبنة' },
        quantity: 200,
        unit: 'gram'
      }
    ]);

    const storedProduct = await ProductModel.findById(created.id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(created.activeRecipeId);
    const storedRecipes = await recipesCollection()
      .find({ productId: new Types.ObjectId(created.id) })
      .toArray();
    expect(storedRecipes).toHaveLength(1);
    expect(storedRecipes[0]).toMatchObject({
      _id: new Types.ObjectId(created.activeRecipeId),
      version: 1,
      isActive: true
    });

    const publicAfterCommit = await observer.listPublicProducts({ page: 1, limit: 20 });
    expect(publicAfterCommit.items.map((item) => item.id)).toEqual([created.id]);
    const adminAfterCommit = await observer.listAdminProducts({ page: 1, limit: 20 });
    expect(adminAfterCommit.items.map((item) => item.id)).toEqual([created.id]);
    expect(adminAfterCommit.items[0]?.activeRecipeId).toBe(created.activeRecipeId);
    const detailAfterCommit = await observer.getPublicProduct(created.id);
    expect(detailAfterCommit.ingredients).toHaveLength(1);
  });

  it('rolls back the product when initial recipe ingredient validation fails', async () => {
    const admin = await seedAdmin();
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const service = createCatalogService();

    await expect(
      service.createProduct(
        bootstrapBody(category._id, ingredient._id, {
          recipe: {
            ingredients: [
              { ingredientId: new Types.ObjectId().toString(), quantity: 100, unit: 'gram' }
            ]
          }
        }),
        admin._id.toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECIPE_INGREDIENT_NOT_FOUND' });

    expect(await ProductModel.countDocuments()).toBe(0);
    expect(await recipesCollection().countDocuments()).toBe(0);
    expect((await service.listPublicProducts({ page: 1, limit: 20 })).items).toEqual([]);
    expect((await service.listAdminProducts({ page: 1, limit: 20 })).items).toEqual([]);
  });

  it('rolls back product, recipe, and pointer when activation fails after updating them', async () => {
    const admin = await seedAdmin();
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const realRecipeService = createRecipeService();
    let activationAttempted = false;

    const recipeService: Pick<RecipeService, 'createRecipeVersion' | 'activateRecipe'> = {
      createRecipeVersion: (
        rawProductId: string,
        rawInput: unknown,
        rawCreatedBy: string,
        options?: RecipeOperationOptions
      ) => realRecipeService.createRecipeVersion(rawProductId, rawInput, rawCreatedBy, options),
      activateRecipe: async (rawRecipeId: string, options?: RecipeOperationOptions) => {
        activationAttempted = true;
        await realRecipeService.activateRecipe(rawRecipeId, options);
        throw new Error('simulated activation failure after pointer update');
      }
    };

    const service = catalogWithRecipeService(recipeService);
    await expect(
      service.createProduct(bootstrapBody(category._id, ingredient._id), admin._id.toString())
    ).rejects.toThrow('simulated activation failure after pointer update');

    expect(activationAttempted).toBe(true);
    expect(await ProductModel.countDocuments()).toBe(0);
    expect(await recipesCollection().countDocuments()).toBe(0);
    expect((await service.listPublicProducts({ page: 1, limit: 20 })).items).toEqual([]);
    expect((await service.listAdminProducts({ page: 1, limit: 20 })).items).toEqual([]);
  });

  it('prevents duplicate products and orphan recipes under concurrent same-slug creation', async () => {
    const admin = await seedAdmin();
    const category = await seedCategory();
    const ingredient = await seedIngredient();
    const service = createCatalogService();
    const slug = unique('concurrent-slug');

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        service.createProduct(
          bootstrapBody(category._id, ingredient._id, { slug }),
          admin._id.toString()
        )
      )
    );

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const result of rejected) {
      expect(result.reason).toMatchObject({ statusCode: 409, code: 'SLUG_CONFLICT' });
    }

    const products = await ProductModel.find({ slug }).lean().exec();
    expect(products).toHaveLength(1);
    expect(products[0]?.activeRecipeId).toBeDefined();
    const recipes = await recipesCollection().find({}).toArray();
    expect(recipes).toHaveLength(1);
    expect(recipes[0]?._id.toString()).toBe(products[0]?.activeRecipeId?.toString());
    expect(recipes[0]?.productId.toString()).toBe(products[0]?._id.toString());
    expect(recipes[0]).toMatchObject({ version: 1, isActive: true });
  });
});
