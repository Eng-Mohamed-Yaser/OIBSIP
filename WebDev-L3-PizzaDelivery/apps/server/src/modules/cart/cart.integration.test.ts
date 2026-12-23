import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import {
  requireTestDatabase,
  resetBusinessCollections,
  seedCatalog
} from '../../test/business-fixtures.js';
import { CartModel } from './models/cart.model.js';
import { createCartService } from './services/cart.service.js';

async function settledError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Expected promise to reject');
    },
    (error: unknown) => error
  );
}

function isValidationError(error: unknown): boolean {
  return error instanceof Error && error.name === 'ZodError' && 'issues' in error;
}

describe('cart integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await CartModel.init();
  });

  beforeEach(async () => {
    await resetBusinessCollections();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('enforces optimistic cart versions and allows creation with expectedVersion 0', async () => {
    const catalog = await seedCatalog({});
    const service = createCartService();
    const userId = catalog.userId.toString();
    const baseInput = {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const created = await service.addItem(userId, { ...baseInput, expectedVersion: 0 });
    expect(created.version).toBe(1);
    expect(created.items).toHaveLength(1);
    const itemId = created.items[0]!.id;

    const staleAdd = await settledError(
      service.addItem(userId, { ...baseInput, expectedVersion: 0 })
    );
    expect(staleAdd).toMatchObject({ statusCode: 409, code: 'CART_VERSION_CONFLICT' });

    const staleUpdate = await settledError(
      service.updateItemQuantity(userId, itemId, { quantity: 3, expectedVersion: 0 })
    );
    expect(staleUpdate).toMatchObject({ code: 'CART_VERSION_CONFLICT' });

    const updated = await service.updateItemQuantity(userId, itemId, {
      quantity: 3,
      expectedVersion: 1
    });
    expect(updated.version).toBe(2);
    expect(updated.items[0]).toMatchObject({ quantity: 3 });

    const staleRemove = await settledError(
      service.removeItem(userId, itemId, { expectedVersion: 1 })
    );
    expect(staleRemove).toMatchObject({ code: 'CART_VERSION_CONFLICT' });

    const removed = await service.removeItem(userId, itemId, { expectedVersion: 2 });
    expect(removed.version).toBe(3);
    expect(removed.items).toHaveLength(0);

    // The persisted cart remains at the last committed version.
    const persisted = await CartModel.findOne({ userId: catalog.userId }).exec();
    expect(persisted?.version).toBe(3);
    expect(persisted?.items).toHaveLength(0);
  });

  it('merges identical items canonically regardless of customization array order', async () => {
    const catalog = await seedCatalog({ secondIngredientUnit: 'gram' });
    const service = createCartService();
    const userId = catalog.userId.toString();
    const baseInput = {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const first = await service.addItem(userId, baseInput);
    const second = await service.addItem(userId, { ...baseInput, quantity: 2 });
    expect(second.version).toBe(2);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]).toMatchObject({ quantity: 3 });
    expect(second.items[0]?.lineTotal).toBe(first.items[0]!.unitPrice * 3);
    expect(second.pricing.subtotal).toBe(first.items[0]!.unitPrice * 3);

    const removedForward = await service.addItem(userId, {
      ...baseInput,
      customization: {
        removedIngredientIds: [
          catalog.ingredientId.toString(),
          catalog.secondIngredientId.toString()
        ],
        addedIngredients: []
      }
    });
    expect(removedForward.items).toHaveLength(2);

    const removedReversed = await service.addItem(userId, {
      ...baseInput,
      customization: {
        removedIngredientIds: [
          catalog.secondIngredientId.toString(),
          catalog.ingredientId.toString()
        ],
        addedIngredients: []
      }
    });
    expect(removedReversed.items).toHaveLength(2);
    const customizedItem = removedReversed.items.find(
      (item) => item.customization !== undefined
    );
    expect(customizedItem?.quantity).toBe(2);
    expect(customizedItem?.customization?.removedIngredientIds).toEqual(
      [catalog.ingredientId.toString(), catalog.secondIngredientId.toString()].sort()
    );
    expect(removedReversed.version).toBe(4);

    // Concurrent additions without expectedVersion retry against fresh state and still merge.
    await Promise.all([service.addItem(userId, baseInput), service.addItem(userId, baseInput)]);
    const finalCart = await service.getCart(userId);
    const baseItem = finalCart?.items.find((item) => item.customization === undefined);
    expect(baseItem?.quantity).toBe(5);
    expect(finalCart?.items).toHaveLength(2);
    expect(finalCart?.version).toBe(6);
  });

  it('rejects customization on ready-made products and declared product type mismatches', async () => {
    const ready = await seedCatalog({ productType: 'ready_made' });
    const customizable = await seedCatalog({ productType: 'customizable' });
    const service = createCartService();
    const readyInput = {
      productId: ready.productId.toString(),
      recipeId: ready.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const customized = await settledError(
      service.addItem(ready.userId.toString(), {
        ...readyInput,
        customization: {
          removedIngredientIds: [ready.ingredientId.toString()],
          addedIngredients: []
        }
      })
    );
    expect(customized).toMatchObject({ statusCode: 400, code: 'CUSTOMIZATION_NOT_ALLOWED' });

    const declaredMismatch = await settledError(
      service.addItem(ready.userId.toString(), { ...readyInput, productType: 'customizable' })
    );
    expect(declaredMismatch).toMatchObject({ statusCode: 400, code: 'PRODUCT_TYPE_MISMATCH' });

    const wrongDeclaration = await settledError(
      service.addItem(customizable.userId.toString(), {
        productId: customizable.productId.toString(),
        recipeId: customizable.recipeId.toString(),
        recipeVersion: 1,
        productType: 'ready_made',
        quantity: 1
      })
    );
    expect(wrongDeclaration).toMatchObject({ code: 'PRODUCT_TYPE_MISMATCH' });

    const ok = await service.addItem(ready.userId.toString(), {
      ...readyInput,
      productType: 'ready_made',
      customization: { removedIngredientIds: [], addedIngredients: [] }
    });
    expect(ok.items).toHaveLength(1);
    expect(ok.items[0]).toMatchObject({ productType: 'ready_made' });
    expect(ok.items[0]?.customization).toBeUndefined();
    expect(await CartModel.countDocuments({ userId: ready.userId })).toBe(1);
  });

  it('rejects ingredient unit mismatches in selections and recipes', async () => {
    const catalog = await seedCatalog({
      ingredientUnit: 'gram',
      secondIngredientUnit: 'gram'
    });
    const service = createCartService();
    const baseInput = {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const wrongSelectionUnit = await settledError(
      service.addItem(catalog.userId.toString(), {
        ...baseInput,
        customization: {
          removedIngredientIds: [],
          addedIngredients: [
            {
              ingredientId: catalog.secondIngredientId.toString(),
              quantity: 1,
              unit: 'piece'
            }
          ]
        }
      })
    );
    expect(wrongSelectionUnit).toMatchObject({
      statusCode: 400,
      code: 'INVALID_CUSTOMIZATION'
    });

    const wrongSelectionUnitOnExisting = await settledError(
      service.addItem(catalog.userId.toString(), {
        ...baseInput,
        customization: {
          removedIngredientIds: [],
          addedIngredients: [
            {
              ingredientId: catalog.ingredientId.toString(),
              quantity: 50,
              unit: 'piece'
            }
          ]
        }
      })
    );
    expect(wrongSelectionUnitOnExisting).toMatchObject({
      statusCode: 400,
      code: 'INVALID_CUSTOMIZATION'
    });

    // Make the recipe unit disagree with the referenced ingredient unit.
    await requireTestDatabase()
      .collection('recipes')
      .updateOne(
        { _id: catalog.recipeId },
        { $set: { 'ingredients.0.unit': 'milliliter' } }
      );
    const recipeUnitMismatch = await settledError(
      service.addItem(catalog.userId.toString(), {
        ...baseInput,
        customization: {
          removedIngredientIds: [catalog.ingredientId.toString()],
          addedIngredients: []
        }
      })
    );
    expect(recipeUnitMismatch).toMatchObject({ code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' });
    expect(await CartModel.countDocuments({ userId: catalog.userId })).toBe(0);
  });

  it('returns stable application errors for unavailable or stale catalog references', async () => {
    const service = createCartService();
    const db = requireTestDatabase();

    const unknownProduct = await seedCatalog({});
    const missingProduct = await settledError(
      service.addItem(unknownProduct.userId.toString(), {
        productId: new Types.ObjectId().toString(),
        recipeId: unknownProduct.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1
      })
    );
    expect(missingProduct).toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const wrongVersion = await settledError(
      service.addItem(unknownProduct.userId.toString(), {
        productId: unknownProduct.productId.toString(),
        recipeId: unknownProduct.recipeId.toString(),
        recipeVersion: 2,
        quantity: 1
      })
    );
    expect(wrongVersion).toMatchObject({ statusCode: 404, code: 'RECIPE_VERSION_NOT_FOUND' });

    const unavailableProduct = await seedCatalog({});
    await db
      .collection('products')
      .updateOne({ _id: unavailableProduct.productId }, { $set: { isAvailable: false } });
    const productUnavailable = await settledError(
      service.addItem(unavailableProduct.userId.toString(), {
        productId: unavailableProduct.productId.toString(),
        recipeId: unavailableProduct.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1
      })
    );
    expect(productUnavailable).toMatchObject({ statusCode: 409, code: 'PRODUCT_UNAVAILABLE' });

    const inactiveCategory = await seedCatalog({});
    await db
      .collection('categories')
      .updateOne({ _id: inactiveCategory.categoryId }, { $set: { isActive: false } });
    const categoryInactive = await settledError(
      service.addItem(inactiveCategory.userId.toString(), {
        productId: inactiveCategory.productId.toString(),
        recipeId: inactiveCategory.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1
      })
    );
    expect(categoryInactive).toMatchObject({ code: 'PRODUCT_UNAVAILABLE' });

    const staleRecipe = await seedCatalog({});
    await db
      .collection('products')
      .updateOne(
        { _id: staleRecipe.productId },
        { $set: { activeRecipeId: new Types.ObjectId() } }
      );
    const stale = await settledError(
      service.addItem(staleRecipe.userId.toString(), {
        productId: staleRecipe.productId.toString(),
        recipeId: staleRecipe.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1
      })
    );
    expect(stale).toMatchObject({ statusCode: 409, code: 'CART_ITEM_STALE' });

    const unavailableIngredient = await seedCatalog({});
    await db
      .collection('ingredients')
      .updateOne(
        { _id: unavailableIngredient.ingredientId },
        { $set: { isAvailable: false } }
      );
    const ingredientUnavailable = await settledError(
      service.addItem(unavailableIngredient.userId.toString(), {
        productId: unavailableIngredient.productId.toString(),
        recipeId: unavailableIngredient.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1,
        customization: {
          removedIngredientIds: [],
          addedIngredients: [
            {
              ingredientId: unavailableIngredient.ingredientId.toString(),
              quantity: 20,
              unit: 'gram'
            }
          ]
        }
      })
    );
    expect(ingredientUnavailable).toMatchObject({
      statusCode: 409,
      code: 'INGREDIENT_UNAVAILABLE'
    });

    const unknownAdded = await settledError(
      service.addItem(unavailableIngredient.userId.toString(), {
        productId: unavailableIngredient.productId.toString(),
        recipeId: unavailableIngredient.recipeId.toString(),
        recipeVersion: 1,
        quantity: 1,
        customization: {
          removedIngredientIds: [],
          addedIngredients: [
            {
              ingredientId: new Types.ObjectId().toString(),
              quantity: 20,
              unit: 'gram'
            }
          ]
        }
      })
    );
    expect(unknownAdded).toMatchObject({ statusCode: 404, code: 'INGREDIENT_NOT_FOUND' });
    expect(await CartModel.countDocuments()).toBe(0);
  });

  it('rejects invalid customization invariants', async () => {
    const catalog = await seedCatalog({});
    const service = createCartService();
    const userId = catalog.userId.toString();
    const baseInput = {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const unknownRemoved = await settledError(
      service.addItem(userId, {
        ...baseInput,
        customization: {
          removedIngredientIds: [catalog.secondIngredientId.toString()],
          addedIngredients: []
        }
      })
    );
    expect(unknownRemoved).toMatchObject({ statusCode: 400, code: 'INVALID_CUSTOMIZATION' });

    const duplicateRemoved = await settledError(
      service.addItem(userId, {
        ...baseInput,
        customization: {
          removedIngredientIds: [
            catalog.ingredientId.toString(),
            catalog.ingredientId.toString()
          ],
          addedIngredients: []
        }
      })
    );
    expect(duplicateRemoved).toMatchObject({ code: 'INVALID_CUSTOMIZATION' });

    const replacementNotRemoved = await settledError(
      service.addItem(userId, {
        ...baseInput,
        customization: {
          removedIngredientIds: [],
          addedIngredients: [
            {
              ingredientId: catalog.ingredientId.toString(),
              quantity: 20,
              unit: 'gram',
              replacesIngredientId: catalog.secondIngredientId.toString()
            }
          ]
        }
      })
    );
    expect(replacementNotRemoved).toMatchObject({ code: 'INVALID_CUSTOMIZATION' });
    expect(await CartModel.countDocuments()).toBe(0);
  });

  it('validates cart input payloads and item existence at runtime', async () => {
    const catalog = await seedCatalog({});
    const service = createCartService();
    const userId = catalog.userId.toString();
    const baseInput = {
      productId: catalog.productId.toString(),
      recipeId: catalog.recipeId.toString(),
      recipeVersion: 1,
      quantity: 1
    };

    const validationErrors = await Promise.all([
      settledError(service.addItem(userId, { ...baseInput, quantity: 0 })),
      settledError(service.addItem(userId, { ...baseInput, quantity: 1.5 })),
      settledError(service.addItem(userId, { ...baseInput, recipeVersion: 0 })),
      settledError(service.addItem(userId, { ...baseInput, expectedVersion: -1 })),
      settledError(service.addItem(userId, { ...baseInput, unexpected: 'value' })),
      settledError(service.addItem(userId, { ...baseInput, productId: 'invalid' })),
      settledError(
        service.addItem(userId, {
          ...baseInput,
          customization: {
            removedIngredientIds: [],
            addedIngredients: [
              {
                ingredientId: catalog.ingredientId.toString(),
                quantity: 0,
                unit: 'gram'
              }
            ]
          }
        })
      ),
      settledError(service.addItem(userId, { ...baseInput, productType: 'unknown' })),
      settledError(service.addItem('not-an-object-id', baseInput)),
      settledError(
        service.updateItemQuantity(userId, new Types.ObjectId().toString(), {
          quantity: 2,
          extra: true
        })
      ),
      settledError(
        service.removeItem(userId, new Types.ObjectId().toString(), { expectedVersion: 'x' })
      )
    ]);
    for (const error of validationErrors) {
      expect(isValidationError(error)).toBe(true);
    }

    const missingCart = await settledError(
      service.updateItemQuantity(userId, new Types.ObjectId().toString(), { quantity: 2 })
    );
    expect(missingCart).toMatchObject({ statusCode: 404, code: 'CART_NOT_FOUND' });

    const cart = await service.addItem(userId, baseInput);
    const missingItem = await settledError(
      service.updateItemQuantity(userId, new Types.ObjectId().toString(), { quantity: 2 })
    );
    expect(missingItem).toMatchObject({ statusCode: 404, code: 'CART_ITEM_NOT_FOUND' });
    const missingRemove = await settledError(
      service.removeItem(userId, new Types.ObjectId().toString())
    );
    expect(missingRemove).toMatchObject({ statusCode: 404, code: 'CART_ITEM_NOT_FOUND' });
    expect((await service.getCart(userId))?.items[0]?.id).toBe(cart.items[0]?.id);
  });
});
