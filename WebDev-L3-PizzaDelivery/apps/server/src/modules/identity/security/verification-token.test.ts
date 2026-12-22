import { describe, expect, it } from 'vitest';
import {
  generateVerificationToken,
  hashVerificationToken,
  verificationTokenHashesMatch
} from './verification-token.js';

describe('verification token security helpers', () => {
  it('generates unique, URL-safe cryptographically random tokens', () => {
    const first = generateVerificationToken();
    const second = generateVerificationToken();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    // 32 random bytes encode to 43 base64url characters (unpadded).
    expect(first).toHaveLength(43);
  });

  it('hashes tokens with SHA-256 as lowercase hex', () => {
    const token = 'verification-token-value';
    const hash = hashVerificationToken(token);

    expect(hash).toBe('e29d587c2518da764fc410056a7e377333cccf6b9170bb0a8965961ec0b20d7a');
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
  });

  it('matches hashes in constant time and rejects different values or lengths', () => {
    const first = hashVerificationToken('first-token');
    const second = hashVerificationToken('second-token');

    expect(verificationTokenHashesMatch(first, first)).toBe(true);
    expect(verificationTokenHashesMatch(first, second)).toBe(false);
    expect(verificationTokenHashesMatch(first, first.slice(0, 10))).toBe(false);
  });
});
