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

// Deliberately generic so registration responses do not reveal account existence or delivery outcome.
export interface RegisterResult {
  status: 'accepted';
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
      // Fail consistently before account lookup or creation so provider availability does not
      // become an observable difference between new and existing email addresses.
      if (!dependencies.emailSender.isConfigured()) {
        logger.warn({ errorCode: 'EMAIL_DELIVERY_NOT_CONFIGURED' }, 'Email delivery provider is not configured');
        throw new AppError(503, 'Email delivery is not configured', 'EMAIL_DELIVERY_NOT_CONFIGURED');
      }

      const currentTime = now();
      const verificationToken = generateVerificationToken();
      const verificationTokenHash = hashVerificationToken(verificationToken);
      const emailVerificationExpiresAt = new Date(
        currentTime.getTime() + env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES * 60_000
      );
      // Hashing is performed for every valid attempt, including duplicates, to avoid an obvious
      // early-return timing difference.
      const passwordHash = await dependencies.passwordHasher.hash(input.password);

      let user;
      try {
        user = await userRepository.createCustomer({
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          passwordHash,
          emailVerificationTokenHash: verificationTokenHash,
          emailVerificationExpiresAt,
          ...(input.preferredLanguage === undefined ? {} : { preferredLanguage: input.preferredLanguage }),
          ...(input.preferredTheme === undefined ? {} : { preferredTheme: input.preferredTheme })
        });
      } catch (error) {
        // Internal duplicate detection is preserved; externally the response is identical to a
        // newly accepted registration so account existence is not disclosed. Only pending,
        // unverified accounts are eligible; active and suspended accounts are never modified.
        if (error instanceof AppError && error.code === 'EMAIL_ALREADY_EXISTS') {
          const recoveryTarget = await userRepository.findPendingVerificationRecoveryTargetByEmail(
            input.email
          );

          if (!recoveryTarget) {
            return { status: 'accepted' };
          }

          try {
            // Send before storing the replacement so a failed delivery leaves the previously
            // delivered token untouched and usable. A failed request never writes token state and
            // therefore cannot overwrite or restore over a newer successful rotation.
            await dependencies.emailSender.sendVerificationEmail({
              to: recoveryTarget.email,
              firstName: recoveryTarget.firstName,
              verificationToken
            });
          } catch (deliveryError) {
            logger.error(
              { userId: recoveryTarget.userId.toString(), errorCode: errorCodeOf(deliveryError) },
              'Verification email recovery delivery failed; pending account remains eligible for retry'
            );

            return { status: 'accepted' };
          }

          // Persist the replacement only after its email was delivered. The conditional update
          // still requires a pending, unverified account, so concurrent verification or suspension
          // prevents token writes. Concurrent successful recoveries each write only a delivered
          // token; the last completed update is current and invalidates earlier tokens per the
          // single-token policy.
          await userRepository.rotatePendingVerificationTokenByEmail(
            recoveryTarget.email,
            verificationTokenHash,
            emailVerificationExpiresAt
          );

          return { status: 'accepted' };
        }
        throw error;
      }

      try {
        await dependencies.emailSender.sendVerificationEmail({
          to: user.email,
          firstName: user.firstName,
          verificationToken
        });
      } catch (error) {
        // Recovery uses the existing compensating delete because no configured retry worker exists.
        // The failure is logged internally and the caller receives the same neutral response as a
        // successful or duplicate registration, so delivery outcome and account existence are not exposed.
        const errorCode = errorCodeOf(error);
        const userId = user._id.toString();

        try {
          const deleted = await userRepository.deletePendingUnverifiedUser(user._id, verificationTokenHash);
          if (deleted) {
            logger.error(
              { userId, errorCode },
              'Verification email delivery failed; pending registration rolled back'
            );
          } else {
            logger.error(
              { userId, errorCode },
              'Verification email delivery failed; pending registration cleanup returned false'
            );
          }
        } catch (cleanupError) {
          logger.error(
            {
              userId,
              errorCode,
              errorName: cleanupError instanceof Error ? cleanupError.name : 'UnknownError'
            },
            'Verification email delivery failed; pending registration cleanup threw an error'
          );
        }

        return { status: 'accepted' };
      }

      return { status: 'accepted' };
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
