import type { Request, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { getRequestAuth } from './authenticate.js';

function rateLimitHandler(_req: Request, res: Response): void {
  res.status(429).json({
    success: false,
    message: 'Too many requests. Please try again later.',
    data: { code: 'RATE_LIMITED' }
  });
}

export const apiRateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rateLimitHandler
});

// Stricter limit for sensitive public authentication operations such as registration and
// verification.
export const authRateLimiter = rateLimit({
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rateLimitHandler
});

// Dedicated limit for credential submission: 10 requests per minute per IP by default.
export const loginRateLimiter = rateLimit({
  windowMs: env.LOGIN_RATE_LIMIT_WINDOW_MS,
  limit: env.LOGIN_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rateLimitHandler
});

// Authenticated-user limit keyed by the authenticated account id rather than the network address.
export const authenticatedRateLimiter = rateLimit({
  windowMs: env.AUTHENTICATED_RATE_LIMIT_WINDOW_MS,
  limit: env.AUTHENTICATED_RATE_LIMIT_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: rateLimitHandler,
  keyGenerator: (req: Request): string => {
    const auth = getRequestAuth(req);
    return auth ? `user:${auth.userId}` : `anonymous:${ipKeyGenerator(req.ip ?? 'unknown')}`;
  }
});
