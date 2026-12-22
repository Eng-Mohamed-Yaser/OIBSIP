import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import {
  ProductBootstrapService,
  type ProductBootstrapServiceDependencies
} from './product-bootstrap.service.js';
import type { ProductCreateBody } from '../validators/catalog.schemas.js';

const CATEGORY_ID = new Types.ObjectId('64b000000000000000000001');
const INGREDIENT_ID = new Types.ObjectId('64b000000000000000000030');

function productCreateBody(overrides: Partial<ProductCreateBody> = {}): ProductCreateBody {
  return {
    categoryId: CATEGORY_ID.toString(),
    name: { en: 'Margherita', ar: 'مارغريتا' },
    slug: 'margherita',
    basePrice: 12000,
    imageUrls: ['https://cdn.example.com/margherita.jpg'],
    type: 'ready_made',
    recipe: {
      ingredients: [{ ingredientId: INGREDIENT_ID.toString(), quantity: 100, unit: 'gram' }]
    },
    ...overrides
  };
}

function createService() {
  const categoryRepository = { findCategoryById: vi.fn() };
  const productRepository = { createProduct: vi.fn(), findProductById: vi.fn() };
  const recipeService = { createRecipeVersion: vi.fn(), activateRecipe: vi.fn() };
  const service = new ProductBootstrapService({
    categoryRepository:
      categoryRepository as unknown as ProductBootstrapServiceDependencies['categoryRepository'],
    productRepository:
      productRepository as unknown as ProductBootstrapServiceDependencies['productRepository'],
    recipeService: recipeService as unknown as ProductBootstrapServiceDependencies['recipeService']
  });
  return { service, categoryRepository, productRepository, recipeService };
}

describe('ProductBootstrapService', () => {
  it('rejects a missing category before opening a transaction or writing data', async () => {
    const deps = createService();
    deps.categoryRepository.findCategoryById.mockResolvedValue(null);

    await expect(
      deps.service.bootstrapProduct(productCreateBody(), new Types.ObjectId().toString())
    ).rejects.toMatchObject({ statusCode: 404, code: 'CATEGORY_NOT_FOUND' });
    expect(deps.productRepository.createProduct).not.toHaveBeenCalled();
    expect(deps.recipeService.createRecipeVersion).not.toHaveBeenCalled();
    expect(deps.recipeService.activateRecipe).not.toHaveBeenCalled();
  });

  it('rejects an invalid discount before opening a transaction or writing data', async () => {
    const deps = createService();
    deps.categoryRepository.findCategoryById.mockResolvedValue({
      _id: CATEGORY_ID,
      name: { en: 'Pizzas', ar: 'بيتزا' },
      slug: 'pizzas',
      isActive: true,
      sortOrder: 1
    });

    await expect(
      deps.service.bootstrapProduct(
        productCreateBody({
          basePrice: 5000,
          discount: { type: 'fixed', value: 5000, isActive: true }
        }),
        new Types.ObjectId().toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_DISCOUNT_CONFIG' });
    expect(deps.productRepository.createProduct).not.toHaveBeenCalled();
    expect(deps.recipeService.createRecipeVersion).not.toHaveBeenCalled();
    expect(deps.recipeService.activateRecipe).not.toHaveBeenCalled();
  });
});
