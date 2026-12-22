import argon2 from 'argon2';
import { describe, expect, it } from 'vitest';
import { argon2PasswordHasher } from './password.js';

describe('Argon2id password hashing', () => {
  it('hashes with Argon2id, never stores the plaintext, and verifies the original password', async () => {
    const password = 'Pizza1234';
    const firstHash = await argon2PasswordHasher.hash(password);
    const secondHash = await argon2PasswordHasher.hash(password);

    expect(firstHash).toMatch(/^\$argon2id\$/);
    expect(firstHash).not.toContain(password);
    expect(firstHash).not.toBe(secondHash);
    expect(await argon2.verify(firstHash, password)).toBe(true);
    expect(await argon2.verify(firstHash, 'WrongPassword1')).toBe(false);
  });
});
