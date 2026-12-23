import 'dotenv/config';
import { z } from 'zod';

export const DEVELOPMENT_JWT_ACCESS_SECRET = 'development-only-insecure-access-token-secret-change-me';
export const ENV_EXAMPLE_JWT_ACCESS_PLACEHOLDER = 'replace-with-at-least-32-random-characters';
export const DEFAULT_PASSWORD_RESET_URL = 'http://localhost:5173/reset-password';

function isValidEmailFrom(value: string): boolean {
  const displayNameMatch = /^[^<>]+\s*<([^<>]+)>$/.exec(value);
  const address = (displayNameMatch?.[1] ?? value).trim();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address);
}

function isLocalhostUrl(value: string): boolean {
  const hostname = new URL(value).hostname.toLowerCase();
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

export const envSchema = z
  .object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  API_PREFIX: z.string().default('/api/v1'),
  CLIENT_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/oibsip_pizza?replicaSet=rs0'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  // Number of trusted reverse-proxy hops in front of the API. Zero disables trust proxy so
  // X-Forwarded-For cannot be spoofed. Set this to match the approved production proxy topology.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('debug'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60 * 1000),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  AUTHENTICATED_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60 * 1000),
  AUTHENTICATED_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters').default(DEVELOPMENT_JWT_ACCESS_SECRET),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().max(24 * 60).default(60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().max(30).default(3),
  // Explicit processing-lease duration for the outbox worker/processor. Intentionally has no
  // default so deployments choose and document a lease longer than the provider HTTP timeout.
  OUTBOX_PROCESSING_LEASE_MS: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.coerce.number().int().positive().optional()
  ),
  // Worker runtime configuration. The lease duration remains required at worker startup so
  // processing cannot run accidentally without an explicit lease setting.
  OUTBOX_WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(50).default(1_000),
  OUTBOX_WORKER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  // Provider-neutral shared email HTTP timeout used by both synchronous auth email delivery
  // (C12) and asynchronous outbox notification delivery (C9).
  EMAIL_HTTP_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(10_000),
  OUTBOX_RETENTION_CLEANUP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(60_000)
    .default(60 * 60 * 1000),
  EMAIL_PROVIDER: z.enum(['unconfigured', 'resend']).default('unconfigured'),
  RESEND_API_KEY: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z.string().trim().min(1, 'RESEND_API_KEY must not be empty').optional()
  ),
  EMAIL_FROM: z.preprocess(
    (value) => (value === '' || value === undefined ? undefined : value),
    z
      .string()
      .trim()
      .refine(isValidEmailFrom, 'EMAIL_FROM must be an email address or "Name <email>"')
      .optional()
  ),
  EMAIL_VERIFICATION_URL: z.string().url().default('http://localhost:5173/verify-email'),
  EMAIL_VERIFICATION_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(7 * 24 * 60).default(24 * 60),
  PASSWORD_RESET_URL: z.string().url().default(DEFAULT_PASSWORD_RESET_URL),
  PASSWORD_RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(24 * 60).default(10),
  // Argon2id: 64 MiB memory, 3 iterations, 1 lane (OWASP-recommended baseline).
  PASSWORD_HASH_MEMORY_COST: z.coerce.number().int().min(8192).max(1_048_576).default(65_536),
  PASSWORD_HASH_TIME_COST: z.coerce.number().int().min(1).max(20).default(3),
  PASSWORD_HASH_PARALLELISM: z.coerce.number().int().min(1).max(16).default(1)
})
  .superRefine((data, ctx) => {
    if (data.EMAIL_PROVIDER === 'resend') {
      if (data.RESEND_API_KEY === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['RESEND_API_KEY'],
          message: 'RESEND_API_KEY is required when EMAIL_PROVIDER is resend'
        });
      }
      if (data.EMAIL_FROM === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_FROM'],
          message: 'EMAIL_FROM is required when EMAIL_PROVIDER is resend'
        });
      }
    }
    if (data.NODE_ENV !== 'production') return;
    if (
      data.JWT_ACCESS_SECRET === DEVELOPMENT_JWT_ACCESS_SECRET ||
      data.JWT_ACCESS_SECRET === ENV_EXAMPLE_JWT_ACCESS_PLACEHOLDER
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET must be set to a non-default value in production'
      });
    }
    if (isLocalhostUrl(data.PASSWORD_RESET_URL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['PASSWORD_RESET_URL'],
        message: 'PASSWORD_RESET_URL must be set to the configured frontend URL in production'
      });
    }
  });

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast: invalid configuration must prevent the API from starting.
  console.error('Invalid environment configuration:', z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  CLIENT_ORIGINS: parsed.data.CLIENT_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
};
