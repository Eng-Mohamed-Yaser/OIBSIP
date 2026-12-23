import { Types, type ClientSession } from 'mongoose';
import { isDuplicateKeyError } from '../../../shared/database/mongo-errors.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { CartModel, type CartDocument } from '../models/cart.model.js';
import type { CartItem } from '../types/cart.types.js';
import { CART_CURRENCY, CART_MAX_MUTATION_ATTEMPTS } from '../types/cart.types.js';

export type CartItemMutation = (current: CartDocument | null) => CartItem[];

function toItemsPayload(items: CartItem[]): Array<Record<string, unknown>> {
  return items.map((item) => ({
    _id: item._id,
    productId: item.productId,
    productType: item.productType,
    recipeId: item.recipeId,
    recipeVersion: item.recipeVersion,
    quantity: item.quantity,
    ...(item.customization === undefined ? {} : { customization: item.customization }),
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    addedAt: item.addedAt,
    updatedAt: item.updatedAt
  }));
}

export async function findCartByUserId(
  userId: Types.ObjectId,
  session?: ClientSession
): Promise<CartDocument | null> {
  const query = CartModel.findOne({ userId });
  if (session) query.session(session);
  return query.exec();
}

// Applies a mutation atomically at the cart-document level. Every successful mutation increments
// the persisted version; a caller-supplied expectedVersion mismatch returns 409 instead of
// overwriting concurrent changes. Without expectedVersion, transient version races are retried
// within a bounded attempt count using the freshly loaded cart.
export async function mutateCart(
  userId: Types.ObjectId,
  expectedVersion: number | undefined,
  mutate: CartItemMutation
): Promise<CartDocument> {
  for (let attempt = 0; attempt < CART_MAX_MUTATION_ATTEMPTS; attempt += 1) {
    const current = await findCartByUserId(userId);
    if (current === null) {
      if (expectedVersion !== undefined && expectedVersion !== 0) {
        throw new AppError(409, 'Cart version conflict', 'CART_VERSION_CONFLICT');
      }
      const items = mutate(null);
      try {
        return await CartModel.create({
          userId,
          items: toItemsPayload(items),
          currency: CART_CURRENCY,
          version: 1
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          if (expectedVersion !== undefined) {
            throw new AppError(409, 'Cart version conflict', 'CART_VERSION_CONFLICT');
          }
          continue;
        }
        throw error;
      }
    }

    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      throw new AppError(409, 'Cart version conflict', 'CART_VERSION_CONFLICT');
    }

    const items = mutate(current);
    const updated = await CartModel.findOneAndUpdate(
      { _id: current._id, version: current.version },
      { $set: { items: toItemsPayload(items) }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true }
    ).exec();
    if (updated) return updated;
    if (expectedVersion !== undefined) {
      throw new AppError(409, 'Cart version conflict', 'CART_VERSION_CONFLICT');
    }
    // A concurrent mutation changed the version between read and write; retry from fresh state.
  }
  throw new AppError(409, 'Cart version conflict; retry the operation', 'CART_VERSION_CONFLICT');
}
