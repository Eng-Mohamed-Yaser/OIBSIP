import { describe, expect, it, vi } from 'vitest';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { EmailTransportError, type EmailTransport, type OutboundEmail } from '../../email/resend.client.js';
import {
  buildPasswordResetUrl,
  buildVerificationUrl,
  createEmailSender,
  createResendEmailSender,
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

  it('sends verification emails synchronously through the shared transport without exposing tokens to logs', async () => {
    const sent: OutboundEmail[] = [];
    const transport: EmailTransport = {
      send: async (email) => {
        sent.push(email);
        return { providerMessageId: 'msg_verify' };
      }
    };
    const sender = createResendEmailSender(transport, 'no-reply@example.com');
    expect(sender.isConfigured()).toBe(true);

    await sender.sendVerificationEmail({
      to: 'sara@example.com',
      firstName: 'Sara <script>',
      verificationToken: 'verify-token+/='
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: 'no-reply@example.com',
      to: 'sara@example.com',
      subject: 'Verify your email address'
    });
    expect(sent[0]?.html).toContain('&lt;script&gt;');
    expect(sent[0]?.text).toContain('token=verify-token%2B%2F%3D');
  });

  it('sends password reset emails with the expiry in both HTML and text', async () => {
    const sent: OutboundEmail[] = [];
    const sender = createResendEmailSender(
      {
        send: async (email) => {
          sent.push(email);
          return {};
        }
      },
      'no-reply@example.com'
    );

    await sender.sendPasswordResetEmail({
      to: 'sara@example.com',
      firstName: 'Sara',
      resetToken: 'reset-token',
      expiresInMinutes: 10
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('Reset your password');
    expect(sent[0]?.html).toContain('expires in 10 minutes');
    expect(sent[0]?.text).toContain('expires in 10 minutes');
    expect(sent[0]?.text).toContain('token=reset-token');
  });

  it('maps transport failures to the existing 503 EMAIL_DELIVERY_FAILED contract without logging tokens', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const sender = createResendEmailSender(
      {
        send: async () => {
          throw new EmailTransportError('provider rejected', {
            kind: 'permanent',
            code: 'EMAIL_PROVIDER_REJECTED',
            statusCode: 422
          });
        }
      },
      'no-reply@example.com'
    );
    const rawToken = 'raw-reset-token-must-not-log';

    await expect(
      sender.sendPasswordResetEmail({
        to: 'sara@example.com',
        firstName: 'Sara',
        resetToken: rawToken,
        expiresInMinutes: 20
      })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'EMAIL_DELIVERY_FAILED'
    });

    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(rawToken);
  });

  it('rejects an empty from address for the Resend sender', () => {
    expect(() => createResendEmailSender({ send: async () => ({}) }, '  ')).toThrow(RangeError);
  });
});
