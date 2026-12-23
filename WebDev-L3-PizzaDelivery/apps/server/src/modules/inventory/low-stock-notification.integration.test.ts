import mongoose, { Types, type ClientSession } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { resetBusinessCollections } from '../../test/business-fixtures.js';
import { OutboxEventModel } from '../outbox/models/outbox-event.model.js';
import { IngredientModel } from './models/ingredient.model.js';
import { createInventoryReservationService } from './services/inventory-reservation.service.js';
import { createInventoryService } from './services/inventory.service.js';

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result: T | undefined;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    if (result === undefined) throw new Error('Transaction produced no result');
    return result;
  } finally {
    await session.endSession();
  }
}

async function seedIngredient(
  options: {
    stockQuantity?: number;
    reservedQuantity?: number;
    lowStockThreshold?: number;
  } = {}
): Promise<Types.ObjectId> {
  const created = await IngredientModel.create({
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    category: 'cheese',
    unit: 'gram',
    lowStockThreshold: options.lowStockThreshold ?? 100,
    pricing: { unitQuantity: 100, unit: 'gram', price: 500 },
    isAvailable: true,
    stockQuantity: options.stockQuantity ?? 1000,
    reservedQuantity: options.reservedQuantity ?? 0
  });
  return created._id;
}

async function lowStockEvents(ingredientId: Types.ObjectId) {
  return OutboxEventModel.find({
    eventType: 'inventory.low_stock',
    aggregateId: ingredientId
  })
    .sort({ createdAt: 1, _id: 1 })
    .lean()
    .exec();
}

function adjustmentInput(
  quantity: number,
  idempotencyKey: string,
  type: 'manual_adjustment' | 'stock_in' | 'correction' = 'manual_adjustment'
) {
  return {
    type,
    quantity,
    reason: 'Integration low-stock test',
    idempotencyKey
  };
}

describe('low-stock notification producers integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await Promise.all([IngredientModel.init(), OutboxEventModel.init()]);
  });

  beforeEach(async () => {
    await resetBusinessCollections();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('emits only on Normal -> Low stock adjustments, not on replay or staying low', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 300, lowStockThreshold: 100 });
    const performedBy = new Types.ObjectId();
    const service = createInventoryService();

    const first = await service.adjustStock(
      ingredientId.toString(),
      adjustmentInput(-250, 'low-stock-adjust-1'),
      performedBy.toString()
    );
    expect(first.ingredient.availableQuantity).toBe(50);
    const events = await lowStockEvents(ingredientId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregateType: 'inventory',
      aggregateId: ingredientId,
      status: 'pending',
      attempts: 0,
      payload: { ingredientId: ingredientId.toString() }
    });

    // Replaying the same idempotency key must not emit another alert.
    const replay = await service.adjustStock(
      ingredientId.toString(),
      adjustmentInput(-250, 'low-stock-adjust-1'),
      performedBy.toString()
    );
    expect(replay.replayed).toBe(true);
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);

    // Further decrease while already Low must not emit another alert.
    await service.adjustStock(
      ingredientId.toString(),
      adjustmentInput(-10, 'low-stock-adjust-2'),
      performedBy.toString()
    );
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);

    // Recovery to Normal emits nothing; a later Normal -> Low crossing is a new episode.
    await service.adjustStock(
      ingredientId.toString(),
      adjustmentInput(200, 'low-stock-adjust-3'),
      performedBy.toString()
    );
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);
    await service.adjustStock(
      ingredientId.toString(),
      adjustmentInput(-200, 'low-stock-adjust-4'),
      performedBy.toString()
    );
    expect(await lowStockEvents(ingredientId)).toHaveLength(2);
  });

  it('emits exactly one alert when concurrent stock adjustments both cross toward Low', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 300, lowStockThreshold: 100 });
    const performedBy = new Types.ObjectId();
    const service = createInventoryService();

    // Serialized stock: 300 -> 200 (Normal, no event) -> 100 (Low, one event).
    const [first, second] = await Promise.all([
      service.adjustStock(
        ingredientId.toString(),
        adjustmentInput(-100, 'concurrent-low-stock-1'),
        performedBy.toString()
      ),
      service.adjustStock(
        ingredientId.toString(),
        adjustmentInput(-100, 'concurrent-low-stock-2'),
        performedBy.toString()
      )
    ]);
    expect(first.ingredient.availableQuantity).toBeGreaterThanOrEqual(0);
    expect(second.ingredient.availableQuantity).toBeGreaterThanOrEqual(0);

    const ingredient = await IngredientModel.findById(ingredientId).lean().exec();
    expect(ingredient?.stockQuantity).toBe(100);
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);
  });

  it('emits on a reservation crossing Normal -> Low but not on release or commit', async () => {
    const reservationService = createInventoryReservationService();
    const userId = new Types.ObjectId();
    const performedBy = new Types.ObjectId();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const releasedIngredientId = await seedIngredient({
      stockQuantity: 1000,
      lowStockThreshold: 50
    });
    const reservedForRelease = await inTransaction((session) =>
      reservationService.reserve(
        {
          orderId: new Types.ObjectId(),
          userId,
          ingredients: [
            { ingredientId: releasedIngredientId, quantity: 980, unit: 'gram' }
          ],
          expiresAt
        },
        session
      )
    );
    expect(await lowStockEvents(releasedIngredientId)).toHaveLength(1);

    // Releasing increases availableQuantity (1000 - 0) after (20 + 980): no new alert.
    await inTransaction((session) =>
      reservationService.release(
        reservedForRelease._id,
        'released',
        performedBy,
        'Integration release test',
        session
      )
    );
    expect(await lowStockEvents(releasedIngredientId)).toHaveLength(1);

    const committedIngredientId = await seedIngredient({
      stockQuantity: 1000,
      lowStockThreshold: 50
    });
    const reservedForCommit = await inTransaction((session) =>
      reservationService.reserve(
        {
          orderId: new Types.ObjectId(),
          userId,
          ingredients: [
            { ingredientId: committedIngredientId, quantity: 980, unit: 'gram' }
          ],
          expiresAt
        },
        session
      )
    );
    expect(await lowStockEvents(committedIngredientId)).toHaveLength(1);

    // Commit keeps availableQuantity unchanged (20): no new alert.
    await inTransaction((session) =>
      reservationService.commit(reservedForCommit._id, performedBy, session)
    );
    const commitEvents = await lowStockEvents(committedIngredientId);
    expect(commitEvents).toHaveLength(1);
    const committed = await IngredientModel.findById(committedIngredientId).lean().exec();
    expect(committed?.stockQuantity).toBe(20);
    expect(committed?.reservedQuantity).toBe(0);
  });

  it('handles threshold-crossing updates, zero-stock creation, and deactivation without false alerts', async () => {
    const service = createInventoryService();

    // Creation always starts at zero stock but must not emit a low-stock alert.
    const created = await service.createIngredient({
      name: { en: 'Cheddar', ar: 'شيدر' },
      category: 'cheese',
      unit: 'gram',
      lowStockThreshold: 50,
      pricing: { unitQuantity: 100, unit: 'gram', price: 500 }
    });
    expect(await lowStockEvents(new Types.ObjectId(created.id))).toHaveLength(0);

    const ingredientId = await seedIngredient({
      stockQuantity: 800,
      reservedQuantity: 100,
      lowStockThreshold: 50
    });
    // available = 700: raising threshold to 900 crosses Normal -> Low.
    await service.updateIngredient(ingredientId.toString(), { lowStockThreshold: 900 });
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);

    // Raising threshold again while already Low and recovering by lowering it emit nothing.
    await service.updateIngredient(ingredientId.toString(), { lowStockThreshold: 950 });
    await service.updateIngredient(ingredientId.toString(), { lowStockThreshold: 100 });
    expect(await lowStockEvents(ingredientId)).toHaveLength(1);

    // A later threshold update crossing Normal -> Low creates a new episode.
    await service.updateIngredient(ingredientId.toString(), { lowStockThreshold: 900 });
    expect(await lowStockEvents(ingredientId)).toHaveLength(2);

    // Deactivation never emits a low-stock alert.
    const deactivatedId = await seedIngredient({ stockQuantity: 800, reservedQuantity: 100 });
    await service.deactivateIngredient(deactivatedId.toString());
    expect(await lowStockEvents(deactivatedId)).toHaveLength(0);
  });
});
