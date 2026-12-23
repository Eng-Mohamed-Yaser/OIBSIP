import type { ClientSession, Types } from 'mongoose';
import * as outboxRepository from '../../outbox/repositories/outbox.repository.js';

export interface LowStockTransitionInput {
  isAvailableBefore: boolean;
  isAvailableAfter: boolean;
  availableBefore: number;
  availableAfter: number;
  lowStockThresholdBefore: number;
  lowStockThresholdAfter: number;
}

// Approved C8 rule: alert only on a Normal -> Low transition for an active (not deactivated)
// ingredient. Recovery (Low -> Normal), staying Low, creation with zero stock, and deactivation
// never produce a low-stock alert.
export function isLowStockTransition(input: LowStockTransitionInput): boolean {
  return (
    input.isAvailableBefore &&
    input.isAvailableAfter &&
    input.availableBefore > input.lowStockThresholdBefore &&
    input.availableAfter <= input.lowStockThresholdAfter
  );
}

// Must be called with the same session as the inventory mutation so the outbox event and the
// stock/threshold change commit or roll back together.
export async function createLowStockAlertEvent(
  ingredientId: Types.ObjectId,
  session?: ClientSession
): Promise<void> {
  await outboxRepository.createOutboxEvent(
    {
      eventType: 'inventory.low_stock',
      aggregateType: 'inventory',
      aggregateId: ingredientId,
      payload: { ingredientId: ingredientId.toString() }
    },
    session
  );
}
