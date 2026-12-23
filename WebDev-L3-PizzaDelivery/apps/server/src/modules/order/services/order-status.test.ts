import { describe, expect, it } from 'vitest';
import {
  canTransitionOrderStatus,
  mapPaymentStatusToOrderPaymentStatus
} from './order-status.js';

describe('approved order status state machine', () => {
  it('allows only the sequential four-state lifecycle', () => {
    expect(canTransitionOrderStatus('order_received', 'in_kitchen')).toBe(true);
    expect(canTransitionOrderStatus('in_kitchen', 'sent_to_delivery')).toBe(true);
    expect(canTransitionOrderStatus('sent_to_delivery', 'delivered')).toBe(true);
    expect(canTransitionOrderStatus('order_received', 'delivered')).toBe(false);
    expect(canTransitionOrderStatus('in_kitchen', 'order_received')).toBe(false);
    expect(canTransitionOrderStatus('delivered', 'in_kitchen')).toBe(false);
    expect(canTransitionOrderStatus('order_received', 'cancelled')).toBe(false);
    expect(canTransitionOrderStatus('cancelled', 'order_received')).toBe(false);
  });

  it('maps captured payment to paid with paidAt and failed attempts to failed', () => {
    const now = new Date('2026-12-22T10:00:00.000Z');
    expect(mapPaymentStatusToOrderPaymentStatus('captured', now)).toEqual({
      orderPaymentStatus: 'paid',
      paidAt: now
    });
    expect(mapPaymentStatusToOrderPaymentStatus('failed', now)).toEqual({
      orderPaymentStatus: 'failed'
    });
    expect(mapPaymentStatusToOrderPaymentStatus('cancelled', now)).toEqual({
      orderPaymentStatus: 'failed'
    });
    expect(mapPaymentStatusToOrderPaymentStatus('authorized', now)).toEqual({
      orderPaymentStatus: 'processing'
    });
  });
});
