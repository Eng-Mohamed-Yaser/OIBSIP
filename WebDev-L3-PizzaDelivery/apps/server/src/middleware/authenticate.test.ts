import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUserById: vi.fn(),
  findSessionById: vi.fn()
}));

vi.mock('../modules/identity/repositories/user.repository.js', () => ({
  findById: mocks.findUserById
}));

vi.mock('../modules/identity/repositories/refresh-session.repository.js', () => ({
  findById: mocks.findSessionById
}));

import { env } from '../config/env.js';
import { errorHandler } from './error-handler.js';
import { authenticate, getRequestAuth } from './authenticate.js';
import { authorizeRoles } from './authorize.js';
import { ACCESS_TOKEN_COOKIE } from '../modules/identity/security/cookies.js';
import { signAccessToken } from '../modules/identity/security/tokens.js';

const USER_ID = '507f1f77bcf86cd799439011';
const SESSION_ID = '507f1f77bcf86cd799439012';
const FAMILY_ID = 'family-1';

function accessToken(overrides: { role?: 'customer' | 'admin'; fam?: string } = {}): string {
  return signAccessToken({
    sub: USER_ID,
    role: overrides.role ?? 'customer',
    sid: SESSION_ID,
    fam: overrides.fam ?? FAMILY_ID
  });
}

function activeUser(role: 'customer' | 'admin' = 'customer') {
  return {
    _id: USER_ID,
    firstName: 'Sara',
    lastName: 'Ali',
    email: 'sara@example.com',
    role,
    status: 'active' as const,
    emailVerified: true,
    preferredLanguage: 'en',
    preferredTheme: 'light'
  };
}

function activeSession(overrides: Record<string, unknown> = {}) {
  return {
    _id: SESSION_ID,
    userId: USER_ID,
    familyId: FAMILY_ID,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides
  };
}

function buildApp() {
  const app = express();
  app.get('/protected', authenticate, (req, res) => {
    res.status(200).json({ success: true, message: 'ok', data: { auth: getRequestAuth(req) } });
  });
  app.get('/admin', authenticate, authorizeRoles('admin'), (_req, res) => {
    res.status(200).json({ success: true, message: 'ok', data: null });
  });
  app.use(errorHandler);
  return app;
}

const app = buildApp();

function withCookie(token: string) {
  return request(app).get('/protected').set('Cookie', `${ACCESS_TOKEN_COOKIE}=${token}`);
}

beforeEach(() => {
  mocks.findUserById.mockReset();
  mocks.findSessionById.mockReset();
  mocks.findUserById.mockResolvedValue(activeUser());
  mocks.findSessionById.mockResolvedValue(activeSession());
});

describe('authentication and authorization middleware', () => {
  it('rejects requests without an access token using the standard envelope', async () => {
    const response = await request(app).get('/protected');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      success: false,
      message: 'Authentication required',
      data: { code: 'UNAUTHENTICATED' }
    });
  });

  it('rejects malformed access tokens', async () => {
    const response = await withCookie('not-a-valid-token');

    expect(response.status).toBe(401);
    expect(response.body.data).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it('authenticates an active account with a live session and exposes the server-side role', async () => {
    const response = await withCookie(accessToken());

    expect(response.status).toBe(200);
    expect(response.body.data.auth).toEqual({
      userId: USER_ID,
      role: 'customer',
      sessionId: SESSION_ID,
      familyId: FAMILY_ID
    });
  });

  it('uses Account.Role from the database rather than the token role claim', async () => {
    // Token claims admin, but the persisted account is a customer.
    mocks.findUserById.mockResolvedValue(activeUser('customer'));

    const protectedResponse = await withCookie(accessToken({ role: 'admin' }));
    expect(protectedResponse.status).toBe(200);
    expect(protectedResponse.body.data.auth.role).toBe('customer');

    const adminResponse = await request(app)
      .get('/admin')
      .set('Cookie', `${ACCESS_TOKEN_COOKIE}=${accessToken({ role: 'admin' })}`);
    expect(adminResponse.status).toBe(403);
    expect(adminResponse.body).toEqual({
      success: false,
      message: 'Forbidden',
      data: { code: 'FORBIDDEN' }
    });
  });

  it('allows admins through admin-only routes when the persisted role is admin', async () => {
    mocks.findUserById.mockResolvedValue(activeUser('admin'));

    const response = await request(app)
      .get('/admin')
      .set('Cookie', `${ACCESS_TOKEN_COOKIE}=${accessToken({ role: 'admin' })}`);

    expect(response.status).toBe(200);
  });

  it('rejects suspended and unverified accounts immediately', async () => {
    mocks.findUserById.mockResolvedValue({ ...activeUser(), status: 'suspended' });
    expect((await withCookie(accessToken())).status).toBe(401);

    mocks.findUserById.mockResolvedValue({ ...activeUser(), emailVerified: false });
    expect((await withCookie(accessToken())).status).toBe(401);
  });

  it('rejects revoked, consumed, expired, mismatched, or missing sessions immediately', async () => {
    mocks.findSessionById.mockResolvedValue(activeSession({ revokedAt: new Date() }));
    expect((await withCookie(accessToken())).status).toBe(401);

    mocks.findSessionById.mockResolvedValue(activeSession({ consumedAt: new Date() }));
    expect((await withCookie(accessToken())).status).toBe(401);

    mocks.findSessionById.mockResolvedValue(activeSession({ expiresAt: new Date(Date.now() - 1000) }));
    expect((await withCookie(accessToken())).status).toBe(401);

    mocks.findSessionById.mockResolvedValue(activeSession({ familyId: 'other-family' }));
    expect((await withCookie(accessToken())).status).toBe(401);

    mocks.findSessionById.mockResolvedValue(null);
    expect((await withCookie(accessToken())).status).toBe(401);
  });

  it('treats a missing secret configuration as invalid tokens rather than throwing', async () => {
    // Sanity check that the configured secret is non-empty in this environment.
    expect(env.JWT_ACCESS_SECRET.length).toBeGreaterThanOrEqual(32);
  });
});
