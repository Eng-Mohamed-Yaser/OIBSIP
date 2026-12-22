import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as categoryRepository from '../repositories/category.repository.js';
import * as productRepository from '../repositories/product.repository.js';
import * as referenceRepository from '../repositories/catalog-reference.repository.js';
import type { CategoryDocument } from '../models/category.model.js';
import type { ProductDocument } from '../models/product.model.js';
import type {
  AdminProductDetailResponse,
  AdminProductListResponse,
  AdminProductSummaryResponse,
  CategoryResponse,
  CategorySummary,
  DiscountConfig,
  DiscountResponse,
  ProductDetailResponse,
  ProductIngredientResponse,
  ProductListResponse,
  ProductSummaryResponse
} from '../types/catalog.types.js';
import { computeEffectivePrice, validateDiscountConfig } from './pricing.js';
import { normalizeFlags } from './product-flags.js';
import {
  createProductBootstrapService,
  type ProductBootstrapService
} from './product-bootstrap.service.js';
import type {
  AdminProductListQuery,
  CategoryCreateBody,
  CategoryUpdateBody,
  ProductCreateBody,
  ProductUpdateBody,
  PublicProductListQuery
} from '../validators/catalog.schemas.js';

export interface CatalogServiceDependencies {
  categoryRepository: Pick<
    typeof categoryRepository,
    | 'createCategory'
    | 'findCategoryById'
    | 'findCategoryBySlug'
    | 'listCategories'
    | 'listActiveCategoryIds'
    | 'findCategoriesByIds'
    | 'updateCategory'
    | 'deactivateCategory'
  >;
  productRepository: Pick<
    typeof productRepository,
    | 'createProduct'
    | 'findProductById'
    | 'listProducts'
    | 'updateProduct'
    | 'deactivateProduct'
  >;
  referenceRepository: Pick<
    typeof referenceRepository,
    'findActiveRecipeById' | 'findIngredientsByIds'
  >;
  productBootstrapService: Pick<ProductBootstrapService, 'bootstrapProduct'>;
  now: () => Date;
}

export interface CatalogService {
  listPublicCategories(): Promise<CategoryResponse[]>;
  listAdminCategories(): Promise<CategoryResponse[]>;
  createCategory(body: CategoryCreateBody): Promise<CategoryResponse>;
  updateCategory(categoryId: string, body: CategoryUpdateBody): Promise<CategoryResponse>;
  deactivateCategory(categoryId: string): Promise<CategoryResponse>;
  listPublicProducts(query: PublicProductListQuery): Promise<ProductListResponse>;
  getPublicProduct(productId: string): Promise<ProductDetailResponse>;
  listAdminProducts(query: AdminProductListQuery): Promise<AdminProductListResponse>;
  createProduct(body: ProductCreateBody, actorId: string): Promise<AdminProductDetailResponse>;
  updateProduct(productId: string, body: ProductUpdateBody): Promise<AdminProductDetailResponse>;
  deactivateProduct(productId: string): Promise<AdminProductSummaryResponse>;
}

function mapCategory(document: CategoryDocument): CategoryResponse {
  const description =
    document.description && (document.description.en !== undefined || document.description.ar !== undefined)
      ? {
          ...(document.description.en === undefined ? {} : { en: document.description.en }),
          ...(document.description.ar === undefined ? {} : { ar: document.description.ar })
        }
      : undefined;

  return {
    id: document._id.toString(),
    name: { en: document.name.en, ar: document.name.ar },
    ...(description === undefined ? {} : { description }),
    slug: document.slug,
    ...(document.imageUrl === undefined ? {} : { imageUrl: document.imageUrl }),
    isActive: document.isActive,
    sortOrder: document.sortOrder,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString()
  };
}

function toCategorySummary(document: CategoryDocument): CategorySummary {
  return {
    id: document._id.toString(),
    name: { en: document.name.en, ar: document.name.ar },
    slug: document.slug
  };
}

function mapDiscount(discount: DiscountConfig | undefined): DiscountResponse | undefined {
  if (!discount) return undefined;
  return {
    type: discount.type,
    value: discount.value,
    ...(discount.startsAt === undefined ? {} : { startsAt: discount.startsAt.toISOString() }),
    ...(discount.endsAt === undefined ? {} : { endsAt: discount.endsAt.toISOString() }),
    isActive: discount.isActive
  };
}

function requireActiveRecipeId(product: ProductDocument): Types.ObjectId {
  if (!product.activeRecipeId) {
    throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
  }
  return product.activeRecipeId;
}

function mapProductSummary(
  product: ProductDocument,
  category: CategoryDocument | null,
  now: Date
): ProductSummaryResponse {
  const description =
    product.description && (product.description.en !== undefined || product.description.ar !== undefined)
      ? {
          ...(product.description.en === undefined ? {} : { en: product.description.en }),
          ...(product.description.ar === undefined ? {} : { ar: product.description.ar })
        }
      : undefined;
  const discount = mapDiscount(product.discount);

  return {
    id: product._id.toString(),
    categoryId: product.categoryId.toString(),
    category: category ? toCategorySummary(category) : null,
    name: { en: product.name.en, ar: product.name.ar },
    ...(description === undefined ? {} : { description }),
    slug: product.slug,
    basePrice: product.basePrice,
    currency: product.currency,
    imageUrls: [...product.imageUrls],
    flags: normalizeFlags(product.flags),
    ...(discount === undefined ? {} : { discount }),
    type: product.type,
    isAvailable: product.isAvailable,
    effectivePrice: computeEffectivePrice(product.basePrice, product.discount, now),
    createdAt: product.createdAt.toISOString(),
    updatedAt: product.updatedAt.toISOString()
  };
}

function mapAdminProductSummary(
  product: ProductDocument,
  category: CategoryDocument | null,
  now: Date
): AdminProductSummaryResponse {
  return {
    ...mapProductSummary(product, category, now),
    activeRecipeId: requireActiveRecipeId(product).toString()
  };
}

function invalidDiscountError(message: string): AppError {
  return new AppError(400, message, 'INVALID_DISCOUNT_CONFIG');
}

export function createCatalogService(
  overrides: Partial<CatalogServiceDependencies> = {}
): CatalogService {
  const deps: CatalogServiceDependencies = {
    categoryRepository,
    productRepository,
    referenceRepository,
    productBootstrapService: createProductBootstrapService(),
    now: () => new Date(),
    ...overrides
  };

  async function categoriesById(products: ProductDocument[]): Promise<Map<string, CategoryDocument>> {
    const ids = [...new Map(products.map((product) => [product.categoryId.toString(), product.categoryId])).values()];
    const categories = await deps.categoryRepository.findCategoriesByIds(ids);
    return new Map(categories.map((category) => [category._id.toString(), category]));
  }

  async function loadIngredients(activeRecipeId: Types.ObjectId): Promise<ProductIngredientResponse[]> {
    const recipe = await deps.referenceRepository.findActiveRecipeById(activeRecipeId);
    if (!recipe) return [];
    const ingredientIds = recipe.ingredients.map((line) => line.ingredientId);
    const ingredientMap = await deps.referenceRepository.findIngredientsByIds(ingredientIds);

    const result: ProductIngredientResponse[] = [];
    for (const line of recipe.ingredients) {
      const ingredient = ingredientMap.get(line.ingredientId.toString());
      if (!ingredient) continue;
      result.push({
        ingredientId: line.ingredientId.toString(),
        name: { en: ingredient.name.en, ar: ingredient.name.ar },
        quantity: line.quantity,
        unit: line.unit
      });
    }
    return result;
  }

  async function mapAdminProductDetail(
    product: ProductDocument,
    now: Date
  ): Promise<AdminProductDetailResponse> {
    const category = await deps.categoryRepository.findCategoryById(product.categoryId);
    const summary = mapAdminProductSummary(product, category, now);
    const ingredients = await loadIngredients(requireActiveRecipeId(product));
    return { ...summary, ingredients };
  }

  async function resolveCategoryFilter(
    slug: string,
    options: { requireActive: boolean }
  ): Promise<CategoryDocument> {
    const category = await deps.categoryRepository.findCategoryBySlug(slug);
    if (!category || (options.requireActive && !category.isActive)) {
      throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
    }
    return category;
  }

  async function listProducts<T extends ProductSummaryResponse>(
    query: PublicProductListQuery | AdminProductListQuery,
    options: { requireActiveCategory: boolean; includeAvailabilityFilter: boolean },
    mapSummary: (product: ProductDocument, category: CategoryDocument | null, now: Date) => T
  ): Promise<{ items: T[]; pagination: ProductListResponse['pagination'] }> {
    const now = deps.now();
    let categoryIds: Types.ObjectId[];
    if (query.category !== undefined) {
      const category = await resolveCategoryFilter(query.category, {
        requireActive: options.requireActiveCategory
      });
      categoryIds = [category._id];
    } else if (options.requireActiveCategory) {
      categoryIds = await deps.categoryRepository.listActiveCategoryIds();
      if (categoryIds.length === 0) {
        return { items: [], pagination: { page: query.page, limit: query.limit, total: 0, totalPages: 0 } };
      }
    } else {
      categoryIds = [];
    }

    const filter: productRepository.ProductListFilter = {};
    if (categoryIds.length > 0) filter.categoryIds = categoryIds;
    if (query.type !== undefined) filter.type = query.type;
    if (options.includeAvailabilityFilter && 'isAvailable' in query && query.isAvailable !== undefined) {
      filter.isAvailable = query.isAvailable;
    }

    const { items, total } = await deps.productRepository.listProducts(filter, {
      page: query.page,
      limit: query.limit
    });
    const categoryMap = await categoriesById(items);
    return {
      items: items.map((product) =>
        mapSummary(product, categoryMap.get(product.categoryId.toString()) ?? null, now)
      ),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.limit)
      }
    };
  }

  return {
    async listPublicCategories() {
      const categories = await deps.categoryRepository.listCategories({ activeOnly: true });
      return categories.map(mapCategory);
    },

    async listAdminCategories() {
      const categories = await deps.categoryRepository.listCategories({ activeOnly: false });
      return categories.map(mapCategory);
    },

    async createCategory(body) {
      const created = await deps.categoryRepository.createCategory(body);
      return mapCategory(created);
    },

    async updateCategory(categoryId, body) {
      const updated = await deps.categoryRepository.updateCategory(categoryId, body);
      if (!updated) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
      return mapCategory(updated);
    },

    async deactivateCategory(categoryId) {
      const updated = await deps.categoryRepository.deactivateCategory(categoryId);
      if (!updated) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
      return mapCategory(updated);
    },

    async listPublicProducts(query) {
      return listProducts(
        query,
        { requireActiveCategory: true, includeAvailabilityFilter: false },
        mapProductSummary
      );
    },

    async getPublicProduct(productId) {
      const product = await deps.productRepository.findProductById(productId);
      if (!product || !product.activeRecipeId) {
        throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
      }
      const category = await deps.categoryRepository.findCategoryById(product.categoryId);
      if (!category || !category.isActive) {
        throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
      }
      const now = deps.now();
      const summary = mapProductSummary(product, category, now);
      const ingredients = await loadIngredients(product.activeRecipeId);
      return { ...summary, ingredients };
    },

    async listAdminProducts(query) {
      return listProducts(
        query,
        { requireActiveCategory: false, includeAvailabilityFilter: true },
        mapAdminProductSummary
      );
    },

    async createProduct(body, actorId) {
      const created = await deps.productBootstrapService.bootstrapProduct(body, actorId);
      return mapAdminProductDetail(created, deps.now());
    },

    async updateProduct(productId, body) {
      const existing = await deps.productRepository.findProductById(productId);
      if (!existing || !existing.activeRecipeId) {
        throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
      }

      let categoryId = existing.categoryId;
      if (body.categoryId !== undefined) {
        const category = await deps.categoryRepository.findCategoryById(body.categoryId);
        if (!category) throw new AppError(404, 'Category not found', 'CATEGORY_NOT_FOUND');
        categoryId = category._id;
      }

      const basePrice = body.basePrice ?? existing.basePrice;
      const existingDiscount: DiscountConfig | undefined = existing.discount
        ? {
            type: existing.discount.type,
            value: existing.discount.value,
            isActive: existing.discount.isActive,
            ...(existing.discount.startsAt === undefined
              ? {}
              : { startsAt: existing.discount.startsAt }),
            ...(existing.discount.endsAt === undefined ? {} : { endsAt: existing.discount.endsAt })
          }
        : undefined;
      const resultingDiscount: DiscountConfig | undefined =
        body.discount === null ? undefined : body.discount ?? existingDiscount;

      if (resultingDiscount) {
        const discountError = validateDiscountConfig(resultingDiscount, basePrice);
        if (discountError) throw invalidDiscountError(discountError);
      }

      const updated = await deps.productRepository.updateProduct(productId, {
        ...(body.categoryId === undefined ? {} : { categoryId }),
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.description === undefined ? {} : { description: body.description }),
        ...(body.slug === undefined ? {} : { slug: body.slug }),
        ...(body.basePrice === undefined ? {} : { basePrice: body.basePrice }),
        ...(body.imageUrls === undefined ? {} : { imageUrls: body.imageUrls }),
        ...(body.flags === undefined
          ? {}
          : { flags: normalizeFlags(body.flags, normalizeFlags(existing.flags)) }),
        ...(body.discount === undefined
          ? {}
          : { discount: body.discount === null ? null : body.discount }),
        ...(body.type === undefined ? {} : { type: body.type }),
        ...(body.isAvailable === undefined ? {} : { isAvailable: body.isAvailable })
      });
      if (!updated) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');

      return mapAdminProductDetail(updated, deps.now());
    },

    async deactivateProduct(productId) {
      const updated = await deps.productRepository.deactivateProduct(productId);
      if (!updated) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
      const category = await deps.categoryRepository.findCategoryById(updated.categoryId);
      return mapAdminProductSummary(updated, category, deps.now());
    }
  };
}
