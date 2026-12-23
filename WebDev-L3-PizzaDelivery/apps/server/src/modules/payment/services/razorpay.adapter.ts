import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../../shared/errors/app-error.js';
import { PAYMENT_CURRENCY, type PaymentStatus } from '../types/payment.types.js';

export const DEFAULT_RAZORPAY_API_BASE_URL = 'https://api.razorpay.com/v1';
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  apiBaseUrl?: string | undefined;
  requestTimeoutMs?: number | undefined;
}

// Configuration boundary validation: all three credentials are mandatory and must be non-blank.
// Secrets are never defaulted, logged, or replaced with an empty-string fallback.
export const razorpayConfigSchema = z.object({
  keyId: z.string().trim().min(1, 'Razorpay keyId is required'),
  keySecret: z.string().trim().min(1, 'Razorpay keySecret is required'),
  webhookSecret: z.string().trim().min(1, 'Razorpay webhookSecret is required'),
  apiBaseUrl: z.string().url().optional(),
  requestTimeoutMs: z.number().int().positive().optional()
});

export function parseRazorpayConfig(config: unknown): RazorpayConfig {
  const parsed = razorpayConfigSchema.safeParse(config);
  if (!parsed.success) {
    throw new AppError(500, 'Razorpay configuration is invalid', 'PAYMENT_CONFIG_INVALID');
  }
  return parsed.data;
}

function hasUsableSecret(secret: string | undefined): secret is string {
  return typeof secret === 'string' && secret.trim().length > 0;
}

const razorpayOrderResponseSchema = z.object({
  id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  currency: z.string().min(1),
  status: z.string().min(1)
});

const razorpayPaymentResponseSchema = z.object({
  id: z.string().min(1),
  order_id: z.string().min(1),
  amount: z.number().int().nonnegative(),
  currency: z.string().min(1),
  status: z.string().min(1)
});

export type RazorpayOrderResponse = z.infer<typeof razorpayOrderResponseSchema>;
export type RazorpayPaymentResponse = z.infer<typeof razorpayPaymentResponseSchema>;

export interface CreateRazorpayOrderInput {
  amount: number;
  currency: typeof PAYMENT_CURRENCY;
  receipt: string;
  notes?: Record<string, string>;
}

export interface RazorpayClient {
  createOrder(input: CreateRazorpayOrderInput): Promise<RazorpayOrderResponse>;
  fetchPayment(paymentId: string): Promise<RazorpayPaymentResponse>;
}

// Razorpay webhook signature: HMAC-SHA256 hex digest of the raw request body using the
// webhook secret, compared with X-Razorpay-Signature (official docs: Webhooks > Validate).
export function computeRazorpayWebhookSignature(
  rawBody: string | Buffer,
  webhookSecret: string
): string {
  return createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
}

export function verifyRazorpayWebhookSignature(
  rawBody: string | Buffer,
  signature: string | undefined,
  webhookSecret: string
): boolean {
  // Fail closed: an unconfigured/blank secret must never accept an HMAC computed with that value.
  if (!hasUsableSecret(webhookSecret)) return false;
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature.trim())) return false;
  const expected = Buffer.from(computeRazorpayWebhookSignature(rawBody, webhookSecret), 'hex');
  const provided = Buffer.from(signature.trim().toLowerCase(), 'hex');
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

// Razorpay checkout payment signature: HMAC-SHA256(order_id + "|" + payment_id, key_secret).
export function computeRazorpayPaymentSignature(
  providerOrderId: string,
  providerPaymentId: string,
  keySecret: string
): string {
  return createHmac('sha256', keySecret)
    .update(`${providerOrderId}|${providerPaymentId}`)
    .digest('hex');
}

export function verifyRazorpayPaymentSignature(
  input: {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string | undefined;
    keySecret: string;
  }
): boolean {
  if (!hasUsableSecret(input.keySecret)) return false;
  if (input.providerOrderId.trim().length === 0 || input.providerPaymentId.trim().length === 0) {
    return false;
  }
  if (typeof input.signature !== 'string' || !/^[0-9a-f]{64}$/i.test(input.signature.trim())) {
    return false;
  }
  const expected = Buffer.from(
    computeRazorpayPaymentSignature(input.providerOrderId, input.providerPaymentId, input.keySecret),
    'hex'
  );
  const provided = Buffer.from(input.signature.trim().toLowerCase(), 'hex');
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(expected, provided);
}

// Conservative mapping from Razorpay payment status strings to the approved PaymentStatus
// enum. Unknown statuses map to pending and never to captured.
export function mapRazorpayPaymentStatus(status: string): PaymentStatus {
  switch (status) {
    case 'created':
      return 'created';
    case 'authorized':
      return 'authorized';
    case 'captured':
      return 'captured';
    case 'failed':
      return 'failed';
    case 'refunded':
      return 'refunded';
    case 'pending':
    default:
      return 'pending';
  }
}

export function createRazorpayClient(config: RazorpayConfig): RazorpayClient {
  const validated = parseRazorpayConfig(config);
  const baseUrl = (validated.apiBaseUrl ?? DEFAULT_RAZORPAY_API_BASE_URL).replace(/\/$/, '');
  const timeoutMs = validated.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const authorization = `Basic ${Buffer.from(`${validated.keyId}:${validated.keySecret}`).toString('base64')}`;

  async function request(path: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
          ...(init.headers ?? {})
        },
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch {
      throw new AppError(502, 'Payment provider is unavailable', 'PAYMENT_PROVIDER_UNAVAILABLE');
    }
    if (!response.ok) {
      throw new AppError(502, 'Payment provider request failed', 'PAYMENT_PROVIDER_ERROR');
    }
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new AppError(502, 'Payment provider returned an invalid response', 'PAYMENT_PROVIDER_ERROR');
    }
  }

  return {
    async createOrder(input) {
      const body = await request('/orders', {
        method: 'POST',
        body: JSON.stringify({
          amount: input.amount,
          currency: input.currency,
          receipt: input.receipt,
          ...(input.notes === undefined ? {} : { notes: input.notes })
        })
      });
      const parsed = razorpayOrderResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(
          502,
          'Payment provider returned an invalid order response',
          'PAYMENT_PROVIDER_ERROR'
        );
      }
      return parsed.data;
    },
    async fetchPayment(paymentId) {
      const body = await request(`/payments/${encodeURIComponent(paymentId)}`, { method: 'GET' });
      const parsed = razorpayPaymentResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new AppError(
          502,
          'Payment provider returned an invalid payment response',
          'PAYMENT_PROVIDER_ERROR'
        );
      }
      return parsed.data;
    }
  };
}
