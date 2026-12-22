import mongoose, { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { RecipeModel, type RecipeDocument } from '../models/recipe.model.js';
import * as recipeReferenceRepository from './recipe-reference.repository.js';

export type RecipeActivationOutcome =
  | { status: 'recipe_not_found' }
  | { status: 'product_not_found' }
  | { status: 'activated'; recipe: RecipeDocument; alreadyActive: boolean };

class ProductDisappearedDuringActivationError extends Error {}

async function runActivation(
  recipeId: Types.ObjectId,
  session: ClientSession
): Promise<RecipeActivationOutcome> {
  const recipe = await RecipeModel.findById(recipeId).session(session).exec();
  if (!recipe) return { status: 'recipe_not_found' };

  const product = await recipeReferenceRepository.findProductById(recipe.productId, session);
  if (!product) return { status: 'product_not_found' };

  const productPointerMatches =
    product.activeRecipeId !== undefined && product.activeRecipeId.equals(recipe._id);
  const wasAlreadyActive = recipe.isActive && productPointerMatches;
  if (wasAlreadyActive) {
    return { status: 'activated', recipe, alreadyActive: true };
  }

  // Deactivate any previously active version for this product first so the unique partial
  // active index permits activating the target version inside the same transaction.
  await RecipeModel.updateMany(
    { productId: recipe.productId, isActive: true, _id: { $ne: recipe._id } },
    { $set: { isActive: false } },
    { session }
  ).exec();

  if (!recipe.isActive) {
    recipe.isActive = true;
    // save() runs full document validation and the model's immutability guard.
    await recipe.save({ session });
  }

  const productUpdated = await recipeReferenceRepository.updateProductActiveRecipe(
    product._id,
    recipe._id,
    session
  );
  if (!productUpdated) {
    // Abort the transaction so no recipe activation state is committed.
    throw new ProductDisappearedDuringActivationError();
  }

  return { status: 'activated', recipe, alreadyActive: false };
}

function mapActivationError(error: unknown): never {
  if (error instanceof ProductDisappearedDuringActivationError) {
    throw error;
  }
  if (isDuplicateKeyError(error)) {
    throw new AppError(
      409,
      'Recipe activation conflicted with another active recipe',
      'RECIPE_ACTIVATION_CONFLICT'
    );
  }
  throw error;
}

// Activation and the corresponding products.activeRecipeId update must occur in one MongoDB
// transaction (docs/database/database-schema.md section 7). When a caller already owns a
// transaction (Catalog product bootstrap), that session is reused directly so transactions are
// never nested. Otherwise a transaction is opened here. Concurrent activations for the same
// product serialize through MongoDB write conflicts; withTransaction retries transient conflicts
// so the final committed state has exactly one active version and a matching product pointer.
export async function activateRecipeVersion(
  recipeId: Types.ObjectId,
  existingSession?: ClientSession
): Promise<RecipeActivationOutcome> {
  if (existingSession) {
    try {
      return await runActivation(recipeId, existingSession);
    } catch (error) {
      if (error instanceof ProductDisappearedDuringActivationError) {
        return { status: 'product_not_found' };
      }
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          409,
          'Recipe activation conflicted with another active recipe',
          'RECIPE_ACTIVATION_CONFLICT'
        );
      }
      throw error;
    }
  }

  const session = await mongoose.startSession();
  let outcome: RecipeActivationOutcome | undefined;

  try {
    await session.withTransaction(async () => {
      outcome = await runActivation(recipeId, session);
    });
  } catch (error) {
    if (error instanceof ProductDisappearedDuringActivationError) {
      return { status: 'product_not_found' };
    }
    mapActivationError(error);
  } finally {
    await session.endSession();
  }

  if (!outcome) throw new Error('Recipe activation transaction produced no outcome');
  return outcome;
}
