import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from 'pino';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import type { EmailTransport, OutboundEmail } from '../email/resend.client.js';
import { UserModel } from '../identity/models/user.model.js';
import type { OrderDocument } from '../order/models/order.model.js';
import { OutboxEventModel } from '../outbox/models/outbox-event.model.js';
import { OutboxWorker } from '../outbox/worker/outbox.worker.js';
import { NotificationDeliveryService } from './services/notification-delivery.service.js';

const now = new Date('2026-12-23T12:00:00.000Z');

function silentLogger(): Logger {
  return {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    fatal: () => undefined
  } as unknown as Logger;
}

function fakeOrder(orderId: Types.ObjectId, userId: Types.ObjectId): OrderDocument {
  return {
    _id: orderId,
    userId,
    orderNumber: 'ORD-100',
    pricing: { total: 12500, currency: 'EGP' }
  } as unknown as OrderDocument;
}

async function createUser(overrides: Record<string, unknown> = {}): Promise<Types.ObjectId> {
  const user = await UserModel.create({
    firstName: 'Sara',
    lastName: 'Ali',
    email: `sara-${new Types.ObjectId().toString()}@example.com`,
    passwordHash: 'hash',
    role: 'customer',
    status: 'active',
    emailVerified: true,
    preferredLanguage: 'en',
    preferredTheme: 'light',
    ...overrides
  });
  return user._id;
}

async function insertEvent(
  payload: Record<string, unknown>,
  createdAt: Date,
  aggregateId: Types.ObjectId,
  eventType = 'payment.captured'
): Promise<Types.ObjectId> {
  const eventId = new Types.ObjectId();
  await OutboxEventModel.collection.insertOne({
    _id: eventId,
    eventType,
    aggregateType: 'order',
    aggregateId,
    payload,
    status: 'pending',
    attempts: 0,
    maxAttempts: 5,
    createdAt,
    updatedAt: createdAt
  });
  return eventId;
}

async function storedDelivery(
  eventId: Types.ObjectId
): Promise<{ status: string; delivery: Record<string, unknown> }> {
  const stored = await OutboxEventModel.findById(eventId).lean().exec();
  const payload = stored?.payload as Record<string, unknown> | undefined;
  const delivery = payload?.delivery as Record<string, unknown> | undefined;
  if (!stored || !delivery) throw new Error(`Missing outbox delivery metadata for ${eventId}`);
  return { status: String(stored.status), delivery };
}

describe('notification delivery integration (real MongoDB replica set)', () => {
  beforeAll(async () => {
    await connectDatabase();
    await UserModel.init();
    await OutboxEventModel.init();
  });

  beforeEach(async () => {
    await Promise.all([UserModel.deleteMany({}), OutboxEventModel.deleteMany({})]);
  });

  afterAll(async () => {
    await disconnectDatabase();
    await cleanupMongoTestDatabase();
  });

  it('uses persisted account eligibility for order owners and suppresses ineligible accounts safely', async () => {
    for (const testCase of [
      { status: 'active', verified: true, expectedPhase: 'accepted', reason: undefined },
      { status: 'pending', verified: true, expectedPhase: 'suppressed', reason: 'ORDER_OWNER_INACTIVE' },
      { status: 'active', verified: false, expectedPhase: 'suppressed', reason: 'ORDER_OWNER_EMAIL_UNVERIFIED' }
    ] as const) {
      const userId = await createUser({
        status: testCase.status,
        emailVerified: testCase.verified
      });
      const orderId = new Types.ObjectId();
      const order = fakeOrder(orderId, userId);
      const eventId = await insertEvent(
        { orderId: orderId.toString() },
        now,
        orderId
      );
      const sent: OutboundEmail[] = [];
      const transport: EmailTransport = {
        send: async (email) => {
          sent.push(email);
          return { providerMessageId: 'msg_owner' };
        }
      };
      const service = new NotificationDeliveryService({
        transport,
        from: 'no-reply@example.com',
        now: () => now,
        findOrderById: async (id) => (id.equals(orderId) ? order : null)
      });
      const worker = new OutboxWorker({
        leaseDurationMs: 30_000,
        now: () => now,
        enableLeaseHeartbeat: false,
        logger: silentLogger(),
        handler: service
      });

      await worker.processEventById(eventId);

      expect(sent).toHaveLength(testCase.expectedPhase === 'accepted' ? 1 : 0);
      const stored = await storedDelivery(eventId);
      expect(stored.status).toBe('processed');
      expect(stored.delivery.phase).toBe(testCase.expectedPhase);
      if (testCase.reason) {
        expect(stored.delivery.suppressionReason).toBe(testCase.reason);
      }
      await UserModel.deleteMany({});
      await OutboxEventModel.deleteMany({});
    }
  });

  it('sends exactly once across separate workers processing duplicate events concurrently', async () => {
    const userId = await createUser();
    const orderId = new Types.ObjectId();
    const order = fakeOrder(orderId, userId);
    const earlierId = await insertEvent(
      { orderId: orderId.toString() },
      new Date(now.getTime() - 1_000),
      orderId
    );
    const laterId = await insertEvent(
      { orderId: orderId.toString() },
      now,
      orderId
    );
    const sent: OutboundEmail[] = [];
    const transport: EmailTransport = {
      send: async (email) => {
        sent.push(email);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { providerMessageId: `msg_${sent.length}` };
      }
    };
    const makeWorker = () =>
      new OutboxWorker({
        leaseDurationMs: 30_000,
        now: () => now,
        enableLeaseHeartbeat: false,
        logger: silentLogger(),
        handler: new NotificationDeliveryService({
          transport,
          from: 'no-reply@example.com',
          now: () => now,
          findOrderById: async (id) => (id.equals(orderId) ? order : null)
        })
      });
    const workerA = makeWorker();
    const workerB = makeWorker();

    // Process the later row first on one worker and concurrently on the other worker.
    await Promise.all([
      workerB.processEventById(laterId),
      workerA.processEventById(earlierId)
    ]);

    expect(sent).toHaveLength(1);
    const earlier = await storedDelivery(earlierId);
    const later = await storedDelivery(laterId);
    expect(earlier.delivery.phase).toBe('accepted');
    expect(later.delivery.phase).toBe('suppressed');
    expect(['DUPLICATE_EARLIER_PENDING', 'DUPLICATE_IN_PROGRESS', 'DUPLICATE_PRIOR_ACCEPTED']).toContain(later.delivery.suppressionReason);
    expect(later.delivery.providerMessageId).toBeUndefined();
    expect(later.delivery.duplicateConflict).toMatchObject({
      eventId: earlierId.toString()
    });
  });

  it('still suppresses the later duplicate when processed first in reversed order', async () => {
    const userId = await createUser();
    const orderId = new Types.ObjectId();
    const order = fakeOrder(orderId, userId);
    const earlierId = await insertEvent(
      { orderId: orderId.toString() },
      new Date(now.getTime() - 1_000),
      orderId
    );
    const laterId = await insertEvent(
      { orderId: orderId.toString() },
      now,
      orderId
    );
    const sent: OutboundEmail[] = [];
    const transport: EmailTransport = {
      send: async (email) => {
        sent.push(email);
        return { providerMessageId: 'msg_once' };
      }
    };
    const worker = new OutboxWorker({
      leaseDurationMs: 30_000,
      now: () => now,
      enableLeaseHeartbeat: false,
      logger: silentLogger(),
      handler: new NotificationDeliveryService({
        transport,
        from: 'no-reply@example.com',
        now: () => now,
        findOrderById: async (id) => (id.equals(orderId) ? order : null)
      })
    });

    await worker.processEventById(laterId);
    expect(sent).toHaveLength(0);
    const suppressed = await storedDelivery(laterId);
    expect(suppressed.delivery.phase).toBe('suppressed');
    expect(suppressed.delivery.suppressionReason).toBe('DUPLICATE_EARLIER_PENDING');

    await worker.processEventById(earlierId);
    expect(sent).toHaveLength(1);
    const accepted = await storedDelivery(earlierId);
    expect(accepted.delivery.phase).toBe('accepted');
  });
});
