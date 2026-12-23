// Outbox event persistence (approved Group 6 database contract), processed asynchronously by
// the separate BullMQ-backed outbox worker using transactional outbox state as durable truth.
export { OutboxEventModel, outboxEventSchema } from './models/outbox-event.model.js';
export type { OutboxEventDocument } from './models/outbox-event.model.js';
export * as outboxRepository from './repositories/outbox.repository.js';
export {
  OUTBOX_AGGREGATE_TYPES,
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
  OUTBOX_EVENT_STATUSES
} from './types/outbox.types.js';
export type {
  OutboxAggregateType,
  OutboxClaimToken,
  OutboxEvent,
  OutboxEventHandler,
  OutboxEventProcessingContext,
  OutboxEventStatus
} from './types/outbox.types.js';
