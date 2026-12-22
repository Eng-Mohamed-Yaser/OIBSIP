import type { UserRole } from '@oibsip/shared-types';

// Approved permission identifiers from docs/requirements/requirement.md section 6.3 and
// docs/architecture/system-architecture.txt section 7.3. Do not add permissions without
// an approved requirement update.
export const PERMISSIONS = [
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
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const PERMISSION_SET: ReadonlySet<string> = new Set(PERMISSIONS);

// Approved role-to-permission matrix. The customer and admin columns of requirement.md
// section 6.3 are transcribed exactly; roles are not hierarchical, so admin does not inherit
// customer permissions such as Orders.Create.
export const ROLE_PERMISSIONS: Readonly<Record<UserRole, readonly Permission[]>> = {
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
};

export function isUserRole(value: unknown): value is UserRole {
  return value === 'customer' || value === 'admin';
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && PERMISSION_SET.has(value);
}

export function getRolePermissions(role: unknown): readonly Permission[] {
  if (!isUserRole(role)) return [];
  return ROLE_PERMISSIONS[role];
}

// Deny by default: unknown roles, unknown permissions, and malformed values never grant access.
export function hasPermission(role: unknown, permission: unknown): boolean {
  if (!isUserRole(role) || !isPermission(permission)) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

// Ownership checks compare the trusted authenticated account id (from the database-backed auth
// context) with the persisted owner id. Client-supplied owner/user identifiers must never be used.
export function isResourceOwner(
  authenticatedUserId: unknown,
  resourceOwnerId: unknown
): boolean {
  if (typeof authenticatedUserId !== 'string' || authenticatedUserId.length === 0) return false;
  return typeof resourceOwnerId === 'string' && resourceOwnerId.length > 0 && authenticatedUserId === resourceOwnerId;
}
