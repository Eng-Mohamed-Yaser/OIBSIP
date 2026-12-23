// Outbox event persistence (approved Group 6 database contract). No worker is implemented in
// this phase; events are written transactionally for a future reliable background processor.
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
  OutboxEvent,
  OutboxEventStatus
} from './types/outbox.types.js';
