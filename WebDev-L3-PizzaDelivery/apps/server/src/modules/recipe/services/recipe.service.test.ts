import { Types, type ClientSession } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { RecipeDocument } from '../models/recipe.model.js';
import {
  RECIPE_VERSION_MAX_ATTEMPTS,
  RecipeService,
  type RecipeServiceDependencies
} from './recipe.service.js';

const PRODUCT_ID = new Types.ObjectId('64b000000000000000000010');
const OTHER_PRODUCT_ID = new Types.ObjectId('64b000000000000000000011');
const RECIPE_ID = new Types.ObjectId('64b000000000000000000020');
const OTHER_RECIPE_ID = new Types.ObjectId('64b000000000000000000021');
const INGREDIENT_ID = new Types.ObjectId('64b000000000000000000030');
const ADMIN_ID = new Types.ObjectId('64b000000000000000000040');
const CREATED_AT = new Date('2026-01-01T00:00:00.000Z');
const UPDATED_AT = new Date('2026-02-01T00:00:00.000Z');

function recipeDocument(overrides: Record<string, unknown> = {}): RecipeDocument {
  return {
    _id: RECIPE_ID,
    productId: PRODUCT_ID,
    version: 1,
    ingredients: [{ ingredientId: INGREDIENT_ID, quantity: 100, unit: 'gram' }],
    isActive: false,
    createdBy: ADMIN_ID,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    ...overrides
  } as unknown as RecipeDocument;
}

function productRecord() {
  return { _id: PRODUCT_ID, activeRecipeId: RECIPE_ID };
}

function ingredientReferences(unit = 'gram') {
  return new Map([[INGREDIENT_ID.toString(), { _id: INGREDIENT_ID, unit }]]);
}

function createDependencies() {
  const recipeRepository = {
    createRecipe: vi.fn(),
    findLatestRecipeVersion: vi.fn(),
    findRecipeById: vi.fn(),
    findRecipeVersion: vi.fn(),
    listRecipesByProduct: vi.fn()
  };
  const recipeReferenceRepository = {
    findProductById: vi.fn(),
    findIngredientsByIds: vi.fn(),
    isAuthorizedAdmin: vi.fn()
  };
  const recipeActivationRepository = {
    activateRecipeVersion: vi.fn()
  };
  const dependencies: RecipeServiceDependencies = {
    recipeRepository,
    recipeReferenceRepository,
    recipeActivationRepository
  };
  return {
    service: new RecipeService(dependencies),
    recipeRepository,
    recipeReferenceRepository,
    recipeActivationRepository
  };
}

const validInput = {
  ingredients: [
    { ingredientId: INGREDIENT_ID.toString(), quantity: 60, unit: 'gram' },
    { ingredientId: INGREDIENT_ID.toString(), quantity: 40, unit: 'gram' }
  ]
};

describe('RecipeService', () => {
  it('rejects create when the actor is not a persisted active verified admin', async () => {
    const deps = createDependencies();
    deps.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(false);

    await expect(
      deps.service.createRecipeVersion(PRODUCT_ID.toString(), validInput, ADMIN_ID.toString())
    ).rejects.toMatchObject({ statusCode: 403, code: 'RECIPE_ACTOR_NOT_AUTHORIZED' });
    expect(deps.recipeReferenceRepository.findProductById).not.toHaveBeenCalled();
    expect(deps.recipeRepository.createRecipe).not.toHaveBeenCalled();
  });

  it('rejects create for a missing product or invalid ingredients without writing', async () => {
    const missingProduct = createDependencies();
    missingProduct.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    missingProduct.recipeReferenceRepository.findProductById.mockResolvedValue(null);
    await expect(
      missingProduct.service.createRecipeVersion(
        PRODUCT_ID.toString(),
        validInput,
        ADMIN_ID.toString()
      )
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const missingIngredient = createDependencies();
    missingIngredient.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    missingIngredient.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    missingIngredient.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(new Map());
    await expect(
      missingIngredient.service.createRecipeVersion(
        PRODUCT_ID.toString(),
        validInput,
        ADMIN_ID.toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECIPE_INGREDIENT_NOT_FOUND' });
    expect(missingIngredient.recipeRepository.createRecipe).not.toHaveBeenCalled();

    const unitMismatch = createDependencies();
    unitMismatch.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    unitMismatch.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    unitMismatch.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(
      ingredientReferences('piece')
    );
    await expect(
      unitMismatch.service.createRecipeVersion(
        PRODUCT_ID.toString(),
        validInput,
        ADMIN_ID.toString()
      )
    ).rejects.toMatchObject({ statusCode: 400, code: 'RECIPE_INGREDIENT_UNIT_MISMATCH' });
    expect(unitMismatch.recipeRepository.createRecipe).not.toHaveBeenCalled();

    await expect(
      createDependencies().service.createRecipeVersion(
        PRODUCT_ID.toString(),
        { ingredients: [] },
        ADMIN_ID.toString()
      )
    ).rejects.toThrow();
  });

  it('creates the next inactive version using consolidated ingredients', async () => {
    const deps = createDependencies();
    deps.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    deps.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    deps.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(ingredientReferences());
    deps.recipeRepository.findLatestRecipeVersion.mockResolvedValue(null);
    deps.recipeRepository.createRecipe.mockResolvedValue(
      recipeDocument({
        ingredients: [{ ingredientId: INGREDIENT_ID, quantity: 100, unit: 'gram' }]
      })
    );

    const result = await deps.service.createRecipeVersion(
      PRODUCT_ID.toString(),
      validInput,
      ADMIN_ID.toString()
    );

    expect(deps.recipeReferenceRepository.findProductById).toHaveBeenCalledWith(PRODUCT_ID);
    expect(deps.recipeRepository.createRecipe).toHaveBeenCalledWith({
      productId: PRODUCT_ID,
      version: 1,
      ingredients: [{ ingredientId: INGREDIENT_ID, quantity: 100, unit: 'gram' }],
      isActive: false,
      createdBy: ADMIN_ID
    });
    expect(result).toEqual({
      id: RECIPE_ID.toString(),
      productId: PRODUCT_ID.toString(),
      version: 1,
      ingredients: [{ ingredientId: INGREDIENT_ID.toString(), quantity: 100, unit: 'gram' }],
      isActive: false,
      createdBy: ADMIN_ID.toString(),
      createdAt: CREATED_AT.toISOString(),
      updatedAt: UPDATED_AT.toISOString()
    });
  });

  it('retries duplicate version conflicts and maps exhaustion to RECIPE_VERSION_CONFLICT', async () => {
    const retry = createDependencies();
    retry.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    retry.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    retry.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(ingredientReferences());
    retry.recipeRepository.findLatestRecipeVersion
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(1);
    retry.recipeRepository.createRecipe
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValueOnce(recipeDocument({ version: 2 }));

    const result = await retry.service.createRecipeVersion(
      PRODUCT_ID.toString(),
      validInput,
      ADMIN_ID.toString()
    );
    expect(retry.recipeRepository.createRecipe).toHaveBeenCalledTimes(2);
    expect(retry.recipeRepository.createRecipe).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ version: 1 })
    );
    expect(retry.recipeRepository.createRecipe).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ version: 2 })
    );
    expect(result.version).toBe(2);

    const exhausted = createDependencies();
    exhausted.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    exhausted.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    exhausted.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(ingredientReferences());
    exhausted.recipeRepository.findLatestRecipeVersion.mockResolvedValue(1);
    exhausted.recipeRepository.createRecipe.mockRejectedValue({ code: 11000 });

    await expect(
      exhausted.service.createRecipeVersion(
        PRODUCT_ID.toString(),
        validInput,
        ADMIN_ID.toString()
      )
    ).rejects.toMatchObject({ statusCode: 409, code: 'RECIPE_VERSION_CONFLICT' });
    expect(exhausted.recipeRepository.createRecipe).toHaveBeenCalledTimes(
      RECIPE_VERSION_MAX_ATTEMPTS
    );

    const otherError = createDependencies();
    otherError.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    otherError.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    otherError.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(
      ingredientReferences()
    );
    otherError.recipeRepository.findLatestRecipeVersion.mockResolvedValue(null);
    otherError.recipeRepository.createRecipe.mockRejectedValue(new Error('write failed'));

    await expect(
      otherError.service.createRecipeVersion(
        PRODUCT_ID.toString(),
        validInput,
        ADMIN_ID.toString()
      )
    ).rejects.toThrow('write failed');
    expect(otherError.recipeRepository.createRecipe).toHaveBeenCalledTimes(1);
  });

  it('lists versions with pagination metadata and rejects missing products', async () => {
    const missing = createDependencies();
    missing.recipeReferenceRepository.findProductById.mockResolvedValue(null);
    await expect(
      missing.service.listProductRecipes(PRODUCT_ID.toString(), {})
    ).rejects.toMatchObject({ statusCode: 404, code: 'PRODUCT_NOT_FOUND' });

    const deps = createDependencies();
    deps.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    deps.recipeRepository.listRecipesByProduct.mockResolvedValue({
      items: [recipeDocument({ version: 2 }), recipeDocument({ version: 1 })],
      total: 3
    });

    const result = await deps.service.listProductRecipes(PRODUCT_ID.toString(), {
      page: '2',
      limit: '2'
    });
    expect(deps.recipeRepository.listRecipesByProduct).toHaveBeenCalledWith(PRODUCT_ID, {
      page: 2,
      limit: 2
    });
    expect(result.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect(result.items.map((item) => item.version)).toEqual([2, 1]);

    const empty = createDependencies();
    empty.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    empty.recipeRepository.listRecipesByProduct.mockResolvedValue({ items: [], total: 0 });
    const defaulted = await empty.service.listProductRecipes(PRODUCT_ID.toString());
    expect(empty.recipeRepository.listRecipesByProduct).toHaveBeenCalledWith(PRODUCT_ID, {
      page: 1,
      limit: 20
    });
    expect(defaulted.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
  });

  it('gets a recipe by id and maps missing recipes to 404', async () => {
    const deps = createDependencies();
    deps.recipeRepository.findRecipeById.mockResolvedValueOnce(recipeDocument());
    const found = await deps.service.getRecipe(RECIPE_ID.toString());
    expect(found.id).toBe(RECIPE_ID.toString());

    deps.recipeRepository.findRecipeById.mockResolvedValueOnce(null);
    await expect(deps.service.getRecipe(RECIPE_ID.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'RECIPE_NOT_FOUND'
    });
  });

  it('maps activation outcomes and passes the target recipe id to the activation repository', async () => {
    const deps = createDependencies();
    deps.recipeActivationRepository.activateRecipeVersion.mockResolvedValueOnce({
      status: 'recipe_not_found'
    });
    await expect(deps.service.activateRecipe(RECIPE_ID.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'RECIPE_NOT_FOUND'
    });

    deps.recipeActivationRepository.activateRecipeVersion.mockResolvedValueOnce({
      status: 'product_not_found'
    });
    await expect(deps.service.activateRecipe(RECIPE_ID.toString())).rejects.toMatchObject({
      statusCode: 404,
      code: 'PRODUCT_NOT_FOUND'
    });

    deps.recipeActivationRepository.activateRecipeVersion.mockResolvedValueOnce({
      status: 'activated',
      recipe: recipeDocument({ isActive: true }),
      alreadyActive: false
    });
    const activated = await deps.service.activateRecipe(RECIPE_ID.toString());
    expect(activated.isActive).toBe(true);
    expect(deps.recipeActivationRepository.activateRecipeVersion).toHaveBeenLastCalledWith(
      RECIPE_ID
    );
  });

  it('forwards an owning transaction session through create and activation repositories', async () => {
    const session = { id: 'bootstrap-session' } as unknown as ClientSession;
    const deps = createDependencies();
    deps.recipeReferenceRepository.isAuthorizedAdmin.mockResolvedValue(true);
    deps.recipeReferenceRepository.findProductById.mockResolvedValue(productRecord());
    deps.recipeReferenceRepository.findIngredientsByIds.mockResolvedValue(ingredientReferences());
    deps.recipeRepository.findLatestRecipeVersion.mockResolvedValue(null);
    deps.recipeRepository.createRecipe.mockResolvedValue(recipeDocument());
    deps.recipeActivationRepository.activateRecipeVersion.mockResolvedValue({
      status: 'activated',
      recipe: recipeDocument({ isActive: true }),
      alreadyActive: false
    });

    await deps.service.createRecipeVersion(
      PRODUCT_ID.toString(),
      validInput,
      ADMIN_ID.toString(),
      { session }
    );
    expect(deps.recipeReferenceRepository.isAuthorizedAdmin).toHaveBeenCalledWith(
      ADMIN_ID,
      session
    );
    expect(deps.recipeReferenceRepository.findProductById).toHaveBeenCalledWith(
      PRODUCT_ID,
      session
    );
    expect(deps.recipeReferenceRepository.findIngredientsByIds).toHaveBeenCalledWith(
      [INGREDIENT_ID],
      session
    );
    expect(deps.recipeRepository.findLatestRecipeVersion).toHaveBeenCalledWith(
      PRODUCT_ID,
      session
    );
    expect(deps.recipeRepository.createRecipe).toHaveBeenCalledWith(
      expect.objectContaining({ productId: PRODUCT_ID, version: 1, isActive: false }),
      session
    );

    const activated = await deps.service.activateRecipe(RECIPE_ID.toString(), { session });
    expect(activated.isActive).toBe(true);
    expect(deps.recipeActivationRepository.activateRecipeVersion).toHaveBeenCalledWith(
      RECIPE_ID,
      session
    );
  });

  it('resolves active and historical inactive recipe versions for cart compatibility', async () => {
    const deps = createDependencies();
    deps.recipeRepository.findRecipeVersion.mockResolvedValueOnce(
      recipeDocument({ _id: OTHER_RECIPE_ID, version: 1, isActive: false })
    );
    const historical = await deps.service.resolveRecipeVersion(
      OTHER_RECIPE_ID.toString(),
      '1'
    );
    expect(deps.recipeRepository.findRecipeVersion).toHaveBeenCalledWith(OTHER_RECIPE_ID, 1);
    expect(historical).toMatchObject({
      id: OTHER_RECIPE_ID.toString(),
      productId: PRODUCT_ID.toString(),
      version: 1,
      isActive: false
    });

    deps.recipeRepository.findRecipeVersion.mockResolvedValueOnce(null);
    await expect(
      deps.service.resolveRecipeVersion(OTHER_RECIPE_ID.toString(), 9)
    ).rejects.toMatchObject({ statusCode: 404, code: 'RECIPE_VERSION_NOT_FOUND' });
  });

  it('rejects invalid identifiers at the service boundary', async () => {
    const deps = createDependencies();
    await expect(deps.service.getRecipe('bad')).rejects.toThrow();
    await expect(deps.service.activateRecipe('bad')).rejects.toThrow();
    await expect(deps.service.resolveRecipeVersion('bad', 1)).rejects.toThrow();
    await expect(
      deps.service.createRecipeVersion(PRODUCT_ID.toString(), validInput, 'bad')
    ).rejects.toThrow();
    expect(deps.recipeReferenceRepository.isAuthorizedAdmin).not.toHaveBeenCalled();

    // Distinct product ids are validated before any repository access.
    await expect(
      deps.service.listProductRecipes(OTHER_PRODUCT_ID.toString(), { limit: '101' })
    ).rejects.toThrow();
    expect(deps.recipeReferenceRepository.findProductById).not.toHaveBeenCalled();
  });
});
