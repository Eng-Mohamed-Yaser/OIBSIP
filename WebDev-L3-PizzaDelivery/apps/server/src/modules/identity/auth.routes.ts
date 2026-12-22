import { Router, type Request } from 'express';
import type { ZodType } from 'zod';
import { validate } from '../../middleware/validate.js';
import { authenticate, getRequestAuth } from '../../middleware/authenticate.js';
import {
  authRateLimiter,
  authenticatedRateLimiter,
  loginRateLimiter
} from '../../middleware/rate-limit.js';
import { AppError } from '../../shared/errors/app-error.js';
import {
  clearAuthCookies,
  readAccessTokenCookie,
  readRefreshTokenCookie,
  setAuthCookies
} from './security/cookies.js';
import {
  loginRequestSchema,
  registerRequestSchema,
  verifyEmailRequestSchema,
  type LoginBody,
  type RegisterBody,
  type VerifyEmailBody
} from './validators/auth.schemas.js';
import type { AuthService } from './services/auth.service.js';

interface RequestWithValidatedBody {
  validated?: { body?: unknown };
}

function validatedBody<T>(req: Request, schema: ZodType<T>): T {
  // The validate middleware has already parsed the request; re-parse only to obtain a typed value
  // without asserting away runtime validation.
  const validated = (req as Request & RequestWithValidatedBody).validated;
  return schema.parse(validated?.body);
}

function truncateMetadata(value: string | undefined, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length === 0) return undefined;
  return normalized.slice(0, maxLength);
}

function requestMetadata(req: Request): { userAgent?: string; ipAddress?: string } {
  const userAgent = truncateMetadata(req.get('user-agent'), 512);
  const ipAddress = truncateMetadata(req.ip, 64);
  return {
    ...(userAgent === undefined ? {} : { userAgent }),
    ...(ipAddress === undefined ? {} : { ipAddress })
  };
}

export function createAuthRouter(authService: AuthService): Router {
  const router = Router();

  router.post('/register', authRateLimiter, validate(registerRequestSchema), async (req, res) => {
    const body = validatedBody<RegisterBody>(req, registerRequestSchema.shape.body);
    const result = await authService.register(body);
    res.status(202).json({
      success: true,
      message: 'Registration request received.',
      data: result
    });
  });

  router.post(
    '/verify-email',
    authRateLimiter,
    validate(verifyEmailRequestSchema),
    async (req, res) => {
      const body = validatedBody<VerifyEmailBody>(req, verifyEmailRequestSchema.shape.body);
      const result = await authService.verifyEmail(body);
      res.status(200).json({
        success: true,
        message: 'Email verified successfully',
        data: result
      });
    }
  );

  router.post('/login', loginRateLimiter, validate(loginRequestSchema), async (req, res) => {
    const body = validatedBody<LoginBody>(req, loginRequestSchema.shape.body);
    const result = await authService.login({ ...body, ...requestMetadata(req) });
    setAuthCookies(res, result.tokens);
    // Tokens are delivered only through HttpOnly cookies and never included in the response body.
    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: { user: result.user }
    });
  });

  router.post('/refresh', async (req, res) => {
    const refreshToken = readRefreshTokenCookie(req);

    if (!refreshToken) {
      clearAuthCookies(res);
      throw new AppError(401, 'Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
    }

    try {
      const result = await authService.refresh({ refreshToken, ...requestMetadata(req) });
      setAuthCookies(res, result.tokens);
      res.status(200).json({
        success: true,
        message: 'Session refreshed',
        data: { user: result.user }
      });
    } catch (error) {
      clearAuthCookies(res);
      throw error;
    }
  });

  router.post('/logout', async (req, res) => {
    const refreshToken = readRefreshTokenCookie(req);
    const accessToken = readAccessTokenCookie(req);
    const result = await authService.logout({ refreshToken, accessToken });
    clearAuthCookies(res);
    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
      data: result
    });
  });

  router.get('/me', authenticate, authenticatedRateLimiter, async (req, res) => {
    const auth = getRequestAuth(req);
    if (!auth) {
      throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
    }
    const user = await authService.getCurrentUser(auth.userId);
    res.status(200).json({
      success: true,
      message: 'Current session',
      data: { user }
    });
  });

  return router;
}
