import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { CategoryModel } from '../models/category.model.js';
import { ProductModel } from '../models/product.model.js';
import { createCatalogService, type CatalogServiceDependencies } from './catalog.service.js';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const CREATED_AT = new Date('2026-01-01T00:00:00.000Z');
const UPDATED_AT = new Date('2026-02-01T00:00:00.000Z');

const CATEGORY_ID = new Types.ObjectId('64b000000000000000000001');
const OTHER_CATEGORY_ID = new Types.ObjectId('64b000000000000000000002');
const PRODUCT_ID = new Types.ObjectId('64b000000000000000000010');
const RECIPE_ID = new Types.ObjectId('64b000000000000000000020');
const INGREDIENT_ID = new Types.ObjectId('64b000000000000000000030');

function categoryFixture(overrides: Record<string, unknown> = {}) {
  return CategoryModel.hydrate({
    _id: CATEGORY_ID,
    name: { en: 'Pizzas', ar: 'بيتزا' },
    description: { en: 'All pizzas', ar: 'كل البيتزا' },
    slug: 'pizzas',
    imageUrl: 'https://cdn.example.com/pizzas.jpg',
    isActive: true,
    sortOrder: 1,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides
  });
}

function productFixture(overrides: Record<string, unknown> = {}) {
  return ProductModel.hydrate({
    _id: PRODUCT_ID,
    categoryId: CATEGORY_ID,
    name: { en: 'Margherita', ar: 'مارغريتا' },
    description: { en: 'Tomato and cheese', ar: 'طماطم وجبنة' },
    slug: 'margherita',
    basePrice: 12000,
    currency: 'EGP',
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    flags: { new: true, discount: false, special: false, other: false },
    type: 'ready_made',
    isAvailable: true,
    activeRecipeId: RECIPE_ID,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides
  });
}

function recipeFixture(overrides: Record<string, unknown> = {}) {
  return {
    _id: RECIPE_ID,
    productId: PRODUCT_ID,
    version: 1,
    ingredients: [{ ingredientId: INGREDIENT_ID, quantity: 200, unit: 'gram' }],
    isActive: true,
    createdBy: new Types.ObjectId('64b000000000000000000040'),
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides
  };
}

function ingredientMap() {
  return new Map([
    [
      INGREDIENT_ID.toString(),
      {
        _id: INGREDIENT_ID,
        name: { en: 'Mozzarella', ar: 'موزاريلا' },
        unit: 'gram'
      }
    ]
  ]);
}

function createService(now: Date = NOW) {
  const categoryRepository = {
    createCategory: vi.fn(),
    findCategoryById: vi.fn(),
    findCategoryBySlug: vi.fn(),
    listCategories: vi.fn(),
    listActiveCategoryIds: vi.fn(),
    findCategoriesByIds: vi.fn(),
    updateCategory: vi.fn(),
    deactivateCategory: vi.fn()
  };
  const productRepository = {
    createProduct: vi.fn(),
    findProductById: vi.fn(),
    listProducts: vi.fn(),
    updateProduct: vi.fn(),
    deactivateProduct: vi.fn()
  };
  const referenceRepository = {
    findActiveRecipeById: vi.fn(),
    findIngredientsByIds: vi.fn()
  };
  const productBootstrapService = {
    bootstrapProduct: vi.fn()
  };
  const service = createCatalogService({
    categoryRepository: categoryRepository as unknown as CatalogServiceDependencies['categoryRepository'],
    productRepository: productRepository as unknown as CatalogServiceDependencies['productRepository'],
    referenceRepository: referenceRepository as unknown as CatalogServiceDependencies['referenceRepository'],
    productBootstrapService:
      productBootstrapService as unknown as CatalogServiceDependencies['productBootstrapService'],
    now: () => now
  });
  return {
    service,
    categoryRepository,
    productRepository,
    referenceRepository,
    productBootstrapService
  };
}

function productCreateBody(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: CATEGORY_ID.toString(),
    name: { en: 'Margherita', ar: 'مارغريتا' },
    slug: 'margherita',
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    type: 'ready_made' as const,
    recipe: {
      ingredients: [
        { ingredientId: INGREDIENT_ID.toString(), quantity: 200, unit: 'gram' as const }
      ]
    },
    ...overrides
  };
}

describe('catalog service', () => {
  it('lists active categories for public requests and all categories for admin requests', async () => {
    const { service, categoryRepository } = createService();
    categoryRepository.listCategories.mockResolvedValue([categoryFixture()]);

    const publicItems = await service.listPublicCategories();
    expect(categoryRepository.listCategories).toHaveBeenCalledWith({ activeOnly: true });
    expect(publicItems).toEqual([
      {
        id: CATEGORY_ID.toString(),
        name: { en: 'Pizzas', ar: 'بيتزا' },
        description: { en: 'All pizzas', ar: 'كل البيتزا' },
        slug: 'pizzas',
        imageUrl: 'https://cdn.example.com/pizzas.jpg',
        isActive: true,
        sortOrder: 1,
        createdAt: CREATED_AT.toISOString(),
        updatedAt: UPDATED_AT.toISOString()
      }
    ]);

    await service.listAdminCategories();
    expect(categoryRepository.listCategories).toHaveBeenLastCalledWith({ activeOnly: false });
  });

  it('delegates product creation to the transactional bootstrap and maps detail data', async () => {
    const { service, categoryRepository, productBootstrapService, referenceRepository } =
      createService();
    const body = productCreateBody();
    const actorId = '64b000000000000000000040';
    categoryRepository.findCategoryById.mockResolvedValue(categoryFixture());
    referenceRepository.findActiveRecipeById.mockResolvedValue(recipeFixture());
    referenceRepository.findIngredientsByIds.mockResolvedValue(ingredientMap());
    productBootstrapService.bootstrapProduct.mockResolvedValue(
      productFixture({
        description: undefined,
        imageUrls: ['https://cdn.example.com/margherita.jpg'],
        flags: { new: false, discount: false, special: false, other: false }
      })
    );

    const result = await service.createProduct(body, actorId);

    expect(productBootstrapService.bootstrapProduct).toHaveBeenCalledWith(body, actorId);
    expect(result).toMatchObject({
      id: PRODUCT_ID.toString(),
      category: { id: CATEGORY_ID.toString(), slug: 'pizzas' },
      effectivePrice: 12000,
      currency: 'EGP',
      categoryId: CATEGORY_ID.toString(),
      activeRecipeId: RECIPE_ID.toString()
    });
    expect(result.ingredients).toEqual([
      {
        ingredientId: INGREDIENT_ID.toString(),
        name: { en: 'Mozzarella', ar: 'موزاريلا' },
        quantity: 200,
        unit: 'gram'
      }
    ]);
  });

  it('propagates bootstrap failures without exposing partial product data', async () => {
    const { service, productBootstrapService, productRepository } = createService();
    const error = new Error('initial recipe failed validation');
    productBootstrapService.bootstrapProduct.mockRejectedValue(error);

    await expect(
      service.createProduct(productCreateBody(), '64b000000000000000000040')
    ).rejects.toBe(error);
    expect(productRepository.createProduct).not.toHaveBeenCalled();
  });

  it('updates a product with merged flags and clears discount when null is sent', async () => {
    const { service, categoryRepository, productRepository, referenceRepository } = createService();
    const existing = productFixture({
      flags: { new: true, discount: false, special: false, other: false },
      discount: {
        type: 'percentage',
        value: 10,
        startsAt: new Date('2026-06-01T00:00:00.000Z'),
        endsAt: new Date('2026-06-30T23:59:59.000Z'),
        isActive: true
      }
    });
    productRepository.findProductById.mockResolvedValue(existing);
    categoryRepository.findCategoryById.mockResolvedValue(categoryFixture());
    productRepository.updateProduct.mockResolvedValue(
      productFixture({
        flags: { new: true, discount: false, special: false, other: true },
        discount: undefined
      })
    );
    referenceRepository.findActiveRecipeById.mockResolvedValue(recipeFixture());
    referenceRepository.findIngredientsByIds.mockResolvedValue(ingredientMap());

    const result = await service.updateProduct(PRODUCT_ID.toString(), {
      flags: { other: true },
      discount: null
    });

    expect(productRepository.updateProduct).toHaveBeenCalledWith(PRODUCT_ID.toString(), {
      flags: { new: true, discount: false, special: false, other: true },
      discount: null
    });
    expect(result.discount).toBeUndefined();
    expect(result.effectivePrice).toBe(12000);
    expect(result.flags).toEqual({ new: true, discount: false, special: false, other: true });
  });

  it('validates discount/basePrice combinations and entity existence on update', async () => {
    const discountCase = createService();
    discountCase.productRepository.findProductById.mockResolvedValue(
      productFixture({
        basePrice: 5000,
        discount: { type: 'fixed', value: 1000, isActive: true }
      })
    );
    await expect(
      discountCase.service.updateProduct(PRODUCT_ID.toString(), { basePrice: 1000 })
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_DISCOUNT_CONFIG' });

    const missingProductCase = createService();
    missingProductCase.productRepository.findProductById.mockResolvedValue(null);
    await expect(
      missingProductCase.service.updateProduct(PRODUCT_ID.toString(), { isAvailable: false })
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const missingCategoryCase = createService();
    missingCategoryCase.productRepository.findProductById.mockResolvedValue(productFixture());
    missingCategoryCase.categoryRepository.findCategoryById.mockResolvedValue(null);
    await expect(
      missingCategoryCase.service.updateProduct(PRODUCT_ID.toString(), {
        categoryId: OTHER_CATEGORY_ID.toString()
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'CATEGORY_NOT_FOUND' });
  });

  it('hides incomplete products and products whose category is missing or inactive from public detail', async () => {
    const missingProduct = createService();
    missingProduct.productRepository.findProductById.mockResolvedValue(null);
    await expect(
      missingProduct.service.getPublicProduct(PRODUCT_ID.toString())
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const incompleteProduct = createService();
    incompleteProduct.productRepository.findProductById.mockResolvedValue(
      productFixture({ activeRecipeId: undefined })
    );
    await expect(
      incompleteProduct.service.getPublicProduct(PRODUCT_ID.toString())
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const inactiveCategory = createService();
    inactiveCategory.productRepository.findProductById.mockResolvedValue(productFixture());
    inactiveCategory.categoryRepository.findCategoryById.mockResolvedValue(
      categoryFixture({ isActive: false })
    );
    await expect(
      inactiveCategory.service.getPublicProduct(PRODUCT_ID.toString())
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });
  });

  it('rejects updates for incomplete products without an active recipe', async () => {
    const { service, productRepository } = createService();
    productRepository.findProductById.mockResolvedValue(productFixture({ activeRecipeId: undefined }));

    await expect(
      service.updateProduct(PRODUCT_ID.toString(), { isAvailable: false })
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });
    expect(productRepository.updateProduct).not.toHaveBeenCalled();
  });

  it('filters public product lists by active categories while admin lists include inactive ones', async () => {
    const { service, categoryRepository, productRepository } = createService();
    categoryRepository.listActiveCategoryIds.mockResolvedValue([CATEGORY_ID]);
    productRepository.listProducts.mockResolvedValue({
      items: [productFixture()],
      total: 1
    });
    categoryRepository.findCategoriesByIds.mockResolvedValue([categoryFixture()]);

    const publicList = await service.listPublicProducts({ page: 1, limit: 20 });
    expect(productRepository.listProducts).toHaveBeenCalledWith(
      { categoryIds: [CATEGORY_ID] },
      { page: 1, limit: 20 }
    );
    expect(publicList.items).toHaveLength(1);
    expect(publicList.items[0]?.effectivePrice).toBe(12000);
    expect(publicList.items[0]).not.toHaveProperty('activeRecipeId');
    expect(publicList.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });

    productRepository.listProducts.mockClear();
    const adminList = await service.listAdminProducts({ page: 2, limit: 5, isAvailable: false });
    expect(productRepository.listProducts).toHaveBeenCalledWith(
      { isAvailable: false },
      { page: 2, limit: 5 }
    );
    expect(adminList.items[0]?.activeRecipeId).toBe(RECIPE_ID.toString());

    productRepository.listProducts.mockClear();
    const inactiveCategory = createService();
    inactiveCategory.categoryRepository.findCategoryBySlug.mockResolvedValue(
      categoryFixture({ isActive: false })
    );
    await expect(
      inactiveCategory.service.listPublicProducts({
        category: 'pizzas',
        page: 1,
        limit: 20
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'CATEGORY_NOT_FOUND' });
    expect(inactiveCategory.productRepository.listProducts).not.toHaveBeenCalled();

    const noActiveCategories = createService();
    noActiveCategories.categoryRepository.listActiveCategoryIds.mockResolvedValue([]);
    const emptyResult = await noActiveCategories.service.listPublicProducts({ page: 1, limit: 20 });
    expect(emptyResult).toEqual({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }
    });
    expect(noActiveCategories.productRepository.listProducts).not.toHaveBeenCalled();
  });

  it('soft-deactivates categories and products and reports not-found errors', async () => {
    const { service, categoryRepository, productRepository } = createService();
    categoryRepository.deactivateCategory.mockResolvedValue(categoryFixture({ isActive: false }));
    productRepository.deactivateProduct.mockResolvedValue(productFixture({ isAvailable: false }));
    categoryRepository.findCategoryById.mockResolvedValue(categoryFixture());

    const category = await service.deactivateCategory(CATEGORY_ID.toString());
    expect(category.isActive).toBe(false);

    const product = await service.deactivateProduct(PRODUCT_ID.toString());
    expect(product.isAvailable).toBe(false);

    categoryRepository.deactivateCategory.mockResolvedValue(null);
    await expect(service.deactivateCategory(CATEGORY_ID.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'CATEGORY_NOT_FOUND'
    });

    productRepository.deactivateProduct.mockResolvedValue(null);
    await expect(service.deactivateProduct(PRODUCT_ID.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'PRODUCT_NOT_FOUND'
    });

    categoryRepository.updateCategory.mockResolvedValue(null);
    await expect(
      service.updateCategory(CATEGORY_ID.toString(), { sortOrder: 3 })
    ).rejects.toMatchObject({ statusCode: 404, code: 'CATEGORY_NOT_FOUND' });
  });
});
