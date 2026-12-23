import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';
import {
  createResendTransport,
  EmailTransportError,
  type EmailTransport
} from '../../email/resend.client.js';

export interface VerificationEmailMessage {
  to: string;
  firstName: string;
  verificationToken: string;
}

export interface PasswordResetEmailMessage {
  to: string;
  firstName: string;
  resetToken: string;
  expiresInMinutes: number;
}

export interface EmailSender {
  isConfigured(): boolean;
  sendVerificationEmail(message: VerificationEmailMessage): Promise<void>;
  sendPasswordResetEmail(message: PasswordResetEmailMessage): Promise<void>;
}

export function buildVerificationUrl(verificationToken: string): string {
  const url = new URL(env.EMAIL_VERIFICATION_URL);
  url.searchParams.set('token', verificationToken);
  return url.toString();
}

export function buildPasswordResetUrl(resetToken: string): string {
  const url = new URL(env.PASSWORD_RESET_URL);
  url.searchParams.set('token', resetToken);
  return url.toString();
}

function unconfiguredDeliveryError(): AppError {
  logger.warn({ errorCode: 'EMAIL_DELIVERY_NOT_CONFIGURED' }, 'Email delivery provider is not configured');
  return new AppError(503, 'Email delivery is not configured', 'EMAIL_DELIVERY_NOT_CONFIGURED');
}

// Provider-neutral unconfigured fallback. When EMAIL_PROVIDER=resend with credentials is set,
// createEmailSender returns the Resend adapter; otherwise this fails explicitly instead of
// pretending a message was delivered.
export const unconfiguredEmailSender: EmailSender = {
  isConfigured(): boolean {
    return false;
  },
  async sendVerificationEmail(): Promise<void> {
    throw unconfiguredDeliveryError();
  },
  async sendPasswordResetEmail(): Promise<void> {
    throw unconfiguredDeliveryError();
  }
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function mapTransportFailure(error: unknown): AppError {
  const errorCode = error instanceof EmailTransportError ? error.code : 'EMAIL_DELIVERY_FAILED';
  logger.error({ errorCode }, 'Email delivery failed');
  return new AppError(503, 'Email delivery failed', 'EMAIL_DELIVERY_FAILED');
}

// Resend-backed implementation of the existing synchronous EmailSender boundary. Authentication
// flows remain synchronous and keep their existing token persistence/rollback behavior (C12).
export function createResendEmailSender(
  transport: EmailTransport,
  from: string = env.EMAIL_FROM ?? ''
): EmailSender {
  if (from.trim().length === 0) {
    throw new RangeError('EMAIL_FROM is required for the Resend email sender');
  }

  const send = async (message: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<void> => {
    try {
      await transport.send({ from, ...message });
    } catch (error) {
      throw mapTransportFailure(error);
    }
  };

  return {
    isConfigured(): boolean {
      return true;
    },
    async sendVerificationEmail(message: VerificationEmailMessage): Promise<void> {
      const url = buildVerificationUrl(message.verificationToken);
      const firstName = escapeHtml(message.firstName);
      await send({
        to: message.to,
        subject: 'Verify your email address',
        html:
          `<p>Hello ${firstName},</p>` +
          `<p>Please verify your email address by opening this link:</p>` +
          `<p><a href="${escapeHtml(url)}">Verify email</a></p>`,
        text: `Hello ${message.firstName},\n\nVerify your email address by opening this link:\n${url}\n`
      });
    },
    async sendPasswordResetEmail(message: PasswordResetEmailMessage): Promise<void> {
      const url = buildPasswordResetUrl(message.resetToken);
      const firstName = escapeHtml(message.firstName);
      await send({
        to: message.to,
        subject: 'Reset your password',
        html:
          `<p>Hello ${firstName},</p>` +
          `<p>Use this link to reset your password. It expires in ${message.expiresInMinutes} minutes:</p>` +
          `<p><a href="${escapeHtml(url)}">Reset password</a></p>`,
        text:
          `Hello ${message.firstName},\n\nUse this link to reset your password. ` +
          `It expires in ${message.expiresInMinutes} minutes:\n${url}\n`
      });
    }
  };
}

export function createEmailSender(): EmailSender {
  if (env.EMAIL_PROVIDER === 'resend' && env.RESEND_API_KEY && env.EMAIL_FROM) {
    return createResendEmailSender(
      createResendTransport({
        apiKey: env.RESEND_API_KEY,
        timeoutMs: env.EMAIL_HTTP_TIMEOUT_MS
      }),
      env.EMAIL_FROM
    );
  }
  return unconfiguredEmailSender;
}
