import { describe, expect, it } from 'vitest';
import {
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

  it('accepts a strong production JWT secret', () => {
    const result = envSchema.safeParse({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a-production-secret-that-is-long-enough-for-hs256'
    });

    expect(result.success).toBe(true);
  });

  it('validates trusted-proxy hop configuration with a safe disabled default', () => {
    expect(envSchema.parse({}).TRUST_PROXY_HOPS).toBe(0);
    expect(envSchema.parse({ TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ TRUST_PROXY_HOPS: 'not-a-number' }).success).toBe(false);
  });
});
