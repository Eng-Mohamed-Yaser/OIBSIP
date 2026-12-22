import type { Request, RequestHandler } from 'express';
import type { UserRole } from '@oibsip/shared-types';
import { AppError } from '../shared/errors/app-error.js';
import { readAccessTokenCookie } from '../modules/identity/security/cookies.js';
import { verifyAccessToken } from '../modules/identity/security/tokens.js';
import * as refreshSessionRepository from '../modules/identity/repositories/refresh-session.repository.js';
import * as userRepository from '../modules/identity/repositories/user.repository.js';

export interface AuthContext {
  userId: string;
  role: UserRole;
  sessionId: string;
  familyId: string;
}

interface RequestWithAuth extends Request {
  auth?: AuthContext;
}

export function getRequestAuth(req: Request): AuthContext | undefined {
  return (req as RequestWithAuth).auth;
}

function unauthenticatedError(): AppError {
  return new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
}

// Verifies the access token cookie, then resolves the account and its session from the database.
// Role and account status always come from the persisted account (Account.Role), and revocation
// of the bound refresh session takes effect on the very next request.
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const token = readAccessTokenCookie(req);
    if (!token) throw unauthenticatedError();

    const claims = verifyAccessToken(token);
    if (!claims) throw unauthenticatedError();

    const user = await userRepository.findById(claims.sub);
    if (!user || user.status !== 'active' || !user.emailVerified) {
      throw unauthenticatedError();
    }

    const session = await refreshSessionRepository.findById(claims.sid);
    if (
      !session ||
      session.revokedAt !== undefined ||
      // Rotated sessions are consumed: access tokens tied to the old session stop working
      // immediately instead of remaining valid until JWT expiry.
      session.consumedAt !== undefined ||
      session.familyId !== claims.fam ||
      session.userId.toString() !== user._id.toString() ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw unauthenticatedError();
    }

    const authContext: AuthContext = {
      userId: user._id.toString(),
      role: user.role,
      sessionId: session._id.toString(),
      familyId: session.familyId
    };
    Object.defineProperty(req, 'auth', {
      configurable: true,
      enumerable: false,
      value: authContext
    });

    next();
  } catch (error) {
    next(error);
  }
};

export function authorizeRoles(...allowedRoles: readonly UserRole[]): RequestHandler {
  return (req, _res, next) => {
    const auth = getRequestAuth(req);
    if (!auth) return next(unauthenticatedError());
    if (!allowedRoles.includes(auth.role)) {
      return next(new AppError(403, 'Forbidden', 'FORBIDDEN'));
    }
    return next();
  };
}
