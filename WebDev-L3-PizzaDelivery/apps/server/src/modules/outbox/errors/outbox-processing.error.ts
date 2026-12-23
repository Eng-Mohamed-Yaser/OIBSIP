import type { OutboxDeliveryMetadata } from '../types/outbox.types.js';

export type OutboxHandlerFailureKind = 'transient' | 'permanent' | 'ambiguous';

export class OutboxHandlerError extends Error {
  readonly kind: OutboxHandlerFailureKind;
  readonly code: string;
  readonly retryAfterMs?: number | undefined;
  readonly delivery?: OutboxDeliveryMetadata | undefined;

  constructor(
    message: string,
    options: {
      kind: OutboxHandlerFailureKind;
      code: string;
      retryAfterMs?: number | undefined;
      delivery?: OutboxDeliveryMetadata | undefined;
    }
  ) {
    super(message);
    this.name = 'OutboxHandlerError';
    this.kind = options.kind;
    this.code = options.code;
    this.retryAfterMs = options.retryAfterMs;
    this.delivery = options.delivery;
  }
}

// Thrown when a handler notices that its fencing token is no longer current. The worker must
// leave the record untouched because another worker now owns it.
export class OutboxClaimLostError extends Error {
  constructor() {
    super('Outbox processing claim is no longer owned by this worker');
    this.name = 'OutboxClaimLostError';
  }
}
