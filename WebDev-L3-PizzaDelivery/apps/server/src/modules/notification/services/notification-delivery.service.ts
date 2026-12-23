import { Types } from 'mongoose';
import { EmailTransportError, type EmailTransport } from '../../email/resend.client.js';
import type { IngredientDocument } from '../../inventory/models/ingredient.model.js';
import * as ingredientRepository from '../../inventory/repositories/ingredient.repository.js';
import { computeAvailableQuantity } from '../../inventory/services/stock-rules.js';
import type { OrderDocument } from '../../order/models/order.model.js';
import * as orderRepository from '../../order/repositories/order.repository.js';
import * as outboxRepository from '../../outbox/repositories/outbox.repository.js';
import type {
  OutboxClaimToken,
  OutboxDeliveryMetadata,
  OutboxDuplicateConflictClassification,
  OutboxDuplicateConflictMetadata,
  OutboxDuplicateRecipientConflict,
  OutboxEventProcessingContext
} from '../../outbox/types/outbox.types.js';
import { OutboxClaimLostError, OutboxHandlerError } from '../../outbox/errors/outbox-processing.error.js';
import * as recipientRepository from '../repositories/notification-recipients.repository.js';
import type { NotificationRecipient } from '../repositories/notification-recipients.repository.js';
import {
  NOTIFICATION_TEMPLATES,
  normalizeNotificationLanguage,
  renderNotificationTemplate,
  type NotificationTemplateData,
  type NotificationTemplateId
} from '../templates/notification-templates.js';
import { buildNotificationIdempotencyKey } from './notification-idempotency.js';

export interface NotificationDeliveryDependencies {
  transport: EmailTransport;
  from: string;
  now?: (() => Date) | undefined;
  resolveOrderOwnerRecipient?: typeof recipientRepository.resolveOrderOwnerRecipient;
  findOrderOwnerRecipient?: typeof recipientRepository.findOrderOwnerRecipient;
  findActiveVerifiedAdminRecipients?: typeof recipientRepository.findActiveVerifiedAdminRecipients;
  findOrderById?: (orderId: Types.ObjectId) => Promise<OrderDocument | null>;
  findIngredientById?: (
    ingredientId: Types.ObjectId
  ) => Promise<IngredientDocument | null>;
  findConflictingDeliveryEvent?: typeof outboxRepository.findConflictingDeliveryEvent;
  updateOutboxDeliveryMetadata?: typeof outboxRepository.updateOutboxDeliveryMetadata;
}

export interface NotificationHandleResult {
  delivery: OutboxDeliveryMetadata;
}

function extractRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function extractDelivery(payload: Record<string, unknown>): OutboxDeliveryMetadata {
  return extractRecord(payload.delivery)
    ? ({ ...(payload.delivery as OutboxDeliveryMetadata) } as OutboxDeliveryMetadata)
    : {};
}

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${(amount / 100).toFixed(2)}`;
}

function classifyConflict(event: {
  status?: unknown;
  lastError?: unknown;
  payload?: unknown;
}): OutboxDuplicateConflictClassification {
  const status = event.status;
  if (status === 'processed') return 'DUPLICATE_PRIOR_ACCEPTED';
  if (status === 'failed') {
    const delivery = extractDelivery(extractRecord(event.payload) ?? {});
    const ambiguous =
      delivery.ambiguous === true ||
      delivery.phase === 'ambiguous' ||
      (typeof event.lastError === 'string' && event.lastError.startsWith('AMBIGUOUS_OUTCOME:'));
    return ambiguous ? 'DUPLICATE_PRIOR_AMBIGUOUS' : 'DUPLICATE_PRIOR_PERMANENT_FAILURE';
  }
  if (status === 'processing') return 'DUPLICATE_IN_PROGRESS';
  return 'DUPLICATE_EARLIER_PENDING';
}

function conflictMetadataFor(
  conflict: {
    _id: Types.ObjectId;
    status?: unknown;
    lastError?: unknown;
    payload?: unknown;
  }
): OutboxDuplicateConflictMetadata {
  const delivery = extractDelivery(extractRecord(conflict.payload) ?? {});
  const historicalProviderMessageId =
    typeof delivery.providerMessageId === 'string' && delivery.providerMessageId.length > 0
      ? delivery.providerMessageId
      : undefined;
  return {
    classification: classifyConflict(conflict),
    eventId: conflict._id.toString(),
    priorStatus:
      conflict.status === 'processed' ||
      conflict.status === 'failed' ||
      conflict.status === 'processing' ||
      conflict.status === 'pending'
        ? conflict.status
        : 'pending',
    ...(delivery.phase === undefined ? {} : { priorPhase: delivery.phase }),
    ...(historicalProviderMessageId === undefined ? {} : { historicalProviderMessageId })
  };
}

function publicConflictMetadata(
  conflict: OutboxDuplicateRecipientConflict
): OutboxDuplicateConflictMetadata {
  return {
    classification: conflict.classification,
    eventId: conflict.eventId,
    priorStatus: conflict.priorStatus,
    ...(conflict.priorPhase === undefined ? {} : { priorPhase: conflict.priorPhase }),
    ...(conflict.historicalProviderMessageId === undefined
      ? {}
      : { historicalProviderMessageId: conflict.historicalProviderMessageId })
  };
}

function eventIdentityFor(
  event: OutboxEventProcessingContext['event'],
  payload: Record<string, unknown>,
  orderId: string | null
): string {
  if (event.eventType === 'order.status_changed') {
    const fromStatus = extractString(payload, 'fromStatus') ?? 'unknown';
    const toStatus = extractString(payload, 'toStatus') ?? 'unknown';
    return `order.status_changed:${orderId ?? event.aggregateId.toString()}:${fromStatus}->${toStatus}`;
  }
  if (event.eventType === 'payment.captured') {
    return `payment.captured:${orderId ?? event.aggregateId.toString()}`;
  }
  if (event.eventType === 'inventory.low_stock') {
    // Each transition is one episode. The outbox row identity makes the key stable across
    // retries while allowing a future Normal -> Low episode to produce a new alert.
    return `inventory.low_stock:${event.aggregateId.toString()}:${event._id.toString()}`;
  }
  return `${event.eventType}:${event.aggregateId.toString()}`;
}

export class NotificationDeliveryService {
  private readonly now: () => Date;
  private readonly resolveOrderOwnerRecipient: typeof recipientRepository.resolveOrderOwnerRecipient;
  private readonly findActiveVerifiedAdminRecipients: typeof recipientRepository.findActiveVerifiedAdminRecipients;
  private readonly findOrderById: (orderId: Types.ObjectId) => Promise<OrderDocument | null>;
  private readonly findIngredientById: (
    ingredientId: Types.ObjectId
  ) => Promise<IngredientDocument | null>;
  private readonly findConflictingDeliveryEvent: typeof outboxRepository.findConflictingDeliveryEvent;
  private readonly updateOutboxDeliveryMetadata: typeof outboxRepository.updateOutboxDeliveryMetadata;

  constructor(private readonly dependencies: NotificationDeliveryDependencies) {
    this.now = dependencies.now ?? (() => new Date());
    if (dependencies.resolveOrderOwnerRecipient) {
      this.resolveOrderOwnerRecipient = dependencies.resolveOrderOwnerRecipient;
    } else if (dependencies.findOrderOwnerRecipient) {
      const legacyLookup = dependencies.findOrderOwnerRecipient;
      this.resolveOrderOwnerRecipient = async (userId) => {
        const recipient = await legacyLookup(userId);
        return recipient
          ? { eligible: true as const, recipient }
          : { eligible: false as const, reason: 'ORDER_OWNER_NOT_FOUND' as const, userId };
      };
    } else {
      this.resolveOrderOwnerRecipient = recipientRepository.resolveOrderOwnerRecipient;
    }
    this.findActiveVerifiedAdminRecipients =
      dependencies.findActiveVerifiedAdminRecipients ??
      recipientRepository.findActiveVerifiedAdminRecipients;
    this.findOrderById =
      dependencies.findOrderById ??
      ((orderId) => orderRepository.findOrderById(orderId));
    this.findIngredientById =
      dependencies.findIngredientById ??
      ((ingredientId) => ingredientRepository.findIngredientById(ingredientId));
    this.findConflictingDeliveryEvent =
      dependencies.findConflictingDeliveryEvent ?? outboxRepository.findConflictingDeliveryEvent;
    this.updateOutboxDeliveryMetadata =
      dependencies.updateOutboxDeliveryMetadata ?? outboxRepository.updateOutboxDeliveryMetadata;
  }

  private async persistMetadata(
    claim: OutboxClaimToken,
    delivery: OutboxDeliveryMetadata
  ): Promise<void> {
    const updated = await this.updateOutboxDeliveryMetadata(claim, delivery, this.now());
    if (!updated) throw new OutboxClaimLostError();
  }

  private async suppress(
    context: OutboxEventProcessingContext,
    delivery: OutboxDeliveryMetadata,
    reason: string
  ): Promise<NotificationHandleResult> {
    const suppressed: OutboxDeliveryMetadata = {
      ...delivery,
      phase: 'suppressed',
      suppressionReason: reason,
      lastAttemptAt: this.now().toISOString()
    };
    await this.persistMetadata(context.claim, suppressed);
    return { delivery: suppressed };
  }

  private suppressedDelivery(
    context: OutboxEventProcessingContext,
    base: {
      eventIdentity: string;
      templateId: string;
      templateVersion: number;
      recipientKind: 'order_owner' | 'admin' | 'none';
      recipientIdentity: string;
    }
  ): OutboxDeliveryMetadata {
    const existing = extractDelivery(
      extractRecord(context.event.payload) ?? {}
    );
    return {
      ...existing,
      templateId: base.templateId,
      templateVersion: base.templateVersion,
      recipientKind: base.recipientKind,
      idempotencyKey: buildNotificationIdempotencyKey({
        eventIdentity: base.eventIdentity,
        eventType: context.event.eventType,
        aggregateType: context.event.aggregateType,
        aggregateId: context.event.aggregateId.toString(),
        recipientIdentity: base.recipientIdentity,
        templateId: base.templateId,
        templateVersion: base.templateVersion
      })
    };
  }

  private async deliverToRecipients(
    context: OutboxEventProcessingContext,
    base: {
      eventIdentity: string;
      aggregateType: string;
      aggregateId: string;
      templateId: NotificationTemplateId;
      templateVersion: number;
      recipientKind: 'order_owner' | 'admin';
    },
    recipients: NotificationRecipient[],
    buildData: (recipient: NotificationRecipient) => NotificationTemplateData
  ): Promise<NotificationHandleResult> {
    const eventType = context.event.eventType;
    const existingDelivery = extractDelivery(context.event.payload);
    let delivery: OutboxDeliveryMetadata = {
      ...existingDelivery,
      templateId: base.templateId,
      templateVersion: base.templateVersion,
      recipientKind: base.recipientKind,
      provider: 'resend',
      phase: 'preparing',
      lastAttemptAt: this.now().toISOString()
    };
    if (delivery.idempotencyKey === undefined) {
      delivery.idempotencyKey = buildNotificationIdempotencyKey({
        eventIdentity: base.eventIdentity,
        eventType,
        aggregateType: base.aggregateType,
        aggregateId: base.aggregateId,
        recipientIdentity: `user:${recipients[0]?.userId.toString() ?? 'none'}`,
        templateId: base.templateId,
        templateVersion: base.templateVersion
      });
    }
    await this.persistMetadata(context.claim, delivery);

    const completed = new Map(
      (existingDelivery.recipientDeliveries ?? []).map((entry) => [entry.recipientId, entry])
    );
    const conflicts = new Map(
      (existingDelivery.recipientConflicts ?? []).map((entry) => [entry.recipientId, entry])
    );

    for (const recipient of recipients) {
      const recipientId = recipient.userId.toString();
      if (completed.has(recipientId) || conflicts.has(recipientId)) continue;

      const idempotencyKey = buildNotificationIdempotencyKey({
        eventIdentity: base.eventIdentity,
        eventType,
        aggregateType: base.aggregateType,
        aggregateId: base.aggregateId,
        recipientIdentity: `user:${recipientId}`,
        templateId: base.templateId,
        templateVersion: base.templateVersion
      });
      if (delivery.idempotencyKey === undefined) delivery.idempotencyKey = idempotencyKey;

      const conflict = await this.findConflictingDeliveryEvent(context.event._id, idempotencyKey);
      if (conflict) {
        const recipientConflict: OutboxDuplicateRecipientConflict = {
          ...conflictMetadataFor(conflict),
          recipientId,
          idempotencyKey
        };
        conflicts.set(recipientId, recipientConflict);
        delivery = {
          ...delivery,
          phase: 'suppressed',
          suppressionReason: recipientConflict.classification,
          duplicateConflict: publicConflictMetadata(recipientConflict),
          recipientConflicts: [...conflicts.values()],
          recipientDeliveries: [...completed.values()]
        };
        await this.persistMetadata(context.claim, delivery);
        continue;
      }

      const language = normalizeNotificationLanguage(recipient.preferredLanguage);
      const rendered = renderNotificationTemplate(
        base.templateId,
        buildData(recipient),
        language
      );

      delivery = {
        ...delivery,
        phase: 'delivering',
        lastAttemptAt: this.now().toISOString()
      };
      await this.persistMetadata(context.claim, delivery);

      try {
        const result = await this.dependencies.transport.send({
          from: this.dependencies.from,
          to: recipient.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey
        });
        const entry = {
          recipientId,
          idempotencyKey,
          ...(result.providerMessageId === undefined
            ? {}
            : { providerMessageId: result.providerMessageId })
        };
        completed.set(recipientId, entry);
        // Keep the phase at `delivering` until the final accepted checkpoint below. If the
        // process dies between recipients, recovery classifies the in-flight claim as ambiguous
        // for manual review rather than mistaking partial progress for complete acceptance.
        delivery = {
          ...delivery,
          phase: 'delivering',
          recipientDeliveries: [...completed.values()],
          ...(result.providerMessageId === undefined
            ? {}
            : { providerMessageId: result.providerMessageId })
        };
        await this.persistMetadata(context.claim, delivery);
      } catch (error) {
        const transportError =
          error instanceof EmailTransportError
            ? error
            : new EmailTransportError('Notification email delivery failed unexpectedly', {
                kind: 'ambiguous',
                code: 'EMAIL_UNKNOWN_OUTCOME'
              });
        // A prior recipient may have written suppression/conflict metadata at the top level.
        // On a later transport failure, clear that stale top-level state while preserving
        // per-recipient conflict history and the actual failure metadata.
        const failedBase = { ...delivery };
        delete failedBase.suppressionReason;
        delete failedBase.duplicateConflict;
        const failedDelivery: OutboxDeliveryMetadata = {
          ...failedBase,
          phase:
            transportError.kind === 'ambiguous'
              ? 'ambiguous'
              : transportError.kind === 'permanent'
                ? 'failed'
                : 'preparing',
          ...(transportError.kind === 'ambiguous' ? { ambiguous: true } : {}),
          lastAttemptAt: this.now().toISOString()
        };
        const persisted = await this.updateOutboxDeliveryMetadata(
          context.claim,
          failedDelivery,
          this.now()
        );
        if (!persisted) throw new OutboxClaimLostError();
        throw new OutboxHandlerError(transportError.message, {
          kind: transportError.kind,
          code: transportError.code,
          retryAfterMs: transportError.retryAfterMs,
          delivery: failedDelivery
        });
      }
    }

    if (completed.size === 0 && conflicts.size > 0) {
      const firstConflict = conflicts.values().next().value;
      if (!firstConflict) throw new OutboxClaimLostError();
      const suppressedDelivery: OutboxDeliveryMetadata = {
        ...delivery,
        phase: 'suppressed',
        suppressionReason: firstConflict.classification,
        duplicateConflict: publicConflictMetadata(firstConflict),
        recipientConflicts: [...conflicts.values()],
        recipientDeliveries: [],
        lastAttemptAt: this.now().toISOString()
      };
      await this.persistMetadata(context.claim, suppressedDelivery);
      return { delivery: suppressedDelivery };
    }

    // At least one recipient succeeded. Clear any top-level suppression fields written while
    // earlier recipients conflicted; per-recipient conflict history remains in recipientConflicts.
    const acceptedBase = { ...delivery };
    delete acceptedBase.suppressionReason;
    delete acceptedBase.duplicateConflict;
    const finalDelivery: OutboxDeliveryMetadata = {
      ...acceptedBase,
      phase: 'accepted',
      recipientDeliveries: [...completed.values()],
      ...(conflicts.size > 0 ? { recipientConflicts: [...conflicts.values()] } : {}),
      lastAttemptAt: this.now().toISOString()
    };
    await this.persistMetadata(context.claim, finalDelivery);
    return { delivery: finalDelivery };
  }

  async handle(context: OutboxEventProcessingContext): Promise<NotificationHandleResult> {
    const event = context.event;
    const payload = extractRecord(event.payload) ?? {};
    const existingDelivery = extractDelivery(payload);

    if (event.eventType === 'payment.failed') {
      const delivery = {
        ...existingDelivery,
        templateId: 'payment_failed_no_email',
        templateVersion: 1,
        recipientKind: 'none' as const,
        idempotencyKey: buildNotificationIdempotencyKey({
          eventIdentity: `payment.failed:${event._id.toString()}`,
          eventType: event.eventType,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId.toString(),
          recipientIdentity: 'none',
          templateId: 'payment_failed_no_email',
          templateVersion: 1
        })
      };
      return this.suppress(context, delivery, 'PAYMENT_FAILED_NO_NOTIFICATION');
    }

    if (event.eventType === 'payment.captured') {
      const orderId = extractString(payload, 'orderId');
      const orderObjectId =
        orderId !== null && Types.ObjectId.isValid(orderId) ? new Types.ObjectId(orderId) : null;
      const template = NOTIFICATION_TEMPLATES.orderConfirmation;
      if (!orderObjectId) {
        const baseDelivery: OutboxDeliveryMetadata = {
          ...existingDelivery,
          templateId: template.id,
          templateVersion: template.version,
          recipientKind: 'order_owner'
        };
        return this.suppress(
          context,
          {
            ...baseDelivery,
            idempotencyKey: buildNotificationIdempotencyKey({
              eventIdentity: eventIdentityFor(event, payload, orderId),
              eventType: event.eventType,
              aggregateType: event.aggregateType,
              aggregateId: event.aggregateId.toString(),
              recipientIdentity: 'order_owner',
              templateId: template.id,
              templateVersion: template.version
            })
          },
          'INVALID_EVENT_PAYLOAD'
        );
      }
      const order = await this.findOrderById(orderObjectId);
      if (!order) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity: eventIdentityFor(event, payload, orderId),
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `order_owner:${orderId}`
          }),
          'ORDER_NOT_FOUND'
        );
      }
      const eventIdentity = eventIdentityFor(event, payload, order._id.toString());
      const ownerResolution = await this.resolveOrderOwnerRecipient(order.userId);
      if (!ownerResolution.eligible) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity,
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `user:${order.userId.toString()}`
          }),
          ownerResolution.reason
        );
      }
      const recipient = ownerResolution.recipient;
      if (recipient.email.trim().length === 0) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity,
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `user:${order.userId.toString()}`
          }),
          'ORDER_OWNER_EMAIL_MISSING'
        );
      }
      return this.deliverToRecipients(
        context,
        {
          eventIdentity,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId.toString(),
          templateId: template.id,
          templateVersion: template.version,
          recipientKind: 'order_owner'
        },
        [recipient],
        (target) => ({
          firstName: target.firstName,
          orderNumber: order.orderNumber,
          totalFormatted: formatMoney(order.pricing.total, order.pricing.currency)
        })
      );
    }

    if (event.eventType === 'order.status_changed') {
      const orderId = extractString(payload, 'orderId');
      const toStatus = extractString(payload, 'toStatus');
      const template =
        toStatus === 'in_kitchen'
          ? NOTIFICATION_TEMPLATES.orderStatusInKitchen
          : toStatus === 'sent_to_delivery'
            ? NOTIFICATION_TEMPLATES.orderStatusOutForDelivery
            : null;
      if (!template) {
        const delivery: OutboxDeliveryMetadata = {
          ...existingDelivery,
          templateId: 'unsupported_order_status',
          templateVersion: 1,
          recipientKind: 'none',
          idempotencyKey: buildNotificationIdempotencyKey({
            eventIdentity: eventIdentityFor(event, payload, orderId),
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId.toString(),
            recipientIdentity: 'none',
            templateId: 'unsupported_order_status',
            templateVersion: 1
          })
        };
        return this.suppress(context, delivery, 'UNSUPPORTED_ORDER_STATUS_NOTIFICATION');
      }
      const orderObjectId =
        orderId !== null && Types.ObjectId.isValid(orderId) ? new Types.ObjectId(orderId) : null;
      if (!orderObjectId) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity: eventIdentityFor(event, payload, orderId),
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: 'order_owner'
          }),
          'INVALID_EVENT_PAYLOAD'
        );
      }
      const order = await this.findOrderById(orderObjectId);
      if (!order) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity: eventIdentityFor(event, payload, orderId),
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `order_owner:${orderId}`
          }),
          'ORDER_NOT_FOUND'
        );
      }
      const eventIdentity = eventIdentityFor(event, payload, order._id.toString());
      const ownerResolution = await this.resolveOrderOwnerRecipient(order.userId);
      if (!ownerResolution.eligible) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity,
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `user:${order.userId.toString()}`
          }),
          ownerResolution.reason
        );
      }
      const recipient = ownerResolution.recipient;
      if (recipient.email.trim().length === 0) {
        return this.suppress(
          context,
          this.suppressedDelivery(context, {
            eventIdentity,
            templateId: template.id,
            templateVersion: template.version,
            recipientKind: 'order_owner',
            recipientIdentity: `user:${order.userId.toString()}`
          }),
          'ORDER_OWNER_EMAIL_MISSING'
        );
      }
      return this.deliverToRecipients(
        context,
        {
          eventIdentity,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId.toString(),
          templateId: template.id,
          templateVersion: template.version,
          recipientKind: 'order_owner'
        },
        [recipient],
        (target) => ({
          firstName: target.firstName,
          orderNumber: order.orderNumber
        })
      );
    }

    if (event.eventType === 'inventory.low_stock') {
      const ingredientId = event.aggregateId.toString();
      const template = NOTIFICATION_TEMPLATES.lowStockAlert;
      const baseDelivery: OutboxDeliveryMetadata = {
        ...existingDelivery,
        templateId: template.id,
        templateVersion: template.version,
        recipientKind: 'admin',
        idempotencyKey: buildNotificationIdempotencyKey({
          eventIdentity: eventIdentityFor(event, payload, null),
          eventType: event.eventType,
          aggregateType: event.aggregateType,
          aggregateId: ingredientId,
          recipientIdentity: 'role:admin',
          templateId: template.id,
          templateVersion: template.version
        })
      };
      const ingredient = await this.findIngredientById(event.aggregateId);
      if (!ingredient) return this.suppress(context, baseDelivery, 'INGREDIENT_NOT_FOUND');
      if (!ingredient.isAvailable) {
        return this.suppress(context, baseDelivery, 'INGREDIENT_DEACTIVATED');
      }
      const availableQuantity = computeAvailableQuantity(
        ingredient.stockQuantity,
        ingredient.reservedQuantity
      );
      if (availableQuantity > ingredient.lowStockThreshold) {
        return this.suppress(context, baseDelivery, 'INGREDIENT_NO_LONGER_LOW');
      }
      const recipients = await this.findActiveVerifiedAdminRecipients();
      if (recipients.length === 0) {
        return this.suppress(context, baseDelivery, 'NO_ELIGIBLE_ADMIN_RECIPIENTS');
      }
      return this.deliverToRecipients(
        context,
        {
          eventIdentity: eventIdentityFor(event, payload, null),
          aggregateType: event.aggregateType,
          aggregateId: ingredientId,
          templateId: template.id,
          templateVersion: template.version,
          recipientKind: 'admin'
        },
        recipients,
        (target) => ({
          firstName: target.firstName,
          ingredientName: { en: ingredient.name.en, ar: ingredient.name.ar },
          availableQuantity,
          unit: ingredient.unit,
          lowStockThreshold: ingredient.lowStockThreshold
        })
      );
    }

    throw new OutboxHandlerError(`Unsupported outbox event type: ${event.eventType}`, {
      kind: 'permanent',
      code: 'UNSUPPORTED_EVENT_TYPE',
      delivery: existingDelivery
    });
  }
}

export function createNotificationDeliveryService(
  dependencies: NotificationDeliveryDependencies
): NotificationDeliveryService {
  return new NotificationDeliveryService(dependencies);
}
