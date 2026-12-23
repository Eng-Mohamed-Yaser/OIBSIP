import { describe, expect, it } from 'vitest';
import {
  computeRazorpayPaymentSignature,
  computeRazorpayWebhookSignature,
  createRazorpayClient,
  mapRazorpayPaymentStatus,
  parseRazorpayConfig,
  razorpayConfigSchema,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature
} from './razorpay.adapter.js';

const WEBHOOK_SECRET = 'whsec_test_secret';
const KEY_SECRET = 'key_test_secret';

describe('Razorpay signature verification and status mapping', () => {
  it('verifies webhook HMAC-SHA256 hex signatures against the raw body', () => {
    const rawBody = JSON.stringify({ event: 'payment.captured', id: 'evt_1' });
    const signature = computeRazorpayWebhookSignature(rawBody, WEBHOOK_SECRET);
    expect(verifyRazorpayWebhookSignature(rawBody, signature, WEBHOOK_SECRET)).toBe(true);
    expect(verifyRazorpayWebhookSignature(`${rawBody} `, signature, WEBHOOK_SECRET)).toBe(false);
    expect(verifyRazorpayWebhookSignature(rawBody, 'not-hex', WEBHOOK_SECRET)).toBe(false);
    expect(verifyRazorpayWebhookSignature(rawBody, undefined, WEBHOOK_SECRET)).toBe(false);
  });

  it('verifies checkout payment signatures over order_id|payment_id', () => {
    const signature = computeRazorpayPaymentSignature('order_1', 'pay_1', KEY_SECRET);
    expect(
      verifyRazorpayPaymentSignature({
        providerOrderId: 'order_1',
        providerPaymentId: 'pay_1',
        signature,
        keySecret: KEY_SECRET
      })
    ).toBe(true);
    expect(
      verifyRazorpayPaymentSignature({
        providerOrderId: 'order_1',
        providerPaymentId: 'pay_2',
        signature,
        keySecret: KEY_SECRET
      })
    ).toBe(false);
  });

  it('fails closed for missing or empty webhook and payment signature secrets', () => {
    const rawBody = JSON.stringify({ event: 'payment.captured', id: 'evt_1' });
    // An attacker-computed HMAC using an empty key must never be accepted.
    const emptyKeySignature = computeRazorpayWebhookSignature(rawBody, '');
    expect(verifyRazorpayWebhookSignature(rawBody, emptyKeySignature, '')).toBe(false);
    expect(verifyRazorpayWebhookSignature(rawBody, emptyKeySignature, '   ')).toBe(false);
    expect(verifyRazorpayWebhookSignature(rawBody, emptyKeySignature, WEBHOOK_SECRET)).toBe(false);

    const emptyPaymentSignature = computeRazorpayPaymentSignature('order_1', 'pay_1', '');
    expect(
      verifyRazorpayPaymentSignature({
        providerOrderId: 'order_1',
        providerPaymentId: 'pay_1',
        signature: emptyPaymentSignature,
        keySecret: ''
      })
    ).toBe(false);
  });

  it('validates Razorpay credentials at the configuration boundary', () => {
    for (const invalid of [
      { keyId: '', keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET },
      { keyId: 'key_id', keySecret: '', webhookSecret: WEBHOOK_SECRET },
      { keyId: 'key_id', keySecret: KEY_SECRET, webhookSecret: '' },
      { keyId: 'key_id', keySecret: KEY_SECRET, webhookSecret: '   ' }
    ]) {
      expect(razorpayConfigSchema.safeParse(invalid).success).toBe(false);
      expect(() => parseRazorpayConfig(invalid)).toThrow(
        expect.objectContaining({ code: 'PAYMENT_CONFIG_INVALID' })
      );
      expect(() => createRazorpayClient(invalid)).toThrow(
        expect.objectContaining({ code: 'PAYMENT_CONFIG_INVALID' })
      );
    }
    expect(
      parseRazorpayConfig({
        keyId: 'key_id',
        keySecret: KEY_SECRET,
        webhookSecret: WEBHOOK_SECRET
      })
    ).toMatchObject({ keyId: 'key_id', keySecret: KEY_SECRET, webhookSecret: WEBHOOK_SECRET });
  });

  it('never maps unknown provider statuses to captured', () => {
    expect(mapRazorpayPaymentStatus('captured')).toBe('captured');
    expect(mapRazorpayPaymentStatus('failed')).toBe('failed');
    expect(mapRazorpayPaymentStatus('authorized')).toBe('authorized');
    expect(mapRazorpayPaymentStatus('something_new')).toBe('pending');
  });
});
