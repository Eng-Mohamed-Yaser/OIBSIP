import argon2 from 'argon2';
import { env } from '../../../config/env.js';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
}

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: env.PASSWORD_HASH_MEMORY_COST,
  timeCost: env.PASSWORD_HASH_TIME_COST,
  parallelism: env.PASSWORD_HASH_PARALLELISM
} as const;

// A valid Argon2id hash (64 MiB, 3 iterations, 1 lane) for a value that is never a real password.
// Verification against it equalizes work for unknown-email login attempts so response timing does
// not disclose whether an account exists.
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$RG0ypROZulEQbvKhXeeIxQ$41MIqOY18lO8j0gse9Xa7+NbWhaBaZ4O/mhsbs26Bew';

export const argon2PasswordHasher: PasswordHasher = {
  hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  },

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(passwordHash, password);
    } catch {
      // Malformed or unsupported hashes are treated as a failed match rather than an error.
      return false;
    }
  }
};
