// Shared Resend HTTP adapter used by both synchronous authentication emails (C12) and the
// asynchronous outbox notification handler (C9). Native fetch keeps the dependency surface small;
// tests inject a fake fetch/transport and never call the external API.

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const SAFE_PROVIDER_CODE_PATTERN = /^[a-z0-9_.-]{1,64}$/i;

export interface OutboundEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string | undefined;
}

export interface EmailTransportResult {
  providerMessageId?: string | undefined;
}

export interface EmailTransport {
  send(email: OutboundEmail): Promise<EmailTransportResult>;
}

export type EmailFailureKind = 'transient' | 'permanent' | 'ambiguous';

export class EmailTransportError extends Error {
  readonly kind: EmailFailureKind;
  readonly statusCode?: number | undefined;
  readonly retryAfterMs?: number | undefined;
  readonly code: string;

  constructor(
    message: string,
    options: {
      kind: EmailFailureKind;
      code: string;
      statusCode?: number | undefined;
      retryAfterMs?: number | undefined;
    }
  ) {
    super(message);
    this.name = 'EmailTransportError';
    this.kind = options.kind;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ResendTransportOptions {
  apiKey: string;
  fetchImpl?: FetchLike | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}

// Parses the standard Retry-After header (delay-seconds or HTTP-date) into a non-negative delay.
export function parseRetryAfterMs(
  header: string | null,
  now: Date = new Date()
): number | undefined {
  if (header === null) return undefined;
  const trimmed = header.trim();
  if (trimmed.length === 0) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return undefined;
    return Math.max(0, seconds * 1000);
  }

  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) return undefined;
  return Math.max(0, dateMs - now.getTime());
}

async function readSafeProviderCode(response: Response): Promise<string | undefined> {
  try {
    const text = await response.text();
    if (text.length === 0) return undefined;
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const candidate = (parsed as Record<string, unknown>).name;
    if (typeof candidate === 'string' && SAFE_PROVIDER_CODE_PATTERN.test(candidate)) {
      return candidate;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function readProviderMessageId(response: Response): Promise<string | undefined> {
  try {
    const text = await response.text();
    if (text.length === 0) return undefined;
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const id = (parsed as Record<string, unknown>).id;
    return typeof id === 'string' && id.trim().length > 0 ? id.trim() : undefined;
  } catch {
    // A 2xx response was accepted even if the optional message ID could not be parsed.
    return undefined;
  }
}

function classifyHttpFailure(response: Response, now: Date): EmailTransportError {
  const status = response.status;
  const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), now);
  if (status === 429) {
    return new EmailTransportError('Email provider rate limit reached', {
      kind: 'transient',
      code: 'EMAIL_RATE_LIMITED',
      statusCode: status,
      retryAfterMs
    });
  }
  if (status === 408) {
    return new EmailTransportError('Email provider timed out before accepting the request', {
      kind: 'transient',
      code: 'EMAIL_PROVIDER_TIMEOUT',
      statusCode: status,
      retryAfterMs
    });
  }
  if (status >= 500) {
    return new EmailTransportError('Email provider is temporarily unavailable', {
      kind: 'transient',
      code: 'EMAIL_PROVIDER_UNAVAILABLE',
      statusCode: status,
      retryAfterMs
    });
  }
  if (status === 401 || status === 403) {
    return new EmailTransportError('Email provider authentication or configuration failed', {
      kind: 'permanent',
      code: 'EMAIL_PROVIDER_AUTH',
      statusCode: status
    });
  }
  if (status === 400 || status === 422) {
    return new EmailTransportError('Email provider permanently rejected the message or recipient', {
      kind: 'permanent',
      code: 'EMAIL_PROVIDER_REJECTED',
      statusCode: status
    });
  }
  return new EmailTransportError('Email provider permanently rejected the request', {
    kind: 'permanent',
    code: 'EMAIL_PROVIDER_PERMANENT',
    statusCode: status
  });
}

class ResendHttpTransport implements EmailTransport {
  constructor(private readonly options: ResendTransportOptions) {}

  async send(email: OutboundEmail): Promise<EmailTransportResult> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const timeoutMs = this.options.timeoutMs ?? 10_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.options.apiKey}`,
      'Content-Type': 'application/json'
    };
    if (email.idempotencyKey !== undefined) {
      headers['Idempotency-Key'] = email.idempotencyKey;
    }

    let response: Response;
    try {
      response = await fetchImpl(RESEND_EMAILS_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          from: email.from,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text
        }),
        signal: controller.signal
      });
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw new EmailTransportError(
          'Email provider request timed out; delivery outcome is unknown',
          { kind: 'ambiguous', code: 'EMAIL_TIMEOUT' }
        );
      }
      throw new EmailTransportError(
        'Email provider connection failed after dispatch; delivery outcome is unknown',
        { kind: 'ambiguous', code: 'EMAIL_NETWORK_ERROR' }
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const providerCode = await readSafeProviderCode(response);
      const classification = classifyHttpFailure(
        response,
        (this.options.now ?? (() => new Date()))()
      );
      const suffix = providerCode ? ` (${providerCode})` : '';
      throw new EmailTransportError(`${classification.message} [HTTP ${response.status}${suffix}]`, {
        kind: classification.kind,
        code: classification.code,
        statusCode: classification.statusCode,
        retryAfterMs: classification.retryAfterMs
      });
    }

    const providerMessageId = await readProviderMessageId(response);
    return providerMessageId === undefined ? {} : { providerMessageId };
  }
}

export function createResendTransport(options: ResendTransportOptions): EmailTransport {
  if (options.apiKey.trim().length === 0) {
    throw new RangeError('Resend API key must not be empty');
  }
  return new ResendHttpTransport(options);
}
