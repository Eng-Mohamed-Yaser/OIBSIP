import { describe, expect, it } from 'vitest';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  getRolePermissions,
  hasPermission,
  isPermission,
  isResourceOwner,
  isUserRole
} from './authorization.js';

describe('centralized authorization policy', () => {
  it('declares exactly the approved permission identifiers', () => {
    expect([...PERMISSIONS]).toEqual([
      'Products.Read',
      'Products.Create',
      'Products.Update',
      'Products.Delete',
      'Orders.Create',
      'Orders.ReadOwn',
      'Orders.ReadAll',
      'Orders.Manage',
      'Inventory.Read',
      'Inventory.Manage',
      'Recipe.Read',
      'Recipe.Manage',
      'Dashboard.Access'
    ]);
  });

  it('matches the approved role-permission matrix exactly', () => {
    expect(ROLE_PERMISSIONS).toEqual({
      customer: ['Products.Read', 'Orders.Create', 'Orders.ReadOwn'],
      admin: [
        'Products.Read',
        'Products.Create',
        'Products.Update',
        'Products.Delete',
        'Orders.ReadAll',
        'Orders.Manage',
        'Inventory.Read',
        'Inventory.Manage',
        'Recipe.Read',
        'Recipe.Manage',
        'Dashboard.Access'
      ]
    });

    // Admin does not inherit customer-only permissions such as Orders.Create or Orders.ReadOwn.
    expect(hasPermission('admin', 'Orders.Create')).toBe(false);
    expect(hasPermission('admin', 'Orders.ReadOwn')).toBe(false);
  });

  it('denies by default for unknown roles, unknown permissions, and malformed values', () => {
    const invalidRoles: unknown[] = [undefined, null, '', 'Admin', 'CUSTOMER', 'superadmin', 1, {}, []];
    for (const role of invalidRoles) {
      expect(isUserRole(role)).toBe(false);
      expect(getRolePermissions(role)).toEqual([]);
      expect(hasPermission(role, 'Products.Read')).toBe(false);
    }

    const invalidPermissions: unknown[] = [
      undefined,
      null,
      '',
      'Orders.Read',
      'orders.read',
      'Products.Read ',
      'Admin.All',
      1,
      {},
      []
    ];
    for (const permission of invalidPermissions) {
      expect(isPermission(permission)).toBe(false);
      expect(hasPermission('admin', permission)).toBe(false);
      expect(hasPermission('customer', permission)).toBe(false);
    }
  });

  it('verifies ownership only against a non-empty authenticated and persisted identifier', () => {
    expect(isResourceOwner('user-a', 'user-a')).toBe(true);
    expect(isResourceOwner('user-a', 'user-b')).toBe(false);
    expect(isResourceOwner('', '')).toBe(false);
    expect(isResourceOwner(undefined, 'user-a')).toBe(false);
    expect(isResourceOwner('user-a', undefined)).toBe(false);
    expect(isResourceOwner('user-a', '')).toBe(false);
  });
});
