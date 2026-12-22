import mongoose from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as categoryRepository from '../repositories/category.repository.js';
import * as productRepository from '../repositories/product.repository.js';
import type { ProductDocument } from '../models/product.model.js';
import type { ProductCreateBody } from '../validators/catalog.schemas.js';
import {
  createRecipeService,
  type RecipeService
} from '../../recipe/services/recipe.service.js';
import { normalizeFlags } from './product-flags.js';
import { validateDiscountConfig } from './pricing.js';

export interface ProductBootstrapServiceDependencies {
  categoryRepository: Pick<typeof categoryRepository, 'findCategoryById'>;
  productRepository: Pick<typeof productRepository, 'createProduct' | 'findProductById'>;
  recipeService: Pick<RecipeService, 'createRecipeVersion' | 'activateRecipe'>;
}

const defaultDependencies: ProductBootstrapServiceDependencies = {
  categoryRepository,
  productRepository,
  recipeService: createRecipeService()
};

// Catalog product creation and initial Recipe v1 creation/activation must commit or roll back
// together. Catalog calls Recipe through the Recipe service (one-way Catalog -> Recipe dependency)
// inside one MongoDB transaction; the uncommitted product exists in the transaction session when
// Recipe validates product existence and activates version 1.
export class ProductBootstrapService {
  constructor(private readonly dependencies: ProductBootstrapServiceDependencies = defaultDependencies) {}

  async bootstrapProduct(body: ProductCreateBody, actorId: string): Promise<ProductDocument> {
    const category = await this.dependencies.categoryRepository.findCategoryById(body.categoryId);
    if (!category) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');

    if (body.discount) {
      const discountError = validateDiscountConfig(body.discount, body.basePrice);
      if (discountError) {
        throw new AppError(400, discountError, 'INVALID_DISCOUNT_CONFIG');
      }
    }

    const session = await mongoose.startSession();
    let completedProduct: ProductDocument | undefined;
    try {
      await session.withTransaction(async () => {
        completedProduct = undefined;
        const product = await this.dependencies.productRepository.createProduct(
          {
            categoryId: category._id,
            name: body.name,
            ...(body.description === undefined ? {} : { description: body.description }),
            slug: body.slug,
            basePrice: body.basePrice,
            imageUrls: body.imageUrls,
            flags: normalizeFlags(body.flags),
            ...(body.discount === undefined ? {} : { discount: body.discount }),
            type: body.type,
            isAvailable: body.isAvailable ?? true
            // activeRecipeId is intentionally omitted until the initial recipe is activated.
          },
          session
        );

        const initialRecipe = await this.dependencies.recipeService.createRecipeVersion(
          product._id.toString(),
          { ingredients: body.recipe.ingredients },
          actorId,
          { session }
        );
        await this.dependencies.recipeService.activateRecipe(initialRecipe.id, { session });

        const refreshed = await this.dependencies.productRepository.findProductById(
          product._id,
          session
        );
        if (
          !refreshed ||
          refreshed.activeRecipeId === undefined ||
          refreshed.activeRecipeId.toString() !== initialRecipe.id
        ) {
          throw new Error('Product bootstrap did not complete active recipe linkage');
        }
        completedProduct = refreshed;
      });
    } finally {
      await session.endSession();
    }

    if (!completedProduct) throw new Error('Product bootstrap transaction produced no product');
    return completedProduct;
  }
}

export function createProductBootstrapService(
  dependencies: ProductBootstrapServiceDependencies = defaultDependencies
): ProductBootstrapService {
  return new ProductBootstrapService(dependencies);
}
