import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import type { IngredientDocument } from '../../inventory/models/ingredient.model.js';
import type { OrderDocument } from '../../order/models/order.model.js';
import type { OutboxEventProcessingContext } from '../../outbox/types/outbox.types.js';
import { OutboxClaimLostError, OutboxHandlerError } from '../../outbox/errors/outbox-processing.error.js';
import { EmailTransportError, type EmailTransport, type OutboundEmail } from '../../email/resend.client.js';
import { NotificationDeliveryService } from './notification-delivery.service.js';

const now = new Date('2026-12-23T12:00:00.000Z');

function eventContext(
  eventType: string,
  payload: Record<string, unknown>,
  overrides: Partial<OutboxEventProcessingContext['event']> = {}
): OutboxEventProcessingContext {
  return {
    event: {
      _id: new Types.ObjectId(),
      eventType,
      aggregateType: eventType.startsWith('inventory') ? 'inventory' : 'order',
      aggregateId: new Types.ObjectId(),
      payload,
      status: 'processing',
      attempts: 1,
      maxAttempts: 5,
      createdAt: now,
      updatedAt: now,
      ...overrides
    },
    claim: { eventId: new Types.ObjectId(), attempt: 1 }
  };
}

function order(overrides: Record<string, unknown> = {}): OrderDocument {
  return {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    orderNumber: 'ORD-100',
    pricing: { total: 12500, currency: 'EGP' },
    ...overrides
  } as unknown as OrderDocument;
}

function ingredient(overrides: Record<string, unknown> = {}): IngredientDocument {
  return {
    _id: new Types.ObjectId(),
    name: { en: 'Mozzarella', ar: 'موزاريلا' },
    unit: 'gram',
    isAvailable: true,
    stockQuantity: 150,
    reservedQuantity: 20,
    lowStockThreshold: 200,
    ...overrides
  } as unknown as IngredientDocument;
}

function recipient(overrides: Record<string, unknown> = {}) {
  return {
    userId: new Types.ObjectId(),
    email: 'sara@example.com',
    firstName: 'Sara',
    preferredLanguage: 'en',
    ...overrides
  };
}

function setup(overrides: {
  send?: (email: OutboundEmail) => Promise<{ providerMessageId?: string }>;
  updateMetadata?: (claim: unknown, delivery: unknown) => Promise<unknown>;
  conflict?: () => Promise<unknown>;
  order?: OrderDocument | null;
  owner?: ReturnType<typeof recipient> | null;
  ownerResolution?:
    | { eligible: true; recipient: ReturnType<typeof recipient> }
    | {
        eligible: false;
        reason: 'ORDER_OWNER_NOT_FOUND' | 'ORDER_OWNER_INACTIVE' | 'ORDER_OWNER_EMAIL_UNVERIFIED';
        userId: Types.ObjectId;
      }
    | null;
  ingredient?: IngredientDocument | null;
  admins?: Array<ReturnType<typeof recipient>>;
} = {}) {
  const sent: OutboundEmail[] = [];
  const saved: unknown[] = [];
  const updateOutboxDeliveryMetadata = vi.fn(
    overrides.updateMetadata ??
      (async (_claim: unknown, delivery: unknown) => {
        saved.push(delivery);
        return { ok: true };
      })
  );
  const transport: EmailTransport = {
    send:
      overrides.send ??
      (async (email) => {
        sent.push(email);
        return { providerMessageId: 'msg_1' };
      })
  };
  const ownerResolution = overrides.ownerResolution;
  const service = new NotificationDeliveryService({
    transport,
    from: 'no-reply@example.com',
    now: () => now,
    findOrderById: async () => ('order' in overrides ? overrides.order ?? null : order()),
    ...(ownerResolution
      ? {
          resolveOrderOwnerRecipient: async () =>
            ownerResolution === null
              ? { eligible: false as const, reason: 'ORDER_OWNER_NOT_FOUND' as const, userId: new Types.ObjectId() }
              : ownerResolution
        }
      : {
          findOrderOwnerRecipient: async () =>
            'owner' in overrides ? overrides.owner ?? null : recipient()
        }),
    findIngredientById: async () =>
      'ingredient' in overrides ? overrides.ingredient ?? null : ingredient(),
    findActiveVerifiedAdminRecipients: async () => overrides.admins ?? [recipient()],
    findConflictingDeliveryEvent: vi.fn(overrides.conflict ?? (async () => null)),
    updateOutboxDeliveryMetadata
  } as unknown as ConstructorParameters<typeof NotificationDeliveryService>[0]);
  return { service, sent, saved, updateOutboxDeliveryMetadata };
}

describe('NotificationDeliveryService', () => {
  it('sends order confirmation to the persisted owner with template metadata and message id', async () => {
    const currentOrder = order();
    const { service, sent, saved } = setup({ order: currentOrder });
    const context = eventContext('payment.captured', { orderId: currentOrder._id.toString() });

    const result = await service.handle(context);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'sara@example.com', idempotencyKey: expect.stringMatching(/^notif:v1:/) });
    expect(result.delivery).toMatchObject({
      templateId: 'order_confirmation',
      templateVersion: 1,
      recipientKind: 'order_owner',
      provider: 'resend',
      providerMessageId: 'msg_1',
      phase: 'accepted',
      idempotencyKey: expect.stringMatching(/^notif:v1:/)
    });
    expect(Array.isArray(saved)).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('sara@example.com');
  });

  it('uses the recipient preferred language and falls back to English', async () => {
    const ownerAr = recipient({ preferredLanguage: 'ar' });
    const first = setup({ owner: ownerAr });
    const context = eventContext('payment.captured', { orderId: order()._id.toString() });
    await first.service.handle(context);
    expect(first.sent[0]?.subject).toContain('تأكيد الطلب');

    const ownerFr = recipient({ preferredLanguage: 'fr' });
    const second = setup({ owner: ownerFr });
    await second.service.handle(eventContext('payment.captured', { orderId: order()._id.toString() }));
    expect(second.sent[0]?.subject).toContain('Order confirmation');
  });

  it('suppresses order events with safe non-PII reasons and a persisted idempotency key', async () => {
    const orderId = new Types.ObjectId().toString();
    const cases: Array<{ name: string; overrides: Parameters<typeof setup>[0]; reason: string }> = [
      { name: 'invalid payload', overrides: {}, reason: 'INVALID_EVENT_PAYLOAD' },
      { name: 'order missing', overrides: { order: null }, reason: 'ORDER_NOT_FOUND' },
      { name: 'owner missing', overrides: { owner: null }, reason: 'ORDER_OWNER_NOT_FOUND' },
      { name: 'email missing', overrides: { owner: recipient({ email: '  ' }) }, reason: 'ORDER_OWNER_EMAIL_MISSING' }
    ];
    for (const testCase of cases) {
      const { service, sent, saved } = setup(testCase.overrides);
      const payload = testCase.name === 'invalid payload' ? {} : { orderId };
      const result = await service.handle(eventContext('payment.captured', payload));
      expect(sent).toHaveLength(0);
      expect(result.delivery.suppressionReason).toBe(testCase.reason);
      expect(result.delivery.phase).toBe('suppressed');
      expect(result.delivery.idempotencyKey).toMatch(/^notif:v1:/);
      const delivery = saved[saved.length - 1] as Record<string, unknown>;
      expect(delivery.idempotencyKey).toMatch(/^notif:v1:/);
      expect(JSON.stringify(result.delivery)).not.toContain('@');
    }
  });

  it('suppresses inactive and unverified order owners with distinct safe reasons', async () => {
    const ownerId = new Types.ObjectId();
    const orderId = new Types.ObjectId().toString();
    for (const [reason, ownerResolution] of [
      [
        'ORDER_OWNER_INACTIVE',
        { eligible: false as const, reason: 'ORDER_OWNER_INACTIVE' as const, userId: ownerId }
      ],
      [
        'ORDER_OWNER_EMAIL_UNVERIFIED',
        { eligible: false as const, reason: 'ORDER_OWNER_EMAIL_UNVERIFIED' as const, userId: ownerId }
      ]
    ] as const) {
      for (const eventType of ['payment.captured', 'order.status_changed'] as const) {
        const { service, sent, saved } = setup({ ownerResolution });
        const payload =
          eventType === 'payment.captured'
            ? { orderId }
            : { orderId, fromStatus: 'order_received', toStatus: 'in_kitchen' };
        const result = await service.handle(eventContext(eventType, payload));
        expect(sent).toHaveLength(0);
        expect(result.delivery.phase).toBe('suppressed');
        expect(result.delivery.suppressionReason).toBe(reason);
        expect(result.delivery.idempotencyKey).toMatch(/^notif:v1:/);
        expect(JSON.stringify(saved)).not.toContain('@');
      }
    }
  });

  it('classifies duplicate conflicts explicitly without recording provider acceptance', async () => {
    const orderId = new Types.ObjectId().toString();
    const priorEventId = new Types.ObjectId();
    const cases = [
      {
        classification: 'DUPLICATE_PRIOR_ACCEPTED',
        prior: {
          _id: priorEventId,
          status: 'processed',
          payload: { delivery: { phase: 'accepted', providerMessageId: 'msg_prior' } }
        },
        historicalProviderMessageId: 'msg_prior'
      },
      {
        classification: 'DUPLICATE_PRIOR_PERMANENT_FAILURE',
        prior: {
          _id: priorEventId,
          status: 'failed',
          lastError: 'PERMANENT_ERROR: EMAIL_PROVIDER_REJECTED',
          payload: { delivery: { phase: 'failed' } }
        }
      },
      {
        classification: 'DUPLICATE_PRIOR_AMBIGUOUS',
        prior: {
          _id: priorEventId,
          status: 'failed',
          lastError: 'AMBIGUOUS_OUTCOME: EMAIL_TIMEOUT',
          payload: { delivery: { phase: 'ambiguous', ambiguous: true } }
        }
      },
      {
        classification: 'DUPLICATE_IN_PROGRESS',
        prior: {
          _id: priorEventId,
          status: 'processing',
          payload: { delivery: { phase: 'delivering' } }
        }
      },
      {
        classification: 'DUPLICATE_EARLIER_PENDING',
        prior: { _id: priorEventId, status: 'pending', payload: {} }
      }
    ] as const;

    for (const testCase of cases) {
      const { service, sent, saved } = setup({
        conflict: async () => testCase.prior
      });
      const result = await service.handle(eventContext('payment.captured', { orderId }));
      expect(sent).toHaveLength(0);
      expect(result.delivery.phase).toBe('suppressed');
      expect(result.delivery.suppressionReason).toBe(testCase.classification);
      expect(result.delivery.duplicateConflict).toMatchObject({
        classification: testCase.classification,
        eventId: priorEventId.toString(),
        priorStatus: testCase.prior.status,
        ...('historicalProviderMessageId' in testCase
          ? { historicalProviderMessageId: testCase.historicalProviderMessageId }
          : {})
      });
      expect(result.delivery.providerMessageId).toBeUndefined();
      expect(result.delivery.recipientDeliveries ?? []).toEqual([]);
      const persisted = saved[saved.length - 1] as Record<string, unknown>;
      expect(persisted.phase).toBe('suppressed');
      expect(persisted.providerMessageId).toBeUndefined();
      expect(JSON.stringify(persisted)).not.toContain('@');
    }
  });

  it('suppresses unsupported order statuses and payment.failed without emailing', async () => {
    const unsupported = setup();
    const result = await unsupported.service.handle(
      eventContext('order.status_changed', {
        orderId: new Types.ObjectId().toString(),
        fromStatus: 'sent_to_delivery',
        toStatus: 'delivered'
      })
    );
    expect(unsupported.sent).toHaveLength(0);
    expect(result.delivery.suppressionReason).toBe('UNSUPPORTED_ORDER_STATUS_NOTIFICATION');

    const failed = setup();
    const failedResult = await failed.service.handle(eventContext('payment.failed', {}));
    expect(failed.sent).toHaveLength(0);
    expect(failedResult.delivery.suppressionReason).toBe('PAYMENT_FAILED_NO_NOTIFICATION');
    expect(failedResult.delivery.idempotencyKey).toMatch(/^notif:v1:/);
  });

  it('sends status templates only for the two notifiable transitions', async () => {
    const inKitchen = setup();
    await inKitchen.service.handle(
      eventContext('order.status_changed', {
        orderId: new Types.ObjectId().toString(),
        fromStatus: 'order_received',
        toStatus: 'in_kitchen'
      })
    );
    expect(inKitchen.sent[0]?.subject).toBe('Order Preparation Started');

    const outForDelivery = setup();
    await outForDelivery.service.handle(
      eventContext('order.status_changed', {
        orderId: new Types.ObjectId().toString(),
        fromStatus: 'in_kitchen',
        toStatus: 'sent_to_delivery'
      })
    );
    expect(outForDelivery.sent[0]?.subject).toBe('Order Out for Delivery');
  });

  it('sends low-stock alerts to every eligible admin and suppresses missing/deactivated/no-longer-low cases', async () => {
    const adminA = recipient({ email: 'a@example.com', firstName: 'A' });
    const adminB = recipient({ email: 'b@example.com', firstName: 'B', preferredLanguage: 'ar' });
    const ok = setup({ admins: [adminA, adminB] });
    const ingredientId = new Types.ObjectId();
    const okContext = eventContext('inventory.low_stock', { ingredientId: ingredientId.toString() }, {
      aggregateId: ingredientId
    });
    const okResult = await ok.service.handle(okContext);
    expect(ok.sent).toHaveLength(2);
    expect(okResult.delivery.recipientDeliveries).toHaveLength(2);
    expect(okResult.delivery.recipientDeliveries?.every((entry) => entry.providerMessageId === 'msg_1')).toBe(true);

    const none = setup({ admins: [] });
    const noneResult = await none.service.handle(
      eventContext('inventory.low_stock', { ingredientId: ingredientId.toString() }, { aggregateId: ingredientId })
    );
    expect(none.sent).toHaveLength(0);
    expect(noneResult.delivery.suppressionReason).toBe('NO_ELIGIBLE_ADMIN_RECIPIENTS');

    const deactivated = setup({ ingredient: ingredient({ isAvailable: false }) });
    expect(
      (await deactivated.service.handle(
        eventContext('inventory.low_stock', { ingredientId: ingredientId.toString() }, { aggregateId: ingredientId })
      )).delivery.suppressionReason
    ).toBe('INGREDIENT_DEACTIVATED');

    const recovered = setup({ ingredient: ingredient({ stockQuantity: 500, reservedQuantity: 0 }) });
    expect(
      (await recovered.service.handle(
        eventContext('inventory.low_stock', { ingredientId: ingredientId.toString() }, { aggregateId: ingredientId })
      )).delivery.suppressionReason
    ).toBe('INGREDIENT_NO_LONGER_LOW');
  });

  it('skips recipients already accepted on a previous attempt and suppresses conflicting keys', async () => {
    const adminA = recipient({ userId: new Types.ObjectId() });
    const adminB = recipient({ userId: new Types.ObjectId() });
    const ingredientId = new Types.ObjectId();
    const priorDelivery = {
      templateId: 'low_stock_alert',
      templateVersion: 1,
      recipientKind: 'admin',
      recipientDeliveries: [{ recipientId: adminA.userId.toString(), idempotencyKey: 'k-a', providerMessageId: 'old' }]
    };
    const resumed = setup({ admins: [adminA, adminB] });
    const context = eventContext(
      'inventory.low_stock',
      { ingredientId: ingredientId.toString(), delivery: priorDelivery },
      { aggregateId: ingredientId }
    );
    await resumed.service.handle(context);
    expect(resumed.sent.map((email) => email.to)).toEqual(['sara@example.com']);
    expect(resumed.sent[0]?.idempotencyKey).not.toBe('k-a');
  });

  it('throws a classified OutboxHandlerError and persists phase metadata on transport failures', async () => {
    for (const [kind, code] of [
      ['permanent', 'EMAIL_PROVIDER_REJECTED'],
      ['transient', 'EMAIL_RATE_LIMITED'],
      ['ambiguous', 'EMAIL_TIMEOUT']
    ] as const) {
      const currentOrder = order();
      const { service, saved } = setup({
        order: currentOrder,
        send: async () => {
          throw new EmailTransportError('failed', { kind, code, retryAfterMs: 1000 });
        }
      });
      const context = eventContext('payment.captured', { orderId: currentOrder._id.toString() });
      const error = await service
        .handle(context)
        .then(() => {
          throw new Error('Expected failure');
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(OutboxHandlerError);
      const handlerError = error as OutboxHandlerError;
      expect(handlerError.kind).toBe(kind);
      expect(handlerError.code).toBe(code);
      expect(handlerError.retryAfterMs).toBe(1000);
      expect(handlerError.delivery?.phase).toBe(
        kind === 'ambiguous' ? 'ambiguous' : kind === 'permanent' ? 'failed' : 'preparing'
      );
      expect((saved[saved.length - 1] as Record<string, unknown>).phase).toBe(handlerError.delivery?.phase);
    }
  });

  it('keeps per-recipient conflict history but clears stale top-level suppression when another admin succeeds', async () => {
    const adminA = recipient({ email: 'a@example.com', firstName: 'A' });
    const adminB = recipient({ email: 'b@example.com', firstName: 'B' });
    const priorEventId = new Types.ObjectId();
    let conflictCalls = 0;
    const orderContextIngredientId = new Types.ObjectId();
    const { service, sent, saved } = setup({
      admins: [adminA, adminB],
      conflict: async () => {
        conflictCalls += 1;
        return conflictCalls === 1
          ? {
              _id: priorEventId,
              status: 'processing',
              payload: { delivery: { phase: 'delivering' } }
            }
          : null;
      }
    });

    const result = await service.handle(
      eventContext(
        'inventory.low_stock',
        { ingredientId: orderContextIngredientId.toString() },
        { aggregateId: orderContextIngredientId }
      )
    );

    expect(sent.map((email) => email.to)).toEqual(['b@example.com']);
    expect(result.delivery.phase).toBe('accepted');
    expect(result.delivery.suppressionReason).toBeUndefined();
    expect(result.delivery.duplicateConflict).toBeUndefined();
    expect(result.delivery.providerMessageId).toBe('msg_1');
    expect(result.delivery.recipientDeliveries).toEqual([
      expect.objectContaining({
        recipientId: adminB.userId.toString(),
        providerMessageId: 'msg_1'
      })
    ]);
    expect(result.delivery.recipientConflicts).toEqual([
      expect.objectContaining({
        recipientId: adminA.userId.toString(),
        classification: 'DUPLICATE_IN_PROGRESS',
        eventId: priorEventId.toString(),
        priorStatus: 'processing'
      })
    ]);
    const persisted = saved[saved.length - 1] as Record<string, unknown>;
    expect(persisted.phase).toBe('accepted');
    expect(persisted.suppressionReason).toBeUndefined();
    expect(persisted.duplicateConflict).toBeUndefined();
    expect(Array.isArray(persisted.recipientConflicts)).toBe(true);
  });

  it('clears stale top-level suppression metadata on a later transport failure while keeping conflict history and failure classification', async () => {
    for (const failure of [
      {
        kind: 'permanent' as const,
        code: 'EMAIL_PROVIDER_REJECTED',
        expectedPhase: 'failed' as const,
        expectedAmbiguous: undefined
      },
      {
        kind: 'ambiguous' as const,
        code: 'EMAIL_TIMEOUT',
        expectedPhase: 'ambiguous' as const,
        expectedAmbiguous: true as const
      }
    ]) {
      const adminA = recipient({ userId: new Types.ObjectId(), email: 'a@example.com' });
      const adminB = recipient({ userId: new Types.ObjectId(), email: 'b@example.com' });
      const priorEventId = new Types.ObjectId();
      const ingredientId = new Types.ObjectId();
      let conflictCalls = 0;
      const { service, sent, saved } = setup({
        admins: [adminA, adminB],
        conflict: async () => {
          conflictCalls += 1;
          return conflictCalls === 1
            ? {
                _id: priorEventId,
                status: 'processing',
                payload: { delivery: { phase: 'delivering' } }
              }
            : null;
        },
        send: async () => {
          throw new EmailTransportError('failed', {
            kind: failure.kind,
            code: failure.code
          });
        }
      });

      const error = await service
        .handle(
          eventContext(
            'inventory.low_stock',
            { ingredientId: ingredientId.toString() },
            { aggregateId: ingredientId }
          )
        )
        .then(() => {
          throw new Error('Expected failure');
        })
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(OutboxHandlerError);
      const handlerError = error as OutboxHandlerError;
      expect(handlerError.kind).toBe(failure.kind);
      expect(handlerError.code).toBe(failure.code);
      expect(sent).toHaveLength(0);
      expect(handlerError.delivery?.phase).toBe(failure.expectedPhase);
      expect(handlerError.delivery?.ambiguous).toBe(failure.expectedAmbiguous);
      expect(handlerError.delivery?.suppressionReason).toBeUndefined();
      expect(handlerError.delivery?.duplicateConflict).toBeUndefined();
      expect(handlerError.delivery?.recipientConflicts).toEqual([
        expect.objectContaining({
          recipientId: adminA.userId.toString(),
          classification: 'DUPLICATE_IN_PROGRESS',
          eventId: priorEventId.toString()
        })
      ]);
      expect(handlerError.delivery?.recipientDeliveries).toEqual([]);
      const persisted = saved[saved.length - 1] as Record<string, unknown>;
      expect(persisted.phase).toBe(failure.expectedPhase);
      expect(persisted.suppressionReason).toBeUndefined();
      expect(persisted.duplicateConflict).toBeUndefined();
      expect(persisted.ambiguous).toBe(failure.expectedAmbiguous);
      expect(Array.isArray(persisted.recipientConflicts)).toBe(true);
    }
  });

  it('keeps suppressed outcome and conflict history when every recipient conflicts', async () => {
    const adminA = recipient({ userId: new Types.ObjectId(), email: 'a@example.com' });
    const adminB = recipient({ userId: new Types.ObjectId(), email: 'b@example.com' });
    const priorEventId = new Types.ObjectId();
    const ingredientId = new Types.ObjectId();
    const { service, sent, saved } = setup({
      admins: [adminA, adminB],
      conflict: async () => ({
        _id: priorEventId,
        status: 'failed',
        lastError: 'PERMANENT_ERROR: EMAIL_PROVIDER_REJECTED',
        payload: { delivery: { phase: 'failed' } }
      })
    });

    const result = await service.handle(
      eventContext(
        'inventory.low_stock',
        { ingredientId: ingredientId.toString() },
        { aggregateId: ingredientId }
      )
    );

    expect(sent).toHaveLength(0);
    expect(result.delivery.phase).toBe('suppressed');
    expect(result.delivery.suppressionReason).toBe('DUPLICATE_PRIOR_PERMANENT_FAILURE');
    expect(result.delivery.duplicateConflict).toMatchObject({
      classification: 'DUPLICATE_PRIOR_PERMANENT_FAILURE',
      eventId: priorEventId.toString()
    });
    expect(result.delivery.recipientDeliveries).toEqual([]);
    expect(result.delivery.recipientConflicts).toHaveLength(2);
    expect(
      result.delivery.recipientConflicts?.every(
        (conflict) => conflict.classification === 'DUPLICATE_PRIOR_PERMANENT_FAILURE'
      )
    ).toBe(true);
    const persisted = saved[saved.length - 1] as Record<string, unknown>;
    expect(persisted.phase).toBe('suppressed');
    expect(persisted.suppressionReason).toBe('DUPLICATE_PRIOR_PERMANENT_FAILURE');
  });

  it('throws OutboxClaimLostError when metadata cannot be persisted under the current fence', async () => {
    const currentOrder = order();
    const { service } = setup({
      order: currentOrder,
      updateMetadata: async () => null
    });
    await expect(
      service.handle(eventContext('payment.captured', { orderId: currentOrder._id.toString() }))
    ).rejects.toBeInstanceOf(OutboxClaimLostError);
  });

  it('rejects unknown event types as permanent handler failures', async () => {
    const { service } = setup();
    const error = await service
      .handle(eventContext('unknown.event', {}))
      .then(() => null)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OutboxHandlerError);
    expect((error as OutboxHandlerError).kind).toBe('permanent');
    expect((error as OutboxHandlerError).code).toBe('UNSUPPORTED_EVENT_TYPE');
  });
});
