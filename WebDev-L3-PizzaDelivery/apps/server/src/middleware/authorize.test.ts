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

import type { Permission } from '../shared/security/authorization.js';
import { ACCESS_TOKEN_COOKIE } from '../modules/identity/security/cookies.js';
import { signAccessToken } from '../modules/identity/security/tokens.js';
import { authenticate } from './authenticate.js';
import { authorize, authorizeRoles } from './authorize.js';
import { errorHandler } from './error-handler.js';

const USER_ID = '507f1f77bcf86cd799439011';
const SESSION_ID = '507f1f77bcf86cd799439012';
const FAMILY_ID = 'family-1';

const permissionRoutes: ReadonlyArray<{ permission: Permission; path: string }> = [
  { permission: 'Products.Read', path: '/permission/products-read' },
  { permission: 'Products.Create', path: '/permission/products-create' },
  { permission: 'Products.Update', path: '/permission/products-update' },
  { permission: 'Products.Delete', path: '/permission/products-delete' },
  { permission: 'Orders.Create', path: '/permission/orders-create' },
  { permission: 'Orders.ReadOwn', path: '/permission/orders-read-own' },
  { permission: 'Orders.ReadAll', path: '/permission/orders-read-all' },
  { permission: 'Orders.Manage', path: '/permission/orders-manage' },
  { permission: 'Inventory.Read', path: '/permission/inventory-read' },
  { permission: 'Inventory.Manage', path: '/permission/inventory-manage' },
  { permission: 'Recipe.Read', path: '/permission/recipe-read' },
  { permission: 'Recipe.Manage', path: '/permission/recipe-manage' },
  { permission: 'Dashboard.Access', path: '/permission/dashboard-access' }
];

const approvedMatrix: ReadonlyArray<{
  permission: Permission;
  customer: number;
  admin: number;
}> = [
  { permission: 'Products.Read', customer: 200, admin: 200 },
  { permission: 'Products.Create', customer: 403, admin: 200 },
  { permission: 'Products.Update', customer: 403, admin: 200 },
  { permission: 'Products.Delete', customer: 403, admin: 200 },
  { permission: 'Orders.Create', customer: 200, admin: 403 },
  { permission: 'Orders.ReadOwn', customer: 200, admin: 403 },
  { permission: 'Orders.ReadAll', customer: 403, admin: 200 },
  { permission: 'Orders.Manage', customer: 403, admin: 200 },
  { permission: 'Inventory.Read', customer: 403, admin: 200 },
  { permission: 'Inventory.Manage', customer: 403, admin: 200 },
  { permission: 'Recipe.Read', customer: 403, admin: 200 },
  { permission: 'Recipe.Manage', customer: 403, admin: 200 },
  { permission: 'Dashboard.Access', customer: 403, admin: 200 }
];

function accessToken(overrides: { role?: 'customer' | 'admin'; fam?: string } = {}): string {
  return signAccessToken({
    sub: USER_ID,
    role: overrides.role ?? 'customer',
    sid: SESSION_ID,
    fam: overrides.fam ?? FAMILY_ID
  });
}

function activeUser(role: unknown = 'customer') {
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

const app = express();
app.use(express.json());
for (const route of permissionRoutes) {
  app.get(route.path, authenticate, authorize(route.permission), (_req, res) => {
    res.status(200).json({ success: true, message: 'ok', data: null });
  });
}
app.get('/admin-role', authenticate, authorizeRoles('admin'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: null });
});
app.get('/no-authentication', authorize('Products.Read'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: null });
});
app.post('/permission-check-body', authenticate, authorize('Products.Create'), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: null });
});
// Deliberately pass a value that is not an approved permission at runtime.
const invalidPermission = 'Orders.Read' as Permission;
app.get('/invalid-permission', authenticate, authorize(invalidPermission), (_req, res) => {
  res.status(200).json({ success: true, message: 'ok', data: null });
});
app.use(errorHandler);

function getWithAccessToken(path: string, role: 'customer' | 'admin' = 'customer') {
  return request(app).get(path).set('Cookie', `${ACCESS_TOKEN_COOKIE}=${accessToken({ role })}`);
}

beforeEach(() => {
  mocks.findUserById.mockReset();
  mocks.findSessionById.mockReset();
  mocks.findUserById.mockResolvedValue(activeUser());
  mocks.findSessionById.mockResolvedValue(activeSession());
});

describe('permission authorization middleware', () => {
  it('rejects anonymous requests to permission-protected routes with 401', async () => {
    for (const route of permissionRoutes) {
      const response = await request(app).get(route.path);
      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        success: false,
        message: 'Authentication required',
        data: { code: 'UNAUTHENTICATED' }
      });
    }

    const roleResponse = await request(app).get('/admin-role');
    expect(roleResponse.status).toBe(401);
    expect(roleResponse.body.data).toEqual({ code: 'UNAUTHENTICATED' });
  });

  it('returns 401 when authorization middleware runs without an authentication context', async () => {
    const response = await request(app).get('/no-authentication');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      success: false,
      message: 'Authentication required',
      data: { code: 'UNAUTHENTICATED' }
    });
  });

  it('enforces the approved customer and admin permission matrix on every route', async () => {
    for (const entry of approvedMatrix) {
      const route = permissionRoutes.find((item) => item.permission === entry.permission)!;

      mocks.findUserById.mockResolvedValue(activeUser('customer'));
      const customerResponse = await getWithAccessToken(route.path, 'customer');
      expect(customerResponse.status, `customer ${entry.permission}`).toBe(entry.customer);

      mocks.findUserById.mockResolvedValue(activeUser('admin'));
      const adminResponse = await getWithAccessToken(route.path, 'admin');
      expect(adminResponse.status, `admin ${entry.permission}`).toBe(entry.admin);
    }
  });

  it('returns the standard forbidden envelope for authenticated but unauthorized roles', async () => {
    mocks.findUserById.mockResolvedValue(activeUser('customer'));

    const response = await getWithAccessToken('/permission/products-create', 'customer');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      success: false,
      message: 'Forbidden',
      data: { code: 'FORBIDDEN' }
    });
  });

  it('uses the persisted account role rather than token claims for permission and role checks', async () => {
    // Token claims admin, but the persisted account is a customer.
    mocks.findUserById.mockResolvedValue(activeUser('customer'));
    const forgedTokenResponse = await getWithAccessToken('/permission/products-create', 'admin');
    expect(forgedTokenResponse.status).toBe(403);

    const forgedRoleResponse = await getWithAccessToken('/admin-role', 'admin');
    expect(forgedRoleResponse.status).toBe(403);

    // Token claims customer, but the persisted account is an admin.
    mocks.findUserById.mockResolvedValue(activeUser('admin'));
    const revokedAdminResponse = await getWithAccessToken('/permission/products-create', 'customer');
    expect(revokedAdminResponse.status).toBe(200);
  });

  it('ignores client-supplied role hints in query parameters, headers, and body', async () => {
    mocks.findUserById.mockResolvedValue(activeUser('customer'));

    const response = await request(app)
      .post('/permission-check-body?role=admin')
      .set('Cookie', `${ACCESS_TOKEN_COOKIE}=${accessToken({ role: 'customer' })}`)
      .set('X-Role', 'admin')
      .send({ role: 'admin', permissions: ['Products.Create'] });

    expect(response.status).toBe(403);
    expect(response.body.data).toEqual({ code: 'FORBIDDEN' });
  });

  it('denies access when the persisted role is not an approved role', async () => {
    mocks.findUserById.mockResolvedValue(activeUser('superadmin'));

    for (const route of permissionRoutes) {
      const response = await getWithAccessToken(route.path, 'admin');
      expect(response.status, `unknown role ${route.permission}`).toBe(403);
    }

    const roleResponse = await getWithAccessToken('/admin-role', 'admin');
    expect(roleResponse.status).toBe(403);
  });

  it('denies access for an unapproved permission value even for an admin', async () => {
    mocks.findUserById.mockResolvedValue(activeUser('admin'));

    const response = await getWithAccessToken('/invalid-permission', 'admin');

    expect(response.status).toBe(403);
    expect(response.body.data).toEqual({ code: 'FORBIDDEN' });
  });

  it('rejects suspended, unverified, and revoked-session accounts before permission checks', async () => {
    mocks.findUserById.mockResolvedValue({ ...activeUser('admin'), status: 'suspended' });
    expect((await getWithAccessToken('/permission/products-create', 'admin')).status).toBe(401);

    mocks.findUserById.mockResolvedValue({ ...activeUser('admin'), emailVerified: false });
    expect((await getWithAccessToken('/permission/products-create', 'admin')).status).toBe(401);

    mocks.findUserById.mockResolvedValue(activeUser('admin'));
    mocks.findSessionById.mockResolvedValue(activeSession({ revokedAt: new Date() }));
    expect((await getWithAccessToken('/permission/products-create', 'admin')).status).toBe(401);
  });
});
