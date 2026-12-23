import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import * as cartRepository from '../repositories/cart.repository.js';
import * as cartReferenceRepository from '../repositories/cart-reference.repository.js';
import { priceCartItem, type RawCartCustomization } from './cart-pricing.js';
import { canonicalCartItemKey, canonicalizeCustomization } from './cart-canonical.js';
import {
  cartItemAddInputSchema,
  cartItemQuantityUpdateInputSchema,
  cartItemRemoveInputSchema,
  cartObjectIdSchema
} from '../validators/cart.schemas.js';
import type { CartDocument } from '../models/cart.model.js';
import type { CartItem, CartResponse } from '../types/cart.types.js';
import { CART_CURRENCY } from '../types/cart.types.js';
import type { ProductReferenceRecord, RecipeReferenceRecord, IngredientReferenceRecord } from '../repositories/cart-reference.repository.js';

export interface CartServiceDependencies {
  cartRepository: Pick<typeof cartRepository, 'findCartByUserId' | 'mutateCart'>;
  referenceRepository: Pick<
    typeof cartReferenceRepository,
    'findProductById' | 'findCategoryById' | 'findRecipeVersion' | 'findIngredientsByIds'
  >;
  now?: (() => Date) | undefined;
}

const defaultDependencies: CartServiceDependencies = {
  cartRepository,
  referenceRepository: cartReferenceRepository
};

function parseUserId(rawUserId: string): Types.ObjectId {
  return new Types.ObjectId(cartObjectIdSchema.parse(rawUserId));
}

function parseItemId(rawItemId: string): Types.ObjectId {
  return new Types.ObjectId(cartObjectIdSchema.parse(rawItemId));
}

function toRawCustomization(
  customization: CartItem['customization']
): RawCartCustomization | undefined {
  if (!customization) return undefined;
  return {
    removedIngredientIds: customization.removedIngredientIds.map((id) => id.toString()),
    addedIngredients: customization.addedIngredients.map((selection) => ({
      ingredientId: selection.ingredientId.toString(),
      quantity: selection.quantity,
      unit: selection.unit,
      ...(selection.replacesIngredientId === undefined
        ? {}
        : { replacesIngredientId: selection.replacesIngredientId.toString() })
    }))
  };
}

function detachCustomization(customization: CartItem['customization']): CartItem['customization'] {
  if (!customization) return undefined;
  return {
    removedIngredientIds: [...customization.removedIngredientIds],
    addedIngredients: customization.addedIngredients.map((selection) => ({
      ingredientId: selection.ingredientId,
      quantity: selection.quantity,
      unit: selection.unit,
      pricingSnapshot: {
        unitQuantity: selection.pricingSnapshot.unitQuantity,
        unit: selection.pricingSnapshot.unit,
        price: selection.pricingSnapshot.price
      },
      additionalPrice: selection.additionalPrice,
      ...(selection.replacesIngredientId == null
        ? {}
        : { replacesIngredientId: selection.replacesIngredientId })
    }))
  };
}

// Mongoose subdocuments expose toObject() at runtime; this explicit copy keeps the mutation
// callback working with plain, detached CartItem values under strict TypeScript types.
function readCartItems(cart: CartDocument | null): CartItem[] {
  if (!cart) return [];
  return cart.items.map((item) => {
    const customization = detachCustomization(item.customization);
    return {
      _id: item._id,
      productId: item.productId,
      productType: item.productType,
      recipeId: item.recipeId,
      recipeVersion: item.recipeVersion,
      quantity: item.quantity,
      ...(customization === undefined ? {} : { customization }),
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      addedAt: item.addedAt,
      updatedAt: item.updatedAt
    };
  });
}

function toCartResponse(cart: CartDocument): CartResponse {
  const subtotal = cart.items.reduce((sum, item) => sum + item.lineTotal, 0);
  return {
    id: cart._id.toString(),
    userId: cart.userId.toString(),
    items: cart.items.map((item) => ({
      id: item._id.toString(),
      productId: item.productId.toString(),
      productType: item.productType,
      recipeId: item.recipeId.toString(),
      recipeVersion: item.recipeVersion,
      quantity: item.quantity,
      ...(item.customization
        ? {
            customization: {
              removedIngredientIds: item.customization.removedIngredientIds.map((id) =>
                id.toString()
              ),
              addedIngredients: item.customization.addedIngredients.map((selection) => ({
                ingredientId: selection.ingredientId.toString(),
                quantity: selection.quantity,
                unit: selection.unit,
                pricingSnapshot: {
                  unitQuantity: selection.pricingSnapshot.unitQuantity,
                  unit: selection.pricingSnapshot.unit,
                  price: selection.pricingSnapshot.price
                },
                additionalPrice: selection.additionalPrice,
                ...(selection.replacesIngredientId === undefined
                  ? {}
                  : { replacesIngredientId: selection.replacesIngredientId.toString() })
              }))
            }
          }
        : {}),
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
      addedAt: item.addedAt.toISOString(),
      updatedAt: item.updatedAt.toISOString()
    })),
    currency: cart.currency,
    version: cart.version,
    pricing: {
      subtotal,
      itemCount: cart.items.length,
      currency: CART_CURRENCY
    },
    createdAt: cart.createdAt.toISOString(),
    updatedAt: cart.updatedAt.toISOString()
  };
}

export interface CartItemPricingContext {
  product: ProductReferenceRecord;
  recipe: RecipeReferenceRecord;
  ingredients: ReadonlyMap<string, IngredientReferenceRecord>;
}

export class CartService {
  constructor(private readonly dependencies: CartServiceDependencies = defaultDependencies) {}

  private currentDate(): Date {
    return this.dependencies.now ? this.dependencies.now() : new Date();
  }

  private async loadPricingContext(
    productId: Types.ObjectId,
    recipeId: Types.ObjectId,
    recipeVersion: number
  ): Promise<CartItemPricingContext> {
    const product = await this.dependencies.referenceRepository.findProductById(productId);
    if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
    if (!product.isAvailable) {
      throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
    }
    if (!product.activeRecipeId) {
      throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
    }
    const category = await this.dependencies.referenceRepository.findCategoryById(
      product.categoryId
    );
    if (!category || !category.isActive) {
      throw new AppError(409, 'Product is not available for purchase', 'PRODUCT_UNAVAILABLE');
    }
    if (!product.activeRecipeId.equals(recipeId)) {
      throw new AppError(
        409,
        'Product recipe is no longer the active recipe; refresh the cart item',
        'CART_ITEM_STALE'
      );
    }
    const recipe = await this.dependencies.referenceRepository.findRecipeVersion(
      recipeId,
      recipeVersion
    );
    if (!recipe) {
      throw new AppError(404, 'Recipe version not found', 'RECIPE_VERSION_NOT_FOUND');
    }
    if (!recipe.productId.equals(product._id)) {
      throw new AppError(409, 'Recipe does not match the selected product', 'CART_ITEM_STALE');
    }
    const ingredientIds = new Set<string>();
    for (const line of recipe.ingredients) ingredientIds.add(line.ingredientId.toString());
    const ingredients = await this.dependencies.referenceRepository.findIngredientsByIds(
      [...ingredientIds].map((id) => new Types.ObjectId(id))
    );
    return { product, recipe, ingredients };
  }

  private async loadPricingContextForCustomization(
    productId: Types.ObjectId,
    recipeId: Types.ObjectId,
    recipeVersion: number,
    addedIngredientIds: string[]
  ): Promise<CartItemPricingContext> {
    const context = await this.loadPricingContext(productId, recipeId, recipeVersion);
    const baseIds = new Set(
      context.recipe.ingredients.map((line) => line.ingredientId.toString())
    );
    const missingAdded = addedIngredientIds.filter((id) => !baseIds.has(id));
    if (missingAdded.length > 0) {
      const extra = await this.dependencies.referenceRepository.findIngredientsByIds(
        missingAdded.map((id) => new Types.ObjectId(id))
      );
      const merged = new Map(context.ingredients);
      for (const [key, value] of extra) merged.set(key, value);
      return { ...context, ingredients: merged };
    }
    return context;
  }

  async getCart(rawUserId: string): Promise<CartResponse | null> {
    const userId = parseUserId(rawUserId);
    const cart = await this.dependencies.cartRepository.findCartByUserId(userId);
    return cart ? toCartResponse(cart) : null;
  }

  async addItem(rawUserId: string, rawInput: unknown): Promise<CartResponse> {
    const userId = parseUserId(rawUserId);
    const input = cartItemAddInputSchema.parse(rawInput);
    const productId = new Types.ObjectId(input.productId);
    const recipeId = new Types.ObjectId(input.recipeId);
    const addedIngredientIds = (input.customization?.addedIngredients ?? []).map(
      (selection) => selection.ingredientId
    );
    const context = await this.loadPricingContextForCustomization(
      productId,
      recipeId,
      input.recipeVersion,
      addedIngredientIds
    );
    if (input.productType !== undefined && input.productType !== context.product.type) {
      throw new AppError(
        400,
        'Declared product type does not match the catalog product',
        'PRODUCT_TYPE_MISMATCH'
      );
    }
    const now = this.currentDate();
    const priced = priceCartItem({
      product: context.product,
      recipe: context.recipe,
      ingredients: context.ingredients,
      quantity: input.quantity,
      customization: input.customization,
      now
    });

    const customization = canonicalizeCustomization(priced.customization);
    const newIdentity = {
      productId,
      recipeId,
      recipeVersion: input.recipeVersion,
      ...(customization === undefined ? {} : { customization })
    };
    const newKey = canonicalCartItemKey(newIdentity);

    const updated = await this.dependencies.cartRepository.mutateCart(
      userId,
      input.expectedVersion,
      (current) => {
        const existingItems: CartItem[] = readCartItems(current);
        const matchingIndex = existingItems.findIndex(
          (item) => canonicalCartItemKey(item) === newKey
        );
        if (matchingIndex >= 0) {
          const existing = existingItems[matchingIndex]!;
          const mergedQuantity = existing.quantity + input.quantity;
          const lineTotal = priced.unitPrice * mergedQuantity;
          if (!Number.isSafeInteger(lineTotal)) {
            throw new AppError(400, 'Cart line total exceeds supported range', 'INVALID_QUANTITY');
          }
          const merged: CartItem = {
            ...existing,
            quantity: mergedQuantity,
            unitPrice: priced.unitPrice,
            lineTotal,
            updatedAt: now
          };
          return existingItems.map((item, index) => (index === matchingIndex ? merged : item));
        }
        const item: CartItem = {
          _id: new Types.ObjectId(),
          productId,
          productType: priced.productType,
          recipeId,
          recipeVersion: input.recipeVersion,
          quantity: input.quantity,
          ...(customization === undefined ? {} : { customization }),
          unitPrice: priced.unitPrice,
          lineTotal: priced.lineTotal,
          addedAt: now,
          updatedAt: now
        };
        return [...existingItems, item];
      }
    );
    return toCartResponse(updated);
  }

  async updateItemQuantity(
    rawUserId: string,
    rawItemId: string,
    rawInput: unknown
  ): Promise<CartResponse> {
    const userId = parseUserId(rawUserId);
    const itemId = parseItemId(rawItemId);
    const input = cartItemQuantityUpdateInputSchema.parse(rawInput);
    const updated = await this.dependencies.cartRepository.mutateCart(
      userId,
      input.expectedVersion,
      (current) => {
        if (!current) throw new AppError(404, 'Cart not found', 'CART_NOT_FOUND');
        const items: CartItem[] = readCartItems(current);
        const index = items.findIndex((item) => item._id.equals(itemId));
        if (index < 0) throw new AppError(404, 'Cart item not found', 'CART_ITEM_NOT_FOUND');
        const existing = items[index]!;
        const lineTotal = existing.unitPrice * input.quantity;
        if (!Number.isSafeInteger(lineTotal)) {
          throw new AppError(400, 'Cart line total exceeds supported range', 'INVALID_QUANTITY');
        }
        const updatedItem: CartItem = {
          ...existing,
          quantity: input.quantity,
          lineTotal,
          updatedAt: this.currentDate()
        };
        return items.map((item, itemIndex) => (itemIndex === index ? updatedItem : item));
      }
    );
    return toCartResponse(updated);
  }

  async removeItem(
    rawUserId: string,
    rawItemId: string,
    rawInput: unknown = {}
  ): Promise<CartResponse> {
    const userId = parseUserId(rawUserId);
    const itemId = parseItemId(rawItemId);
    const input = cartItemRemoveInputSchema.parse(rawInput);
    const updated = await this.dependencies.cartRepository.mutateCart(
      userId,
      input.expectedVersion,
      (current) => {
        if (!current) throw new AppError(404, 'Cart not found', 'CART_NOT_FOUND');
        const items: CartItem[] = readCartItems(current);
        if (!items.some((item) => item._id.equals(itemId))) {
          throw new AppError(404, 'Cart item not found', 'CART_ITEM_NOT_FOUND');
        }
        return items.filter((item) => !item._id.equals(itemId));
      }
    );
    return toCartResponse(updated);
  }
}

export function createCartService(
  dependencies: CartServiceDependencies = defaultDependencies
): CartService {
  return new CartService(dependencies);
}

export function storedCartItemToRawCustomization(
  customization: CartItem['customization']
): RawCartCustomization | undefined {
  return toRawCustomization(customization);
}
