import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeRoles } from '../../middleware/authorize.js';
import { errorHandler } from '../../middleware/error-handler.js';
import { notFoundHandler } from '../../middleware/not-found.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import { createAuthRouter } from './auth.routes.js';
import { unconfiguredEmailSender } from './email/email-sender.js';
import { RefreshSessionModel } from './models/refresh-session.model.js';
import { UserModel } from './models/user.model.js';
import { argon2PasswordHasher } from './security/password.js';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from './security/cookies.js';
import { createAuthService } from './services/auth.service.js';

const PASSWORD = 'Pizza1234';

const authService = createAuthService({
  emailSender: unconfiguredEmailSender,
  passwordHasher: argon2PasswordHasher
});

// Real identity routes plus representative test-only protected routes that exercise the same
// authenticate/authorize middleware that production modules must use.
const app = express();
app.use(express.json());
app.use('/api/v1/auth', createAuthRouter(authService));
app.get('/test/inventory-manage', authenticate, authorize('Inventory.Manage'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: { allowed: true } });
});
app.get('/test/orders-create', authenticate, authorize('Orders.Create'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: { allowed: true } });
});
app.get('/test/admin-role', authenticate, authorizeRoles('admin'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: { allowed: true } });
});
app.use(notFoundHandler);
app.use(errorHandler);

let passwordHash = '';

function setCookiesOf(response: request.Response): string[] {
  const header = response.headers['set-cookie'] as string | string[] | undefined;
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [header];
}

function cookiePair(response: request.Response, name: string): string {
  const entry = setCookiesOf(response).find((cookie) => cookie.startsWith(`${name}=`));
  expect(entry, `${name} cookie`).toBeDefined();
  return entry!.split(';')[0]!;
}

async function createAccount(
  email: string,
  overrides: {
    role?: 'customer' | 'admin';
    status?: 'pending' | 'active' | 'suspended';
    emailVerified?: boolean;
    firstName?: string;
  } = {}
) {
  return UserModel.create({
    firstName: overrides.firstName ?? 'Sara',
    lastName: 'Ali',
    email,
    passwordHash,
    role: overrides.role ?? 'customer',
    status: overrides.status ?? 'active',
    emailVerified: overrides.emailVerified ?? true
  });
}

async function login(email: string): Promise<request.Response> {
  return request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
}

function asCookie(pair: string) {
  return { Cookie: pair };
}

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
  await RefreshSessionModel.init();
  passwordHash = await argon2PasswordHasher.hash(PASSWORD);
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  await RefreshSessionModel.deleteMany({});
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('authorization integration', () => {
  it('binds the authenticated profile response to the server-side session identity only', async () => {
    const customerA = await createAccount('customer-a@example.com', { firstName: 'Amina' });
    const customerB = await createAccount('customer-b@example.com', { firstName: 'Bilal' });

    const loginA = await login('customer-a@example.com');
    const loginB = await login('customer-b@example.com');
    const accessA = cookiePair(loginA, ACCESS_TOKEN_COOKIE);
    const accessB = cookiePair(loginB, ACCESS_TOKEN_COOKIE);

    const responseA = await request(app)
      .get('/api/v1/auth/me')
      .query({ userId: customerB._id.toString(), role: 'admin' })
      .set('X-User-Id', customerB._id.toString())
      .set(asCookie(accessA));

    expect(responseA.status).toBe(200);
    expect(responseA.body.data.user.id).toBe(customerA._id.toString());
    expect(responseA.body.data.user.email).toBe('customer-a@example.com');
    expect(responseA.body.data.user.role).toBe('customer');
    expect(JSON.stringify(responseA.body)).not.toContain(customerB._id.toString());
    expect(JSON.stringify(responseA.body)).not.toContain('customer-b@example.com');

    const responseB = await request(app)
      .get('/api/v1/auth/me')
      .query({ userId: customerA._id.toString() })
      .set(asCookie(accessB));

    expect(responseB.status).toBe(200);
    expect(responseB.body.data.user.id).toBe(customerB._id.toString());
    expect(responseB.body.data.user.email).toBe('customer-b@example.com');
  });

  it('enforces permission policies from the persisted account role in real sessions', async () => {
    await createAccount('customer@example.com', { role: 'customer' });
    await createAccount('admin@example.com', { role: 'admin' });

    const customerAccess = cookiePair(await login('customer@example.com'), ACCESS_TOKEN_COOKIE);
    const adminAccess = cookiePair(await login('admin@example.com'), ACCESS_TOKEN_COOKIE);

    const customerAdminAttempt = await request(app)
      .get('/test/inventory-manage')
      .query({ role: 'admin' })
      .set('X-Role', 'admin')
      .set(asCookie(customerAccess));
    expect(customerAdminAttempt.status).toBe(403);
    expect(customerAdminAttempt.body).toEqual({
      success: false,
      message: 'Forbidden',
      data: { code: 'FORBIDDEN' }
    });

    expect((await request(app).get('/test/inventory-manage').set(asCookie(adminAccess))).status).toBe(200);
    expect((await request(app).get('/test/admin-role').set(asCookie(adminAccess))).status).toBe(200);
    expect((await request(app).get('/test/admin-role').set(asCookie(customerAccess))).status).toBe(403);

    // Admin does not receive the customer-only Orders.Create permission.
    expect((await request(app).get('/test/orders-create').set(asCookie(customerAccess))).status).toBe(200);
    expect((await request(app).get('/test/orders-create').set(asCookie(adminAccess))).status).toBe(403);

    // Anonymous access is rejected before permission checks.
    const anonymous = await request(app).get('/test/inventory-manage');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.data).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it('does not grant access to an account whose persisted role is not an approved role', async () => {
    await UserModel.collection.insertOne({
      firstName: 'Mallory',
      lastName: 'Root',
      email: 'mallory@example.com',
      passwordHash,
      role: 'superadmin',
      status: 'active',
      emailVerified: true,
      preferredLanguage: 'en',
      preferredTheme: 'light',
      createdAt: new Date(),
      updatedAt: new Date()
    });

    const loginResponse = await login('mallory@example.com');
    expect(loginResponse.status).toBe(200);
    const access = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE);

    // Access tokens carrying an unapproved role are rejected during authentication, so the
    // request never reaches the authorization check. The centralized policy also denies unknown
    // roles directly (covered by the authorization policy and middleware unit tests).
    const permissionResponse = await request(app).get('/test/inventory-manage').set(asCookie(access));
    expect(permissionResponse.status).toBe(401);
    expect(permissionResponse.body.data).toEqual({ code: 'UNAUTHENTICATED' });

    const roleResponse = await request(app).get('/test/admin-role').set(asCookie(access));
    expect(roleResponse.status).toBe(401);
    expect(roleResponse.body.data).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it('blocks a previously issued session immediately after logout or suspension', async () => {
    const user = await createAccount('sara@example.com');
    const loginResponse = await login('sara@example.com');
    const access = cookiePair(loginResponse, ACCESS_TOKEN_COOKIE);
    const refresh = cookiePair(loginResponse, REFRESH_TOKEN_COOKIE);

    expect((await request(app).get('/test/orders-create').set(asCookie(access))).status).toBe(200);

    const logoutResponse = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${access}; ${refresh}`);
    expect(logoutResponse.status).toBe(200);

    expect((await request(app).get('/test/orders-create').set(asCookie(access))).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(asCookie(access))).status).toBe(401);

    const secondLogin = await login('sara@example.com');
    const secondAccess = cookiePair(secondLogin, ACCESS_TOKEN_COOKIE);
    expect((await request(app).get('/test/orders-create').set(asCookie(secondAccess))).status).toBe(200);

    await UserModel.updateOne({ _id: user._id }, { $set: { status: 'suspended' } });

    expect((await request(app).get('/test/orders-create').set(asCookie(secondAccess))).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(asCookie(secondAccess))).status).toBe(401);
  });

  it('does not expose authorization through alternate methods or unregistered administrative paths', async () => {
    await createAccount('sara@example.com');
    const access = cookiePair(await login('sara@example.com'), ACCESS_TOKEN_COOKIE);

    const alternateMethod = await request(app)
      .post('/api/v1/auth/me')
      .set(asCookie(access))
      .send({ role: 'admin' });
    expect(alternateMethod.status).toBe(404);
    expect(alternateMethod.body.success).toBe(false);

    const unregisteredAdminPath = await request(app)
      .get('/api/v1/admin/orders')
      .set(asCookie(access));
    expect(unregisteredAdminPath.status).toBe(404);
    expect(unregisteredAdminPath.body.success).toBe(false);
  });
});
