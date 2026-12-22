import type { RequestHandler } from 'express';
import type { UserRole } from '@oibsip/shared-types';
import { AppError } from '../shared/errors/app-error.js';
import { hasPermission, isUserRole, type Permission } from '../shared/security/authorization.js';
import { getRequestAuth } from './authenticate.js';

// Authorization middleware relies on the auth context established by `authenticate`, which is
// resolved from the persisted account and bound session. It never reads roles or identities
// from request bodies, query parameters, headers, or JWT claims directly.
function unauthenticatedError(): AppError {
  return new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
}

function forbiddenError(): AppError {
  return new AppError(403, 'Forbidden', 'FORBIDDEN');
}

// Explicit role gate for routes whose approved contract names roles directly.
export function authorizeRoles(...allowedRoles: readonly UserRole[]): RequestHandler {
  return (req, _res, next) => {
    const auth = getRequestAuth(req);
    if (!auth) return next(unauthenticatedError());
    if (!isUserRole(auth.role) || !allowedRoles.some((role) => isUserRole(role) && role === auth.role)) {
      return next(forbiddenError());
    }
    return next();
  };
}

// Central permission gate. Every permission-protected endpoint must declare one of the approved
// permission identifiers; the role-to-permission policy is enforced in shared/security/authorization.
export function authorize(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    const auth = getRequestAuth(req);
    if (!auth) return next(unauthenticatedError());
    if (!hasPermission(auth.role, permission)) {
      return next(forbiddenError());
    }
    return next();
  };
}
