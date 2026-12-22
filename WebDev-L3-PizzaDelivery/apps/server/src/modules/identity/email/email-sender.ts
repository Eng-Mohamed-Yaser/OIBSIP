import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';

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

// No email provider is approved or configured yet. This adapter keeps the application boundary
// provider-independent and fails explicitly instead of pretending a message was delivered.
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

export function createEmailSender(): EmailSender {
  // EMAIL_PROVIDER intentionally has only the unconfigured placeholder until a provider is approved.
  if (env.EMAIL_PROVIDER === 'unconfigured') return unconfiguredEmailSender;
  return unconfiguredEmailSender;
}
