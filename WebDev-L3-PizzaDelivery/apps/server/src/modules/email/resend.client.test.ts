import { describe, expect, it, vi } from 'vitest';
import {
  createResendTransport,
  EmailTransportError,
  parseRetryAfterMs,
  type FetchLike
} from './resend.client.js';

const message = {
  from: 'no-reply@example.com',
  to: 'sara@example.com',
  subject: 'Hello',
  html: '<p>Hello</p>',
  text: 'Hello',
  idempotencyKey: 'notif:v1:abc'
};

function response(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

async function captureError(promise: Promise<unknown>): Promise<EmailTransportError> {
  try {
    await promise;
    throw new Error('Expected transport failure');
  } catch (error) {
    expect(error).toBeInstanceOf(EmailTransportError);
    return error as EmailTransportError;
  }
}

describe('Resend HTTP transport', () => {
  it('sends JSON with bearer auth and the provider idempotency header', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => response(200, { id: 'msg_123' }));
    const transport = createResendTransport({ apiKey: 're_test_key', fetchImpl });

    const result = await transport.send(message);

    expect(result).toEqual({ providerMessageId: 'msg_123' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0];
    expect(call).toBeDefined();
    if (!call) return;
    const [url, init] = call;
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('notif:v1:abc');
    expect(JSON.parse(String(init.body))).toMatchObject({
      from: 'no-reply@example.com',
      to: ['sara@example.com'],
      subject: 'Hello',
      html: '<p>Hello</p>',
      text: 'Hello'
    });
  });

  it.each([
    [429, 'EMAIL_RATE_LIMITED'],
    [408, 'EMAIL_PROVIDER_TIMEOUT'],
    [500, 'EMAIL_PROVIDER_UNAVAILABLE'],
    [503, 'EMAIL_PROVIDER_UNAVAILABLE']
  ])('classifies HTTP %i as transient (%s)', async (status, code) => {
    const transport = createResendTransport({
      apiKey: 're_test_key',
      fetchImpl: async () => response(status)
    });
    const error = await captureError(transport.send(message));
    expect(error.kind).toBe('transient');
    expect(error.code).toBe(code);
  });

  it.each([
    [401, 'EMAIL_PROVIDER_AUTH'],
    [403, 'EMAIL_PROVIDER_AUTH'],
    [400, 'EMAIL_PROVIDER_REJECTED'],
    [422, 'EMAIL_PROVIDER_REJECTED']
  ])('classifies HTTP %i as permanent (%s)', async (status, code) => {
    const transport = createResendTransport({
      apiKey: 're_test_key',
      fetchImpl: async () => response(status, { name: 'validation_error' })
    });
    const error = await captureError(transport.send(message));
    expect(error.kind).toBe('permanent');
    expect(error.code).toBe(code);
    expect(error.message).not.toContain('re_test_key');
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfterMs('120')).toBe(120_000);
    expect(parseRetryAfterMs('0')).toBe(0);
    expect(parseRetryAfterMs('not-a-value')).toBeUndefined();
    expect(parseRetryAfterMs(null)).toBeUndefined();
    const now = new Date('2026-12-23T12:00:00.000Z');
    expect(parseRetryAfterMs('Wed, 23 Dec 2026 12:02:00 GMT', now)).toBe(120_000);
    expect(parseRetryAfterMs('Wed, 23 Dec 2026 11:59:00 GMT', now)).toBe(0);
  });

  it('honors Retry-After on transient HTTP failures', async () => {
    const transport = createResendTransport({
      apiKey: 're_test_key',
      now: () => new Date('2026-12-23T12:00:00.000Z'),
      fetchImpl: async () =>
        response(429, { name: 'rate_limit_exceeded' }, { 'Retry-After': '90' })
    });
    const error = await captureError(transport.send(message));
    expect(error.kind).toBe('transient');
    expect(error.retryAfterMs).toBe(90_000);
  });

  it('classifies timeouts and network failures after dispatch as ambiguous', async () => {
    const abortingFetch: FetchLike = async (_url, init) => {
      await new Promise<void>((resolve) => {
        init.signal?.addEventListener('abort', () => resolve());
      });
      throw new DOMException('Aborted', 'AbortError');
    };
    const timeoutTransport = createResendTransport({
      apiKey: 're_test_key',
      fetchImpl: abortingFetch,
      timeoutMs: 5
    });
    const timeoutError = await captureError(timeoutTransport.send(message));
    expect(timeoutError.kind).toBe('ambiguous');
    expect(timeoutError.code).toBe('EMAIL_TIMEOUT');

    const networkTransport = createResendTransport({
      apiKey: 're_test_key',
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      }
    });
    const networkError = await captureError(networkTransport.send(message));
    expect(networkError.kind).toBe('ambiguous');
    expect(networkError.code).toBe('EMAIL_NETWORK_ERROR');
  });

  it('rejects an empty API key', () => {
    expect(() => createResendTransport({ apiKey: '   ' })).toThrow(RangeError);
  });
});
