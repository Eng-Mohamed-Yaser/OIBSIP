import type { Request, Response, CookieOptions } from 'express';
import { env } from '../../../config/env.js';
import { accessTokenTtlMs, refreshTokenTtlMs } from './tokens.js';

export const ACCESS_TOKEN_COOKIE = 'oibsip_access_token';
export const REFRESH_TOKEN_COOKIE = 'oibsip_refresh_token';
export const REFRESH_TOKEN_COOKIE_PATH = `${env.API_PREFIX}/auth`;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    // Secure cookies require HTTPS. Production deployments terminate TLS; local development and
    // tests run over plain HTTP so the flag is disabled there only.
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict'
  };
}

export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const separatorIndex = part.indexOf('=');
    if (separatorIndex === -1) continue;
    const key = part.slice(0, separatorIndex).trim();
    if (key !== name) continue;
    const rawValue = part.slice(separatorIndex + 1).trim();
    if (rawValue.length === 0) return undefined;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return undefined;
}

export function readRefreshTokenCookie(req: Request): string | undefined {
  return readCookie(req.headers.cookie, REFRESH_TOKEN_COOKIE);
}

export function readAccessTokenCookie(req: Request): string | undefined {
  return readCookie(req.headers.cookie, ACCESS_TOKEN_COOKIE);
}

export function setAuthCookies(res: Response, tokens: IssuedTokens): void {
  const base = baseCookieOptions();
  // The refresh cookie is scoped to the authentication routes so it is not sent with ordinary
  // API requests. The access cookie is scoped to the API base path.
  res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, {
    ...base,
    path: env.API_PREFIX,
    maxAge: accessTokenTtlMs()
  });
  res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, {
    ...base,
    path: REFRESH_TOKEN_COOKIE_PATH,
    maxAge: refreshTokenTtlMs()
  });
}

export function clearAuthCookies(res: Response): void {
  const base = baseCookieOptions();
  res.clearCookie(ACCESS_TOKEN_COOKIE, { ...base, path: env.API_PREFIX });
  res.clearCookie(REFRESH_TOKEN_COOKIE, { ...base, path: REFRESH_TOKEN_COOKIE_PATH });
}
