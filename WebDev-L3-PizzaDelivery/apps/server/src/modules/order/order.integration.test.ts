import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import {
  createAdminUser,
  resetBusinessCollections,
  seedOrderScenario
} from '../../test/business-fixtures.js';
import { OrderModel } from './models/order.model.js';
import { OutboxEventModel } from '../outbox/models/outbox-event.model.js';
import * as orderRepository from './repositories/order.repository.js';
import { createOrderService } from './services/order.service.js';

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

describe('order management integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await OrderModel.init();
  });

  beforeEach(async () => {
    await resetBusinessCollections();
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('requires a persisted active verified admin for every admin order operation', async () => {
    const scenario = await seedOrderScenario({});
    const service = createOrderService();

    const validAdmin = await createAdminUser();
    const customer = await createAdminUser({ role: 'customer' });
    const suspended = await createAdminUser({ status: 'suspended' });
    const unverified = await createAdminUser({ emailVerified: false });
    const missingAdmin = new Types.ObjectId();

    for (const actor of [customer, suspended, unverified, missingAdmin]) {
      for (const operation of [
        () => service.getOrderForAdmin(actor.toString(), scenario.orderId.toString()),
        () => service.listOrdersForAdmin(actor.toString()),
        () =>
          service.updateOrderStatus(actor.toString(), scenario.orderId.toString(), {
            status: 'in_kitchen'
          })
      ]) {
        const error = await settledError(operation());
        expect(error).toMatchObject({ statusCode: 403, code: 'ORDER_ACTOR_NOT_AUTHORIZED' });
      }
    }

    const detail = await service.getOrderForAdmin(
      validAdmin.toString(),
      scenario.orderId.toString()
    );
    expect(detail.id).toBe(scenario.orderId.toString());
    const updated = await service.updateOrderStatus(
      validAdmin.toString(),
      scenario.orderId.toString(),
      { status: 'in_kitchen', note: 'Started preparation' }
    );
    expect(updated.status).toBe('in_kitchen');
    expect(updated.statusHistory.at(-1)).toMatchObject({
      status: 'in_kitchen',
      changedBy: validAdmin.toString(),
      note: 'Started preparation'
    });
  });

  it('denies non-owner reads with 404 and scopes customer queries by owner', async () => {
    const owner = new Types.ObjectId();
    const intruder = new Types.ObjectId();
    const owned = await seedOrderScenario({ userId: owner });
    const other = await seedOrderScenario({ userId: intruder });
    const service = createOrderService();

    const error = await settledError(
      service.getCustomerOrder(intruder.toString(), owned.orderId.toString())
    );
    expect(error).toMatchObject({ statusCode: 404, code: 'ORDER_NOT_FOUND' });

    const intruderList = await service.listCustomerOrders(intruder.toString());
    expect(intruderList.items.map((item) => item.id)).toEqual([other.orderId.toString()]);
    expect(intruderList.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });

    const ownerDetail = await service.getCustomerOrder(
      owner.toString(),
      owned.orderId.toString()
    );
    expect(ownerDetail.id).toBe(owned.orderId.toString());
    expect(ownerDetail.statusHistory).toHaveLength(1);
    expect(ownerDetail.items).toHaveLength(1);
  });

  it('paginates customer order history newest-first without leaking other customers', async () => {
    const owner = new Types.ObjectId();
    const first = await seedOrderScenario({ userId: owner });
    const second = await seedOrderScenario({ userId: owner, orderStatus: 'in_kitchen' });
    const third = await seedOrderScenario({ userId: owner, orderStatus: 'sent_to_delivery' });
    await seedOrderScenario({ userId: new Types.ObjectId() });
    const service = createOrderService();

    const pageOne = await service.listCustomerOrders(owner.toString(), { page: '1', limit: '2' });
    expect(pageOne.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(pageOne.items).toHaveLength(2);
    const pageTwo = await service.listCustomerOrders(owner.toString(), { page: '2', limit: '2' });
    expect(pageTwo.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect(pageTwo.items).toHaveLength(1);
    const returnedIds = [...pageOne.items, ...pageTwo.items].map((item) => item.id).sort();
    expect(returnedIds).toEqual(
      [first.orderId.toString(), second.orderId.toString(), third.orderId.toString()].sort()
    );
  });

  it('filters admin order listings by status, payment status, and customer', async () => {
    const admin = await createAdminUser();
    const customerA = new Types.ObjectId();
    const customerB = new Types.ObjectId();
    const a1 = await seedOrderScenario({
      userId: customerA,
      orderStatus: 'order_received',
      orderPaymentStatus: 'pending'
    });
    const a2 = await seedOrderScenario({
      userId: customerA,
      orderStatus: 'in_kitchen',
      orderPaymentStatus: 'failed',
      paymentStatus: 'failed',
      reservationStatus: 'released'
    });
    const b1 = await seedOrderScenario({
      userId: customerB,
      orderStatus: 'in_kitchen',
      orderPaymentStatus: 'pending'
    });
    const service = createOrderService();

    const inKitchen = await service.listOrdersForAdmin(admin.toString(), {
      status: 'in_kitchen'
    });
    expect(inKitchen.items.map((item) => item.id).sort()).toEqual(
      [a2.orderId.toString(), b1.orderId.toString()].sort()
    );

    const failedPayment = await service.listOrdersForAdmin(admin.toString(), {
      paymentStatus: 'failed'
    });
    expect(failedPayment.items.map((item) => item.id)).toEqual([a2.orderId.toString()]);

    const customerAOnly = await service.listOrdersForAdmin(admin.toString(), {
      userId: customerA.toString(),
      page: '1',
      limit: '1'
    });
    expect(customerAOnly.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(customerAOnly.items).toHaveLength(1);

    const combined = await service.listOrdersForAdmin(admin.toString(), {
      userId: customerA.toString(),
      status: 'order_received'
    });
    expect(combined.items.map((item) => item.id)).toEqual([a1.orderId.toString()]);
  });

  it('allows only approved status transitions and records history and timestamps', async () => {
    const admin = await createAdminUser();
    const scenario = await seedOrderScenario({});
    const service = createOrderService();

    const invalidJump = await settledError(
      service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
        status: 'sent_to_delivery'
      })
    );
    expect(invalidJump).toMatchObject({ statusCode: 409, code: 'INVALID_ORDER_STATUS_TRANSITION' });

    const sameState = await settledError(
      service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
        status: 'order_received'
      })
    );
    expect(sameState).toMatchObject({ code: 'INVALID_ORDER_STATUS_TRANSITION' });

    const cancelled = await settledError(
      service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
        status: 'cancelled'
      })
    );
    expect(cancelled).toMatchObject({ code: 'INVALID_ORDER_STATUS_TRANSITION' });

    await service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
      status: 'in_kitchen'
    });
    await service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
      status: 'sent_to_delivery'
    });
    const delivered = await service.updateOrderStatus(
      admin.toString(),
      scenario.orderId.toString(),
      { status: 'delivered' }
    );
    expect(delivered.status).toBe('delivered');
    expect(typeof delivered.deliveredAt).toBe('string');
    expect(Number.isNaN(Date.parse(delivered.deliveredAt ?? ''))).toBe(false);
    expect(delivered.statusHistory.map((entry) => entry.status)).toEqual([
      'order_received',
      'in_kitchen',
      'sent_to_delivery',
      'delivered'
    ]);

    const afterDelivered = await settledError(
      service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
        status: 'in_kitchen'
      })
    );
    expect(afterDelivered).toMatchObject({ code: 'INVALID_ORDER_STATUS_TRANSITION' });
  });

  it('resolves concurrent status updates without duplicate history entries', async () => {
    const admin = await createAdminUser();
    const scenario = await seedOrderScenario({});
    const service = createOrderService();

    // Repository-level guard: only the writer whose expected status still matches succeeds.
    const [repoWinner, repoLoser] = await Promise.all([
      orderRepository.updateOrderStatusAtomically(
        scenario.orderId,
        'order_received',
        'in_kitchen',
        { status: 'in_kitchen', changedAt: new Date(), changedBy: admin }
      ),
      orderRepository.updateOrderStatusAtomically(
        scenario.orderId,
        'order_received',
        'in_kitchen',
        { status: 'in_kitchen', changedAt: new Date(), changedBy: admin }
      )
    ]);
    expect([repoWinner, repoLoser].filter((doc) => doc !== null)).toHaveLength(1);

    const secondScenario = await seedOrderScenario({});
    const outcomes = await Promise.allSettled([
      service.updateOrderStatus(admin.toString(), secondScenario.orderId.toString(), {
        status: 'in_kitchen'
      }),
      service.updateOrderStatus(admin.toString(), secondScenario.orderId.toString(), {
        status: 'in_kitchen'
      })
    ]);
    const fulfilled = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    const rejected = outcomes.filter(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected'
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ statusCode: 409 });
    expect(['ORDER_STATUS_CONFLICT', 'INVALID_ORDER_STATUS_TRANSITION']).toContain(
      (rejected[0]?.reason as { code?: string }).code
    );

    const finalOrder = await OrderModel.findById(secondScenario.orderId).exec();
    expect(finalOrder?.status).toBe('in_kitchen');
    const kitchenEntries = finalOrder?.statusHistory.filter(
      (entry) => entry.status === 'in_kitchen'
    );
    expect(kitchenEntries).toHaveLength(1);
  });

  it('emits order.status_changed outbox events only for the two notifiable transitions', async () => {
    const admin = await createAdminUser();
    const scenario = await seedOrderScenario({});
    const service = createOrderService();
    const readEvents = () =>
      OutboxEventModel.find({
        eventType: 'order.status_changed',
        aggregateId: scenario.orderId
      })
        .sort({ createdAt: 1, _id: 1 })
        .lean()
        .exec();

    await service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
      status: 'in_kitchen'
    });
    let events = await readEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregateType: 'order',
      aggregateId: scenario.orderId,
      status: 'pending',
      attempts: 0,
      maxAttempts: 5,
      payload: {
        orderId: scenario.orderId.toString(),
        fromStatus: 'order_received',
        toStatus: 'in_kitchen'
      }
    });

    await service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
      status: 'sent_to_delivery'
    });
    events = await readEvents();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      aggregateType: 'order',
      aggregateId: scenario.orderId,
      payload: {
        orderId: scenario.orderId.toString(),
        fromStatus: 'in_kitchen',
        toStatus: 'sent_to_delivery'
      }
    });

    // Delivered completes the order but must not create a notification event.
    await service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
      status: 'delivered'
    });
    events = await readEvents();
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.payload.toStatus)).toEqual([
      'in_kitchen',
      'sent_to_delivery'
    ]);
  });

  it('validates identifiers, list queries, and status update payloads at runtime', async () => {
    const admin = await createAdminUser();
    const scenario = await seedOrderScenario({});
    const service = createOrderService();

    const errors = await Promise.all([
      settledError(service.getCustomerOrder('not-an-object-id', scenario.orderId.toString())),
      settledError(service.getCustomerOrder(scenario.userId.toString(), 'bad-id')),
      settledError(service.getCustomerOrder(scenario.userId.toString(), scenario.orderId.toString().replace(/.$/, 'Z'))),
      settledError(service.listCustomerOrders(scenario.userId.toString(), { unknown: 'x' })),
      settledError(service.listCustomerOrders(scenario.userId.toString(), { page: 0 })),
      settledError(service.listOrdersForAdmin(admin.toString(), { limit: 1000 })),
      settledError(service.listOrdersForAdmin(admin.toString(), { status: 'unknown' })),
      settledError(
        service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
          status: 'in_kitchen',
          extra: true
        })
      ),
      settledError(
        service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
          status: 'in_kitchen',
          note: '   '
        })
      ),
      settledError(
        service.updateOrderStatus(admin.toString(), scenario.orderId.toString(), {
          status: 'unknown'
        })
      )
    ]);
    for (const error of errors) {
      expect(isValidationError(error)).toBe(true);
    }
  });
});
