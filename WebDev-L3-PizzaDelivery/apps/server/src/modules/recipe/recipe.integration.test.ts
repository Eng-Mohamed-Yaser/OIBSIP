import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { CategoryModel } from '../catalog/models/category.model.js';
import { ProductModel } from '../catalog/models/product.model.js';
import { createCatalogService } from '../catalog/services/catalog.service.js';
import { UserModel } from '../identity/models/user.model.js';
import { IngredientModel, type IngredientDocument } from '../inventory/models/ingredient.model.js';
import { createInventoryService } from '../inventory/services/inventory.service.js';
import * as inventoryRecipeReference from '../inventory/repositories/recipe-reference.repository.js';
import { RecipeModel } from './models/recipe.model.js';
import { createRecipeService } from './services/recipe.service.js';

let sequence = 0;

function recipesCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('recipes');
}

function inventoryTransactionsCollection() {
  const database = mongoose.connection.db;
  if (!database) throw new Error('MongoDB connection is not established');
  return database.collection('inventoryTransactions');
}

function uniqueSuffix(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

async function createUser(
  role: 'admin' | 'customer',
  overrides: Record<string, unknown> = {}
) {
  return UserModel.create({
    firstName: role === 'admin' ? 'Admin' : 'Customer',
    lastName: 'User',
    email: `${uniqueSuffix(role)}@example.com`,
    passwordHash: 'unused-test-hash',
    role,
    status: 'active',
    emailVerified: true,
    ...overrides
  });
}

async function seedCategory() {
  return CategoryModel.create({
    name: { en: 'Pizzas', ar: 'بيتزا' },
    slug: uniqueSuffix('pizzas'),
    isActive: true,
    sortOrder: 1
  });
}

type IngredientUnit = 'piece' | 'gram' | 'milliliter';

async function seedIngredient(
  overrides: {
    nameEn?: string;
    unit?: IngredientUnit;
    stockQuantity?: number;
    reservedQuantity?: number;
  } = {}
): Promise<IngredientDocument> {
  const unit = overrides.unit ?? 'gram';
  return IngredientModel.create({
    name: { en: overrides.nameEn ?? 'Mozzarella', ar: 'جبنة' },
    category: 'cheese',
    unit,
    stockQuantity: overrides.stockQuantity ?? 500,
    reservedQuantity: overrides.reservedQuantity ?? 25,
    lowStockThreshold: 20,
    pricing: {
      unitQuantity: unit === 'piece' ? 1 : 100,
      unit,
      price: 2500
    },
    isAvailable: true
  });
}

async function seedProduct(categoryId: Types.ObjectId, activeRecipeId: Types.ObjectId) {
  return ProductModel.create({
    categoryId,
    name: { en: 'Margherita', ar: 'مارجريتا' },
    description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
    slug: uniqueSuffix('margherita'),
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    flags: { new: true, discount: false, special: false, other: false },
    type: 'ready_made',
    isAvailable: true,
    activeRecipeId
  });
}

async function seedProductWithPlaceholderRecipe(categoryId: Types.ObjectId) {
  const placeholderRecipeId = new Types.ObjectId();
  const product = await seedProduct(categoryId, placeholderRecipeId);
  return { product, placeholderRecipeId };
}

beforeAll(async () => {
  await connectDatabase();
  await Promise.all([
    RecipeModel.init(),
    ProductModel.init(),
    CategoryModel.init(),
    IngredientModel.init(),
    UserModel.init()
  ]);
});

beforeEach(async () => {
  await Promise.all([
    recipesCollection().deleteMany({}),
    inventoryTransactionsCollection().deleteMany({}),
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

describe('recipe integration', () => {
  it('creates versions with consolidated ingredients and activates transactionally while preserving history', async () => {
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const pepperoni = await seedIngredient({ nameEn: 'Pepperoni' });
    const { product, placeholderRecipeId } = await seedProductWithPlaceholderRecipe(category._id);
    const service = createRecipeService();

    const version1 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [
          { ingredientId: mozzarella._id.toString(), quantity: 60, unit: 'gram' },
          { ingredientId: pepperoni._id.toString(), quantity: 30, unit: 'gram' },
          { ingredientId: mozzarella._id.toString(), quantity: 40, unit: 'gram' }
        ]
      },
      admin._id.toString()
    );
    expect(version1.version).toBe(1);
    expect(version1.isActive).toBe(false);
    expect(version1.ingredients).toEqual([
      { ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' },
      { ingredientId: pepperoni._id.toString(), quantity: 30, unit: 'gram' }
    ]);

    const version2 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 150, unit: 'gram' }]
      },
      admin._id.toString()
    );
    expect(version2.version).toBe(2);
    expect(version2.isActive).toBe(false);

    const beforeActivationProduct = await ProductModel.findById(product._id).lean().exec();
    expect(beforeActivationProduct?.activeRecipeId?.equals(placeholderRecipeId)).toBe(true);

    const activated1 = await service.activateRecipe(version1.id);
    expect(activated1.isActive).toBe(true);
    let storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(version1.id);

    const activated2 = await service.activateRecipe(version2.id);
    expect(activated2.isActive).toBe(true);
    storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(version2.id);

    const storedVersions = await recipesCollection()
      .find({ productId: product._id })
      .sort({ version: 1 })
      .toArray();
    expect(storedVersions).toHaveLength(2);
    expect(storedVersions.map((recipe) => recipe.isActive)).toEqual([false, true]);

    const listing = await service.listProductRecipes(product._id.toString(), {
      page: '1',
      limit: '20'
    });
    expect(listing.pagination).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(listing.items.map((item) => item.version)).toEqual([2, 1]);

    const historical = await service.resolveRecipeVersion(version1.id, '1');
    expect(historical).toMatchObject({
      id: version1.id,
      productId: product._id.toString(),
      version: 1,
      isActive: false
    });
    expect(historical.ingredients).toEqual(version1.ingredients);

    // Activating the already-active version is idempotent.
    const idempotent = await service.activateRecipe(version2.id);
    expect(idempotent.isActive).toBe(true);
    storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(version2.id);

    // Creating a new version does not implicitly activate it.
    const version3 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [{ ingredientId: pepperoni._id.toString(), quantity: 45, unit: 'gram' }]
      },
      admin._id.toString()
    );
    expect(version3.version).toBe(3);
    expect(version3.isActive).toBe(false);
    storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(version2.id);
    expect(await recipesCollection().countDocuments({ productId: product._id, isActive: true })).toBe(1);

    await expect(
      service.resolveRecipeVersion(version1.id, 99)
    ).rejects.toMatchObject({ statusCode: 404, code: 'RECIPE_VERSION_NOT_FOUND' });
  });

  it('rejects unauthorized actors, missing references, and invalid input without writing recipes', async () => {
    const customer = await createUser('customer');
    const unverifiedAdmin = await createUser('admin', { emailVerified: false });
    const suspendedAdmin = await createUser('admin', { status: 'suspended' });
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const { product, placeholderRecipeId } = await seedProductWithPlaceholderRecipe(category._id);
    const service = createRecipeService();
    const validBody = {
      ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' }]
    };

    for (const actor of [customer, unverifiedAdmin, suspendedAdmin]) {
      await expect(
        service.createRecipeVersion(product._id.toString(), validBody, actor._id.toString())
      ).rejects.toMatchObject({ statusCode: 403, code: 'RECIPE_ACTOR_NOT_AUTHORIZED' });
    }

    await expect(
      service.createRecipeVersion(
        new Types.ObjectId().toString(),
        validBody,
        admin._id.toString()
      )
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    await expect(
      service.createRecipeVersion(
        product._id.toString(),
        {
          ingredients: [{ ingredientId: new Types.ObjectId().toString(), quantity: 10, unit: 'gram' }]
        },
        admin._id.toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECIPE_INGREDIENT_NOT_FOUND' });

    await expect(
      service.createRecipeVersion(
        product._id.toString(),
        {
          ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'piece' }]
        },
        admin._id.toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' });

    await expect(
      service.createRecipeVersion(product._id.toString(), { ingredients: [] }, admin._id.toString())
    ).rejects.toThrow();

    await expect(
      service.createRecipeVersion(
        product._id.toString(),
        {
          ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' }],
          isActive: true
        },
        admin._id.toString()
      )
    ).rejects.toThrow();

    expect(await recipesCollection().countDocuments()).toBe(0);
    const storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.equals(placeholderRecipeId)).toBe(true);
  });

  it('enforces recipe immutability, blocks deletes, and enforces unique version and active indexes', async () => {
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const { product } = await seedProductWithPlaceholderRecipe(category._id);

    const recipe = await RecipeModel.create({
      productId: product._id,
      version: 1,
      ingredients: [{ ingredientId: mozzarella._id, quantity: 100, unit: 'gram' }],
      isActive: true,
      createdBy: admin._id
    });

    await expect(
      RecipeModel.updateOne(
        { _id: recipe._id },
        { $set: { ingredients: [{ ingredientId: mozzarella._id, quantity: 5, unit: 'gram' }] } }
      ).exec()
    ).rejects.toThrow();
    await expect(
      RecipeModel.updateOne({ _id: recipe._id }, { $set: { version: 2 } }).exec()
    ).rejects.toThrow();
    await expect(
      RecipeModel.updateOne({ _id: recipe._id }, { $unset: { createdBy: 1 } }).exec()
    ).rejects.toThrow();

    const loaded = await RecipeModel.findById(recipe._id).exec();
    expect(loaded).not.toBeNull();
    loaded!.version = 7;
    await expect(loaded!.save()).rejects.toThrow();
    loaded!.ingredients = [{ ingredientId: mozzarella._id, quantity: 1, unit: 'gram' }];
    await expect(loaded!.save()).rejects.toThrow();

    await expect(RecipeModel.deleteOne({ _id: recipe._id }).exec()).rejects.toThrow();
    await expect(RecipeModel.deleteMany({}).exec()).rejects.toThrow();
    await expect(RecipeModel.findOneAndDelete({ _id: recipe._id }).exec()).rejects.toThrow();
    await expect(
      RecipeModel.bulkWrite([
        {
          updateOne: {
            filter: { _id: recipe._id },
            update: { $set: { version: 3 } }
          }
        }
      ])
    ).rejects.toThrow();

    // At most one active recipe per product via the unique partial index.
    await expect(
      RecipeModel.create({
        productId: product._id,
        version: 2,
        ingredients: [{ ingredientId: mozzarella._id, quantity: 90, unit: 'gram' }],
        isActive: true,
        createdBy: admin._id
      })
    ).rejects.toMatchObject({ code: 11000 });

    // Version numbers are unique per product.
    await expect(
      RecipeModel.create({
        productId: product._id,
        version: 1,
        ingredients: [{ ingredientId: mozzarella._id, quantity: 90, unit: 'gram' }],
        isActive: false,
        createdBy: admin._id
      })
    ).rejects.toMatchObject({ code: 11000 });

    // Inactive versions with new version numbers are allowed; deactivation permit is limited.
    const version2 = await RecipeModel.create({
      productId: product._id,
      version: 2,
      ingredients: [{ ingredientId: mozzarella._id, quantity: 90, unit: 'gram' }],
      isActive: false,
      createdBy: admin._id
    });
    const version3 = await RecipeModel.create({
      productId: product._id,
      version: 3,
      ingredients: [{ ingredientId: mozzarella._id, quantity: 80, unit: 'gram' }],
      isActive: false,
      createdBy: admin._id
    });
    expect(version2._id).toBeDefined();
    expect(version3._id).toBeDefined();

    await RecipeModel.updateOne({ _id: recipe._id }, { $set: { isActive: false } }).exec();
    await RecipeModel.updateOne({ _id: version2._id }, { $set: { isActive: true } }).exec();
    const activeRecipes = await recipesCollection()
      .find({ productId: product._id, isActive: true })
      .toArray();
    expect(activeRecipes).toHaveLength(1);
    expect(activeRecipes[0]?._id.toString()).toBe(version2._id.toString());
    expect(await recipesCollection().countDocuments({ productId: product._id })).toBe(3);
  });

  it('rolls back transactional activation when the target recipe fails model validation', async () => {
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const { product } = await seedProductWithPlaceholderRecipe(category._id);
    const service = createRecipeService();

    const version1 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' }]
      },
      admin._id.toString()
    );
    await service.activateRecipe(version1.id);
    const productBefore = await ProductModel.findById(product._id).lean().exec();
    expect(productBefore?.activeRecipeId?.toString()).toBe(version1.id);

    // Raw insert bypasses model validation to exercise the transaction rollback path.
    const invalidVersion2Id = new Types.ObjectId();
    const now = new Date();
    await recipesCollection().insertOne({
      _id: invalidVersion2Id,
      productId: product._id,
      version: 2,
      ingredients: [],
      isActive: false,
      createdBy: admin._id,
      createdAt: now,
      updatedAt: now
    });

    await expect(service.activateRecipe(invalidVersion2Id.toString())).rejects.toThrow();

    const storedVersions = await recipesCollection()
      .find({ productId: product._id })
      .sort({ version: 1 })
      .toArray();
    expect(storedVersions.map((recipe) => recipe.isActive)).toEqual([true, false]);
    const productAfter = await ProductModel.findById(product._id).lean().exec();
    expect(productAfter?.activeRecipeId?.toString()).toBe(version1.id);
    expect(productAfter?.updatedAt.getTime()).toBe(productBefore?.updatedAt.getTime());
  });

  it('serializes concurrent activations so one active recipe matches the product pointer', async () => {
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient();
    const { product } = await seedProductWithPlaceholderRecipe(category._id);
    const service = createRecipeService();

    const recipes = [];
    for (let index = 0; index < 3; index += 1) {
      recipes.push(
        await service.createRecipeVersion(
          product._id.toString(),
          {
            ingredients: [
              { ingredientId: mozzarella._id.toString(), quantity: 100 + index, unit: 'gram' }
            ]
          },
          admin._id.toString()
        )
      );
    }

    const results = await Promise.allSettled(
      recipes.map((recipe) => service.activateRecipe(recipe.id))
    );
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({
          statusCode: 409,
          code: 'RECIPE_ACTIVATION_CONFLICT'
        });
      }
    }

    const storedVersions = await recipesCollection().find({ productId: product._id }).toArray();
    expect(storedVersions).toHaveLength(3);
    const activeVersions = storedVersions.filter((recipe) => recipe.isActive === true);
    expect(activeVersions).toHaveLength(1);
    const storedProduct = await ProductModel.findById(product._id).lean().exec();
    expect(storedProduct?.activeRecipeId?.toString()).toBe(activeVersions[0]!._id.toString());
  });

  it('keeps Catalog and Inventory compatible without touching stock or ledger state', async () => {
    const admin = await createUser('admin');
    const category = await seedCategory();
    const mozzarella = await seedIngredient({ stockQuantity: 500, reservedQuantity: 25 });
    const pepperoni = await seedIngredient({
      nameEn: 'Pepperoni',
      stockQuantity: 300,
      reservedQuantity: 10
    });
    const { product } = await seedProductWithPlaceholderRecipe(category._id);
    const service = createRecipeService();

    const inventoryTransactionsBefore = await inventoryTransactionsCollection().countDocuments();
    expect(inventoryTransactionsBefore).toBe(0);

    const version1 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [{ ingredientId: mozzarella._id.toString(), quantity: 200, unit: 'gram' }]
      },
      admin._id.toString()
    );
    const version2 = await service.createRecipeVersion(
      product._id.toString(),
      {
        ingredients: [
          { ingredientId: mozzarella._id.toString(), quantity: 100, unit: 'gram' },
          { ingredientId: pepperoni._id.toString(), quantity: 50, unit: 'gram' }
        ]
      },
      admin._id.toString()
    );

    await service.activateRecipe(version1.id);
    const catalogService = createCatalogService();
    const publicAfterV1 = await catalogService.getPublicProduct(product._id.toString());
    expect(publicAfterV1.ingredients).toEqual([
      {
        ingredientId: mozzarella._id.toString(),
        name: { en: 'Mozzarella', ar: 'جبنة' },
        quantity: 200,
        unit: 'gram'
      }
    ]);
    expect(publicAfterV1).not.toHaveProperty('activeRecipeId');

    await service.activateRecipe(version2.id);
    const publicAfterV2 = await catalogService.getPublicProduct(product._id.toString());
    expect(publicAfterV2.ingredients).toEqual([
      {
        ingredientId: mozzarella._id.toString(),
        name: { en: 'Mozzarella', ar: 'جبنة' },
        quantity: 100,
        unit: 'gram'
      },
      {
        ingredientId: pepperoni._id.toString(),
        name: { en: 'Pepperoni', ar: 'جبنة' },
        quantity: 50,
        unit: 'gram'
      }
    ]);
    expect(publicAfterV2).not.toHaveProperty('activeRecipeId');

    const adminList = await catalogService.listAdminProducts({ page: 1, limit: 20 });
    const adminItem = adminList.items.find((item) => item.id === product._id.toString());
    expect(adminItem?.activeRecipeId).toBe(version2.id);

    // Recipe history remains resolvable for historical cart items.
    const historical = await service.resolveRecipeVersion(version1.id, 1);
    expect(historical.productId).toBe(product._id.toString());
    expect(historical.isActive).toBe(false);

    const storedMozzarella = await IngredientModel.findById(mozzarella._id).lean().exec();
    const storedPepperoni = await IngredientModel.findById(pepperoni._id).lean().exec();
    expect(storedMozzarella?.stockQuantity).toBe(500);
    expect(storedMozzarella?.reservedQuantity).toBe(25);
    expect(storedPepperoni?.stockQuantity).toBe(300);
    expect(storedPepperoni?.reservedQuantity).toBe(10);
    expect(await inventoryTransactionsCollection().countDocuments()).toBe(
      inventoryTransactionsBefore
    );

    expect(
      await inventoryRecipeReference.isIngredientReferencedByRecipe(mozzarella._id)
    ).toBe(true);
    expect(
      await inventoryRecipeReference.isIngredientReferencedByRecipe(new Types.ObjectId())
    ).toBe(false);

    const inventoryService = createInventoryService();
    await expect(
      inventoryService.updateIngredient(mozzarella._id.toString(), {
        unit: 'piece',
        pricing: { unitQuantity: 1, unit: 'piece', price: 500 }
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'INGREDIENT_UNIT_IN_USE' });
    const unchangedMozzarella = await IngredientModel.findById(mozzarella._id).lean().exec();
    expect(unchangedMozzarella?.unit).toBe('gram');
  });
});
