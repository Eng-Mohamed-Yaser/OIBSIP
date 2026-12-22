import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { env } from '../../../config/env.js';
import {
  generateRefreshToken,
  generateSessionFamilyId,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken
} from './tokens.js';

describe('refresh token security helpers', () => {
  it('generates unique, URL-safe 256-bit refresh tokens', () => {
    const first = generateRefreshToken();
    const second = generateRefreshToken();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes refresh tokens with SHA-256 as lowercase hex', () => {
    const token = 'refresh-token-value';
    const hash = hashRefreshToken(token);

    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    expect(hashRefreshToken(token)).toBe(hash);
  });

  it('generates unique session family identifiers', () => {
    expect(generateSessionFamilyId()).not.toBe(generateSessionFamilyId());
  });
});

describe('access token JWTs', () => {
  const claims = {
    sub: '507f1f77bcf86cd799439011',
    role: 'customer' as const,
    sid: '507f1f77bcf86cd799439012',
    fam: 'family-id'
  };

  it('signs and verifies the expected claims', () => {
    const token = signAccessToken(claims);
    expect(token.split('.')).toHaveLength(3);
    expect(verifyAccessToken(token)).toEqual(claims);
  });

  it('rejects tampered, wrongly signed, and foreign tokens', () => {
    const token = signAccessToken(claims);
    const tampered = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
    const wrongSecret = jwt.sign(
      { role: claims.role, sid: claims.sid, fam: claims.fam },
      'another-secret-that-is-at-least-32-characters-long',
      { algorithm: 'HS256', subject: claims.sub, issuer: 'oibsip-api', audience: 'oibsip-client' }
    );

    expect(verifyAccessToken(tampered)).toBeNull();
    expect(verifyAccessToken(wrongSecret)).toBeNull();
    expect(verifyAccessToken('not-a-jwt')).toBeNull();
  });

  it('rejects expired tokens', () => {
    const expired = jwt.sign(
      { role: claims.role, sid: claims.sid, fam: claims.fam },
      env.JWT_ACCESS_SECRET,
      {
        algorithm: 'HS256',
        subject: claims.sub,
        issuer: 'oibsip-api',
        audience: 'oibsip-client',
        expiresIn: -10
      }
    );

    expect(verifyAccessToken(expired)).toBeNull();
  });

  it('rejects tokens with an unexpected role claim', () => {
    const invalidRole = jwt.sign(
      { role: 'owner', sid: claims.sid, fam: claims.fam },
      env.JWT_ACCESS_SECRET,
      {
        algorithm: 'HS256',
        subject: claims.sub,
        issuer: 'oibsip-api',
        audience: 'oibsip-client',
        expiresIn: 60
      }
    );

    expect(verifyAccessToken(invalidRole)).toBeNull();
  });
});
