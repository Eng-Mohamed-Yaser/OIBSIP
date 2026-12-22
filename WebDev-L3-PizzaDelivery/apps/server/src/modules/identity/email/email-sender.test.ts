import { describe, expect, it, vi } from 'vitest';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';
import {
  buildPasswordResetUrl,
  buildVerificationUrl,
  createEmailSender,
  unconfiguredEmailSender
} from './email-sender.js';

describe('email sender boundary', () => {
  it('builds a verification URL with the token as an encoded query parameter', () => {
    const url = new URL(buildVerificationUrl('token+/=value'));

    expect(url.origin + url.pathname).toBe('http://localhost:5173/verify-email');
    expect(url.searchParams.get('token')).toBe('token+/=value');
  });

  it('builds a password reset URL with the token as an encoded query parameter', () => {
    const url = new URL(buildPasswordResetUrl('reset+/=value'));

    expect(url.origin + url.pathname).toBe('http://localhost:5173/reset-password');
    expect(url.searchParams.get('token')).toBe('reset+/=value');
  });

  it('reports missing provider configuration for password reset without logging the raw token', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    const rawToken = 'raw-reset-token-should-never-be-logged';

    await expect(
      unconfiguredEmailSender.sendPasswordResetEmail({
        to: 'sara@example.com',
        firstName: 'Sara',
        resetToken: rawToken,
        expiresInMinutes: 20
      })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'EMAIL_DELIVERY_NOT_CONFIGURED'
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(rawToken);
  });

  it('reports missing provider configuration without logging the raw token', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    const rawToken = 'raw-verification-token-should-never-be-logged';

    await expect(
      unconfiguredEmailSender.sendVerificationEmail({
        to: 'sara@example.com',
        firstName: 'Sara',
        verificationToken: rawToken
      })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'EMAIL_DELIVERY_NOT_CONFIGURED'
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(rawToken);
  });

  it('returns the unconfigured adapter until an approved provider is configured', () => {
    expect(createEmailSender()).toBe(unconfiguredEmailSender);
    expect(unconfiguredEmailSender.isConfigured()).toBe(false);
    expect(new AppError(503, 'x', 'EMAIL_DELIVERY_NOT_CONFIGURED').statusCode).toBe(503);
  });
});
