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

  it('defaults password reset configuration to the development URL and a 20 minute TTL', () => {
    const parsed = envSchema.parse({});

    expect(parsed.PASSWORD_RESET_URL).toBe(DEFAULT_PASSWORD_RESET_URL);
    expect(parsed.PASSWORD_RESET_TOKEN_TTL_MINUTES).toBe(20);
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

  it('validates trusted-proxy hop configuration with a safe disabled default', () => {
    expect(envSchema.parse({}).TRUST_PROXY_HOPS).toBe(0);
    expect(envSchema.parse({ TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: 'not-a-number' }).success).toBe(false);
  });
});
