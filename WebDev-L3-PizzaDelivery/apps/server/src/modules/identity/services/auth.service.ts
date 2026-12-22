import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';
import type { Language, Theme } from '../types/identity.types.js';
import type { EmailSender } from '../email/email-sender.js';
import * as userRepository from '../repositories/user.repository.js';
import type { PasswordHasher } from '../security/password.js';
import {
  generateVerificationToken,
  hashVerificationToken
} from '../security/verification-token.js';

export interface RegisterInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  preferredLanguage?: Language | undefined;
  preferredTheme?: Theme | undefined;
}

export interface RegisterResult {
  userId: string;
  email: string;
  status: 'pending';
  emailVerified: false;
}

export interface VerifyEmailInput {
  token: string;
}

export interface VerifyEmailResult {
  userId: string;
  status: 'active';
  emailVerified: true;
}

export interface AuthServiceDependencies {
  emailSender: EmailSender;
  passwordHasher: PasswordHasher;
  now?: () => Date;
}

export interface AuthService {
  register(input: RegisterInput): Promise<RegisterResult>;
  verifyEmail(input: VerifyEmailInput): Promise<VerifyEmailResult>;
}

function errorCodeOf(error: unknown): string {
  if (error instanceof AppError) return error.code;
  return 'EMAIL_DELIVERY_FAILED';
}

export function createAuthService(dependencies: AuthServiceDependencies): AuthService {
  const now = dependencies.now ?? (() => new Date());

  return {
    async register(input: RegisterInput): Promise<RegisterResult> {
      const currentTime = now();
      const verificationToken = generateVerificationToken();
      const verificationTokenHash = hashVerificationToken(verificationToken);
      const emailVerificationExpiresAt = new Date(
        currentTime.getTime() + env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES * 60_000
      );
      const passwordHash = await dependencies.passwordHasher.hash(input.password);

      const user = await userRepository.createCustomer({
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        passwordHash,
        emailVerificationTokenHash: verificationTokenHash,
        emailVerificationExpiresAt,
        ...(input.preferredLanguage === undefined ? {} : { preferredLanguage: input.preferredLanguage }),
        ...(input.preferredTheme === undefined ? {} : { preferredTheme: input.preferredTheme })
      });

      try {
        await dependencies.emailSender.sendVerificationEmail({
          to: user.email,
          firstName: user.firstName,
          verificationToken
        });
      } catch (error) {
        try {
          await userRepository.deletePendingUnverifiedUser(user._id, verificationTokenHash);
        } catch (cleanupError) {
          logger.error(
            { userId: user._id.toString(), errorName: cleanupError instanceof Error ? cleanupError.name : 'UnknownError' },
            'Failed to roll back pending registration after email delivery failure'
          );
        }

        const errorCode = errorCodeOf(error);
        logger.error(
          { userId: user._id.toString(), errorCode },
          'Verification email delivery failed; pending registration rolled back'
        );

        if (error instanceof AppError && error.code === 'EMAIL_DELIVERY_NOT_CONFIGURED') {
          throw error;
        }
        throw new AppError(
          503,
          'Unable to send verification email. Please try again later.',
          'EMAIL_DELIVERY_FAILED'
        );
      }

      return {
        userId: user._id.toString(),
        email: user.email,
        status: 'pending',
        emailVerified: false
      };
    },

    async verifyEmail(input: VerifyEmailInput): Promise<VerifyEmailResult> {
      const tokenHash = hashVerificationToken(input.token.trim());
      const verifiedUser = await userRepository.verifyEmailByTokenHash(tokenHash, now());

      if (!verifiedUser) {
        throw new AppError(400, 'Invalid or expired verification token', 'INVALID_VERIFICATION_TOKEN');
      }

      return {
        userId: verifiedUser._id.toString(),
        status: 'active',
        emailVerified: true
      };
    }
  };
}
