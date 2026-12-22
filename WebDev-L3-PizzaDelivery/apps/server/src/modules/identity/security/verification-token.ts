import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// 256 bits of cryptographically secure randomness, encoded for URL/query transport.
const VERIFICATION_TOKEN_BYTES = 32;

export function generateVerificationToken(): string {
  return randomBytes(VERIFICATION_TOKEN_BYTES).toString('base64url');
}

export function hashVerificationToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

// Constant-time comparison for any direct hash comparison performed outside the database.
export function verificationTokenHashesMatch(firstHash: string, secondHash: string): boolean {
  const first = Buffer.from(firstHash, 'utf8');
  const second = Buffer.from(secondHash, 'utf8');
  if (first.length !== second.length) return false;
  return timingSafeEqual(first, second);
}
