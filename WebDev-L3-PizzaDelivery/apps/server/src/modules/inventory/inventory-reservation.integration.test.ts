import mongoose, { Types, type ClientSession } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { resetBusinessCollections } from '../../test/business-fixtures.js';
import { IngredientModel } from './models/ingredient.model.js';
import { InventoryReservationModel } from './models/inventory-reservation.model.js';
import { InventoryTransactionModel } from './models/inventory-transaction.model.js';
import { createInventoryReservationService } from './services/inventory-reservation.service.js';
import type { IngredientUnit } from './types/inventory.types.js';

async function settledError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('Expected promise to reject');
    },
    (error: unknown) => error
  );
}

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

async function seedIngredient(options: {
  stockQuantity?: number;
  reservedQuantity?: number;
  unit?: IngredientUnit;
} = {}) {
  const unit = options.unit ?? 'gram';
  const ingredient = await IngredientModel.create({
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    category: 'cheese',
    unit,
    lowStockThreshold: 50,
    pricing: { unitQuantity: 100, unit, price: 500 },
    isAvailable: true,
    stockQuantity: options.stockQuantity ?? 1000,
    reservedQuantity: options.reservedQuantity ?? 0
  });
  return ingredient._id;
}

function reservationInput(options: {
  orderId?: Types.ObjectId;
  userId?: Types.ObjectId;
  ingredientId: Types.ObjectId;
  quantity: number;
  unit?: IngredientUnit;
  expiresAt?: Date;
}) {
  return {
    orderId: options.orderId ?? new Types.ObjectId(),
    userId: options.userId ?? new Types.ObjectId(),
    ingredients: [
      {
        ingredientId: options.ingredientId,
        quantity: options.quantity,
        unit: options.unit ?? 'gram'
      }
    ],
    expiresAt: options.expiresAt ?? new Date(Date.now() + 15 * 60 * 1000)
  };
}

describe('inventory reservation integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await Promise.all([
      IngredientModel.init(),
      InventoryReservationModel.init(),
      InventoryTransactionModel.init()
    ]);
  });

  beforeEach(async () => {
    await resetBusinessCollections();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('prevents overselling under concurrent atomic reservations', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 100 });
    const service = createInventoryReservationService();
    const attempts = await Promise.allSettled(
      [1, 2, 3].map(() =>
        inTransaction((session) =>
          service.reserve(
            reservationInput({
              ingredientId,
              quantity: 60
            }),
            session
          )
        )
      )
    );
    const fulfilled = attempts.filter((result) => result.status === 'fulfilled');
    const rejected = attempts.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    for (const failure of rejected) {
      expect(failure.reason).toMatchObject({ statusCode: 409, code: 'INSUFFICIENT_INVENTORY' });
    }

    const ingredient = await IngredientModel.findById(ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(100);
    expect(ingredient?.reservedQuantity).toBe(60);
    const reservations = await InventoryReservationModel.find({}).exec();
    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({ status: 'active', ingredients: [{ quantity: 60 }] });
    expect(await InventoryTransactionModel.countDocuments()).toBe(0);

    // Remaining availability is exactly stock - reserved: 41 fails, 40 succeeds.
    const boundaryFailure = await settledError(
      inTransaction((session) =>
        service.reserve(reservationInput({ ingredientId, quantity: 41 }), session)
      )
    );
    expect(boundaryFailure).toMatchObject({ code: 'INSUFFICIENT_INVENTORY' });
    await inTransaction((session) =>
      service.reserve(reservationInput({ ingredientId, quantity: 40 }), session)
    );
    const exhausted = await IngredientModel.findById(ingredientId).exec();
    expect(exhausted?.stockQuantity).toBe(100);
    expect(exhausted?.reservedQuantity).toBe(100);
    expect(await InventoryReservationModel.countDocuments()).toBe(2);
  });

  it('rejects duplicate reservations for one order and rolls back failed reservation writes', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 1000 });
    const service = createInventoryReservationService();
    const orderId = new Types.ObjectId();
    const userId = new Types.ObjectId();

    await inTransaction((session) =>
      service.reserve(
        reservationInput({
          orderId,
          userId,
          ingredientId,
          quantity: 200
        }),
        session
      )
    );
    expect((await IngredientModel.findById(ingredientId).exec())?.reservedQuantity).toBe(200);
    expect(await InventoryReservationModel.countDocuments()).toBe(1);

    // A second reservation for the same orderId fails on the unique index and rolls back the
    // reservedQuantity increment performed inside the same transaction.
    const duplicateOrder = await settledError(
      inTransaction((session) =>
        service.reserve(
          reservationInput({
            orderId,
            userId,
            ingredientId,
            quantity: 100
          }),
          session
        )
      )
    );
    expect(duplicateOrder).toBeInstanceOf(Error);
    const afterDuplicate = await IngredientModel.findById(ingredientId).exec();
    expect(afterDuplicate?.reservedQuantity).toBe(200);
    expect(await InventoryReservationModel.countDocuments()).toBe(1);

    // A unit mismatch also rolls back the reserved increment.
    const unitMismatch = await settledError(
      inTransaction((session) =>
        service.reserve(
          reservationInput({
            ingredientId,
            quantity: 100,
            unit: 'piece'
          }),
          session
        )
      )
    );
    expect(unitMismatch).toMatchObject({ code: 'RESERVATION_UNIT_MISMATCH' });
    const afterMismatch = await IngredientModel.findById(ingredientId).exec();
    expect(afterMismatch?.reservedQuantity).toBe(200);
    expect(await InventoryReservationModel.countDocuments()).toBe(1);

    // Missing ingredient and empty ingredient arrays fail without retaining reserved balances.
    const unavailable = await settledError(
      inTransaction((session) =>
        service.reserve(
          reservationInput({
            ingredientId: new Types.ObjectId(),
            quantity: 100
          }),
          session
        )
      )
    );
    expect(unavailable).toMatchObject({ code: 'INGREDIENT_NOT_FOUND' });
    const emptyInput = await settledError(
      inTransaction((session) =>
        service.reserve(
          {
            orderId: new Types.ObjectId(),
            userId: new Types.ObjectId(),
            ingredients: [],
            expiresAt: new Date(Date.now() + 60_000)
          },
          session
        )
      )
    );
    expect(emptyInput).toMatchObject({ code: 'RESERVATION_EMPTY' });
    expect((await IngredientModel.findById(ingredientId).exec())?.reservedQuantity).toBe(200);
  });

  it('commits reservations idempotently, deducts stock once, and keeps the ledger append-only', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 1000 });
    const service = createInventoryReservationService();
    const userId = new Types.ObjectId();
    const reserved = await inTransaction((session) =>
      service.reserve(
        reservationInput({ ingredientId, userId, quantity: 200 }),
        session
      )
    );
    const reservationId = reserved._id;
    const orderId = reserved.orderId;
    expect((await IngredientModel.findById(ingredientId).exec())?.reservedQuantity).toBe(200);

    const first = await inTransaction((session) =>
      service.commit(reservationId, userId, session)
    );
    expect(first.replayed).toBe(false);
    expect(first.reservation.status).toBe('committed');
    expect(first.reservation.committedAt).toBeInstanceOf(Date);

    const ingredient = await IngredientModel.findById(ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(800);
    expect(ingredient?.reservedQuantity).toBe(0);
    const ledger = await InventoryTransactionModel.find({ orderId }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      ingredientId,
      type: 'order_deduction',
      quantity: 200,
      unit: 'gram',
      stockBefore: 1000,
      stockAfter: 800,
      reservationId,
      idempotencyKey: `order-deduction:${orderId.toString()}:${ingredientId.toString()}`
    });

    const replay = await inTransaction((session) =>
      service.commit(reservationId, userId, session)
    );
    expect(replay.replayed).toBe(true);
    expect((await IngredientModel.findById(ingredientId).exec())?.stockQuantity).toBe(800);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);

    // Append-only enforcement: model update/delete/save/bulkWrite mutations are rejected.
    const entry = ledger[0]!;
    await expect(
      InventoryTransactionModel.updateOne({ _id: entry._id }, { $set: { quantity: 999 } }).exec()
    ).rejects.toThrow(/append-only/);
    await expect(InventoryTransactionModel.deleteOne({ _id: entry._id }).exec()).rejects.toThrow(
      /append-only/
    );
    const loaded = await InventoryTransactionModel.findById(entry._id).exec();
    if (!loaded) throw new Error('Ledger entry missing');
    loaded.quantity = 999;
    await expect(loaded.save()).rejects.toThrow(/append-only/);
    await expect(
      InventoryTransactionModel.bulkWrite([
        { updateOne: { filter: { _id: entry._id }, update: { $set: { quantity: 1 } } } }
      ])
    ).rejects.toThrow(/append-only/);
    const unchanged = await InventoryTransactionModel.findById(entry._id).exec();
    expect(unchanged?.quantity).toBe(200);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
  });

  it('commits a reservation at most once when commit calls race', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 1000 });
    const service = createInventoryReservationService();
    const userId = new Types.ObjectId();
    const reserved = await inTransaction((session) =>
      service.reserve(reservationInput({ ingredientId, userId, quantity: 200 }), session)
    );
    const results = await Promise.all([
      inTransaction((session) => service.commit(reserved._id, userId, session)),
      inTransaction((session) => service.commit(reserved._id, userId, session))
    ]);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results.filter((result) => result.replayed)).toHaveLength(1);
    const ingredient = await IngredientModel.findById(ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(800);
    expect(ingredient?.reservedQuantity).toBe(0);
    const ledger = await InventoryTransactionModel.find({ reservationId: reserved._id }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.type).toBe('order_deduction');
  });

  it('releases a reservation at most once, preserves physical stock, and rejects commit after release', async () => {
    const ingredientId = await seedIngredient({ stockQuantity: 1000 });
    const service = createInventoryReservationService();
    const userId = new Types.ObjectId();
    const reserved = await inTransaction((session) =>
      service.reserve(reservationInput({ ingredientId, userId, quantity: 300 }), session)
    );
    expect((await IngredientModel.findById(ingredientId).exec())?.reservedQuantity).toBe(300);

    const results = await Promise.all([
      inTransaction((session) =>
        service.release(reserved._id, 'released', userId, 'Payment failed', session)
      ),
      inTransaction((session) =>
        service.release(reserved._id, 'released', userId, 'Payment failed', session)
      )
    ]);
    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results.filter((result) => result.replayed)).toHaveLength(1);
    for (const result of results) {
      expect(result.reservation.status).toBe('released');
    }

    const ingredient = await IngredientModel.findById(ingredientId).exec();
    expect(ingredient?.stockQuantity).toBe(1000);
    expect(ingredient?.reservedQuantity).toBe(0);
    const ledger = await InventoryTransactionModel.find({ reservationId: reserved._id }).exec();
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      type: 'reservation_release',
      quantity: 300,
      stockBefore: 1000,
      stockAfter: 1000,
      idempotencyKey: `reservation-release:${reserved._id.toString()}:${ingredientId.toString()}`
    });

    const commitAfterRelease = await settledError(
      inTransaction((session) => service.commit(reserved._id, userId, session))
    );
    expect(commitAfterRelease).toMatchObject({ code: 'RESERVATION_NOT_ACTIVE' });
    expect((await IngredientModel.findById(ingredientId).exec())?.stockQuantity).toBe(1000);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);

    // Release is replayable and never produces a second ledger entry.
    const replay = await inTransaction((session) =>
      service.release(reserved._id, 'released', userId, 'Payment failed', session)
    );
    expect(replay.replayed).toBe(true);
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);
  });

  it('rejects release after commit and keeps balances consistent when commit and release race', async () => {
    const committedIngredient = await seedIngredient({ stockQuantity: 1000 });
    const service = createInventoryReservationService();
    const userId = new Types.ObjectId();
    const reserved = await inTransaction((session) =>
      service.reserve(
        reservationInput({ ingredientId: committedIngredient, userId, quantity: 200 }),
        session
      )
    );
    await inTransaction((session) => service.commit(reserved._id, userId, session));
    const releaseCommitted = await settledError(
      inTransaction((session) =>
        service.release(reserved._id, 'released', userId, 'Late failure', session)
      )
    );
    expect(releaseCommitted).toMatchObject({ code: 'RESERVATION_COMMITTED' });
    expect(await InventoryTransactionModel.countDocuments()).toBe(1);

    await resetBusinessCollections();
    const racingIngredient = await seedIngredient({ stockQuantity: 1000 });
    const racingUserId = new Types.ObjectId();
    const racingReservation = await inTransaction((session) =>
      service.reserve(
        reservationInput({ ingredientId: racingIngredient, userId: racingUserId, quantity: 200 }),
        session
      )
    );
    const outcomes = await Promise.allSettled([
      inTransaction((session) => service.commit(racingReservation._id, racingUserId, session)),
      inTransaction((session) =>
        service.release(racingReservation._id, 'expired', racingUserId, 'Expired', session)
      )
    ]);
    const fulfilled = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    const rejected = outcomes.filter(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected'
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const reservation = await InventoryReservationModel.findById(racingReservation._id).exec();
    const ingredient = await IngredientModel.findById(racingIngredient).exec();
    const ledger = await InventoryTransactionModel.find({
      reservationId: racingReservation._id
    }).exec();
    expect(ledger).toHaveLength(1);
    expect(ingredient?.reservedQuantity).toBe(0);
    if (reservation?.status === 'committed') {
      expect(rejected[0]?.reason).toMatchObject({ code: 'RESERVATION_COMMITTED' });
      expect(ingredient?.stockQuantity).toBe(800);
      expect(ledger[0]?.type).toBe('order_deduction');
    } else {
      expect(reservation?.status).toBe('expired');
      expect(rejected[0]?.reason).toMatchObject({ code: 'RESERVATION_NOT_ACTIVE' });
      expect(ingredient?.stockQuantity).toBe(1000);
      expect(ledger[0]?.type).toBe('reservation_release');
    }
  });
});
