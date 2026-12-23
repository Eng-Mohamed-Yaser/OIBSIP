import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PASSWORD_RESET_URL,
  DEVELOPMENT_JWT_ACCESS_SECRET,
  ENV_EXAMPLE_JWT_ACCESS_PLACEHOLDER,
  envSchema
} from './env.js';

describe('environment validation', () => {
  it('rejects the .env.example JWT secret placeholder in production', () => {
    const result = envSchema.safeParse({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: ENV_EXAMPLE_JWT_ACCESS_PLACEHOLDER
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ['JWT_ACCESS_SECRET'],
          message: 'JWT_ACCESS_SECRET must be set to a non-default value in production'
        })
      ])
    );
  });

  it('rejects the development default JWT secret in production', () => {
    const result = envSchema.safeParse({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: DEVELOPMENT_JWT_ACCESS_SECRET
    });

    expect(result.success).toBe(false);
  });

  it('accepts a strong production JWT secret with a non-localhost reset URL', () => {
    const result = envSchema.safeParse({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a-production-secret-that-is-long-enough-for-hs256',
      PASSWORD_RESET_URL: 'https://app.example.com/reset-password'
    });

    expect(result.success).toBe(true);
  });

  it('defaults password reset configuration to the development URL and a 10 minute TTL', () => {
    const parsed = envSchema.parse({});

    expect(parsed.PASSWORD_RESET_URL).toBe(DEFAULT_PASSWORD_RESET_URL);
    expect(parsed.PASSWORD_RESET_TOKEN_TTL_MINUTES).toBe(10);
  });

  it('rejects a localhost password reset URL in production', () => {
    for (const resetUrl of [
      'http://localhost:5173/reset-password',
      'http://127.0.0.1:5173/reset-password'
    ]) {
      const result = envSchema.safeParse({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'a-production-secret-that-is-long-enough-for-hs256',
        PASSWORD_RESET_URL: resetUrl
      });

      expect(result.success).toBe(false);
      if (result.success) continue;
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['PASSWORD_RESET_URL'],
            message: 'PASSWORD_RESET_URL must be set to the configured frontend URL in production'
          })
        ])
      );
    }
  });

  it('validates the password reset TTL range', () => {
    expect(envSchema.safeParse({ PASSWORD_RESET_TOKEN_TTL_MINUTES: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ PASSWORD_RESET_TOKEN_TTL_MINUTES: '1441' }).success).toBe(false);
    expect(envSchema.parse({ PASSWORD_RESET_TOKEN_TTL_MINUTES: '30' }).PASSWORD_RESET_TOKEN_TTL_MINUTES).toBe(30);
  });

  it('keeps the outbox processing lease unset by default and validates explicit values', () => {
    expect(envSchema.parse({}).OUTBOX_PROCESSING_LEASE_MS).toBeUndefined();
    expect(envSchema.parse({ OUTBOX_PROCESSING_LEASE_MS: '30000' }).OUTBOX_PROCESSING_LEASE_MS).toBe(30000);
    expect(envSchema.safeParse({ OUTBOX_PROCESSING_LEASE_MS: '' }).success).toBe(true);
    expect(envSchema.safeParse({ OUTBOX_PROCESSING_LEASE_MS: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ OUTBOX_PROCESSING_LEASE_MS: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ OUTBOX_PROCESSING_LEASE_MS: 'not-a-number' }).success).toBe(false);
  });

  it('keeps email delivery unconfigured by default and requires Resend credentials when selected', () => {
    const defaults = envSchema.parse({});
    expect(defaults.EMAIL_PROVIDER).toBe('unconfigured');
    expect(defaults.RESEND_API_KEY).toBeUndefined();

    const missing = envSchema.safeParse({ EMAIL_PROVIDER: 'resend' });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.map((issue) => issue.path.join('.'))).toEqual(
        expect.arrayContaining(['RESEND_API_KEY', 'EMAIL_FROM'])
      );
    }

    const configured = envSchema.safeParse({
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_key',
      EMAIL_FROM: 'Pizza Kitchen <orders@example.com>'
    });
    expect(configured.success).toBe(true);

    expect(
      envSchema.safeParse({
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test_key',
        EMAIL_FROM: 'not-an-email'
      }).success
    ).toBe(false);
  });

  it('validates outbox worker runtime configuration bounds and defaults', () => {
    const defaults = envSchema.parse({});
    expect(defaults.OUTBOX_WORKER_POLL_INTERVAL_MS).toBe(1_000);
    expect(defaults.OUTBOX_WORKER_BATCH_SIZE).toBe(20);
    expect(defaults.EMAIL_HTTP_TIMEOUT_MS).toBe(10_000);
    expect(envSchema.safeParse({ OUTBOX_WORKER_BATCH_SIZE: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ OUTBOX_WORKER_BATCH_SIZE: '101' }).success).toBe(false);
    expect(envSchema.safeParse({ OUTBOX_WORKER_POLL_INTERVAL_MS: '49' }).success).toBe(false);
    expect(envSchema.safeParse({ EMAIL_HTTP_TIMEOUT_MS: '99' }).success).toBe(false);
  });

  it('validates trusted-proxy hop configuration with a safe disabled default', () => {
    expect(envSchema.parse({}).TRUST_PROXY_HOPS).toBe(0);
    expect(envSchema.parse({ TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: 'not-a-number' }).success).toBe(false);
  });
});
