import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@oibsip/shared-types';
import { env } from '../../../config/env.js';

// Opaque refresh tokens carry 256 bits of cryptographically secure randomness. Only the SHA-256
// hash is persisted; the raw token is sent to the client exclusively in an HttpOnly cookie.
const REFRESH_TOKEN_BYTES = 32;

export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  sid: string;
  fam: string;
}

const JWT_ISSUER = 'oibsip-api';
const JWT_AUDIENCE = 'oibsip-client';

export function generateRefreshToken(): string {
  return randomBytes(REFRESH_TOKEN_BYTES).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateSessionFamilyId(): string {
  return randomUUID();
}

export function accessTokenTtlMs(): number {
  return env.JWT_ACCESS_TTL_MINUTES * 60_000;
}

export function refreshTokenTtlMs(): number {
  return env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60_000;
}

export function signAccessToken(claims: AccessTokenClaims): string {
  const options: jwt.SignOptions = {
    algorithm: 'HS256',
    subject: claims.sub,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL_MINUTES * 60
  };
  return jwt.sign({ role: claims.role, sid: claims.sid, fam: claims.fam }, env.JWT_ACCESS_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenClaims | null {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE
    });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const { sub, role, sid, fam } = decoded as Record<string, unknown>;
    if (
      typeof sub !== 'string' ||
      (role !== 'customer' && role !== 'admin') ||
      typeof sid !== 'string' ||
      typeof fam !== 'string' ||
      sub.length === 0 ||
      sid.length === 0 ||
      fam.length === 0
    ) {
      return null;
    }
    return { sub, role, sid, fam };
  } catch {
    return null;
  }
}
