import argon2 from 'argon2';
import { env } from '../../../config/env.js';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
}

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: env.PASSWORD_HASH_MEMORY_COST,
  timeCost: env.PASSWORD_HASH_TIME_COST,
  parallelism: env.PASSWORD_HASH_PARALLELISM
} as const;

export const argon2PasswordHasher: PasswordHasher = {
  hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }
};
