import mongoose, { Types } from 'mongoose';
import { env } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { AppError } from '../../../shared/errors/app-error.js';
import type { Language, PublicUser, Theme } from '../types/identity.types.js';
import type { EmailSender } from '../email/email-sender.js';
import * as refreshSessionRepository from '../repositories/refresh-session.repository.js';
import * as userRepository from '../repositories/user.repository.js';
import { DUMMY_PASSWORD_HASH, type PasswordHasher } from '../security/password.js';
import {
  IP_ADDRESS_MAX_LENGTH,
  USER_AGENT_MAX_LENGTH,
  truncateMetadata
} from '../security/metadata.js';
import {
  generateRefreshToken,
  generateSessionFamilyId,
  hashRefreshToken,
  refreshTokenTtlMs,
  signAccessToken,
  verifyAccessToken
} from '../security/tokens.js';
import {
  generateVerificationToken,
  hashVerificationToken
} from '../security/verification-token.js';
import type { UserDocument } from '../models/user.model.js';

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

export interface ForgotPasswordInput {
  email: string;
}

// Deliberately generic so password-reset request responses do not reveal account existence,
// eligibility, or delivery outcome.
export interface ForgotPasswordResult {
  status: 'accepted';
}

export interface ResetPasswordInput {
  token: string;
  password: string;
}

export interface ResetPasswordResult {
  status: 'password_reset';
}

export interface LoginInput {
  email: string;
  password: string;
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export interface RefreshInput {
  refreshToken: string;
  userAgent?: string | undefined;
  ipAddress?: string | undefined;
}

export interface LogoutInput {
  refreshToken?: string | undefined;
  accessToken?: string | undefined;
}

// Internal marker used to abort the rotation transaction when the presented session was
// consumed or revoked concurrently. It must never escape the service.
class RefreshConsumeConflictError extends Error {
  constructor() {
    super('Refresh session could not be consumed');
    this.name = 'RefreshConsumeConflictError';
  }
}

// Internal marker used to abort the reset transaction when the presented token is invalid,
// expired, already consumed, or the account is no longer eligible. It must never escape the service.
class PasswordResetTokenConflictError extends Error {
  constructor() {
    super('Password reset token could not be consumed');
    this.name = 'PasswordResetTokenConflictError';
  }
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

export interface LoginResult {
  user: PublicUser;
  tokens: IssuedTokens;
}

export interface LogoutResult {
  status: 'logged_out';
}

export interface AuthServiceDependencies {
  emailSender: EmailSender;
  passwordHasher: PasswordHasher;
  now?: () => Date;
}

export interface AuthService {
  register(input: RegisterInput): Promise<RegisterResult>;
  verifyEmail(input: VerifyEmailInput): Promise<VerifyEmailResult>;
  requestPasswordReset(input: ForgotPasswordInput): Promise<ForgotPasswordResult>;
  resetPassword(input: ResetPasswordInput): Promise<ResetPasswordResult>;
  login(input: LoginInput): Promise<LoginResult>;
  refresh(input: RefreshInput): Promise<LoginResult>;
  logout(input: LogoutInput): Promise<LogoutResult>;
  getCurrentUser(userId: string): Promise<PublicUser>;
}

// Deliberately identical for unknown email, wrong password, unverified, and suspended accounts so
// login responses cannot be used to enumerate accounts.
function invalidCredentialsError(): AppError {
  return new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
}

function invalidRefreshTokenError(): AppError {
  return new AppError(401, 'Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
}

function invalidResetTokenError(): AppError {
  return new AppError(400, 'Invalid or expired password reset token', 'INVALID_RESET_TOKEN');
}

function toPublicUser(user: UserDocument): PublicUser {
  return {
    id: user._id.toString(),
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerified,
    preferredLanguage: user.preferredLanguage,
    preferredTheme: user.preferredTheme
  };
}

function isEligibleForSession(user: UserDocument): boolean {
  return user.status === 'active' && user.emailVerified;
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
          const recoveryUserId = recoveryTarget.userId.toString();
          try {
            const rotated = await userRepository.rotatePendingVerificationTokenByEmail(
              recoveryTarget.email,
              verificationTokenHash,
              emailVerificationExpiresAt
            );

            if (!rotated) {
              logger.warn(
                { userId: recoveryUserId, reason: 'ROTATION_NOT_APPLIED' },
                'Verification email recovery delivered but token rotation did not apply; account remains eligible for retry'
              );
            }
          } catch (rotationError) {
            logger.error(
              {
                userId: recoveryUserId,
                reason: 'ROTATION_FAILED',
                errorName: rotationError instanceof Error ? rotationError.name : 'UnknownError'
              },
              'Verification email recovery delivered but token rotation failed; account remains eligible for retry'
            );
          }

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
    },

    async requestPasswordReset(input: ForgotPasswordInput): Promise<ForgotPasswordResult> {
      // Fail consistently before account lookup so provider availability does not become an
      // observable difference between existing and non-existing email addresses.
      if (!dependencies.emailSender.isConfigured()) {
        logger.warn({ errorCode: 'EMAIL_DELIVERY_NOT_CONFIGURED' }, 'Email delivery provider is not configured');
        throw new AppError(503, 'Email delivery is not configured', 'EMAIL_DELIVERY_NOT_CONFIGURED');
      }

      const target = await userRepository.findPasswordResetTargetByEmail(input.email);

      // Unknown and ineligible accounts receive the same neutral outcome, and no token is
      // generated or persisted for them.
      if (!target) {
        return { status: 'accepted' };
      }

      const currentTime = now();
      const resetToken = generateVerificationToken();
      const resetTokenHash = hashVerificationToken(resetToken);
      const expiresInMinutes = env.PASSWORD_RESET_TOKEN_TTL_MINUTES;
      const passwordResetExpiresAt = new Date(currentTime.getTime() + expiresInMinutes * 60_000);

      try {
        // Send before storing the replacement so a failed delivery leaves any previously
        // delivered token untouched and usable.
        await dependencies.emailSender.sendPasswordResetEmail({
          to: target.email,
          firstName: target.firstName,
          resetToken,
          expiresInMinutes
        });
      } catch (deliveryError) {
        logger.error(
          { userId: target.userId.toString(), errorCode: errorCodeOf(deliveryError) },
          'Password reset email delivery failed; any previously delivered reset token remains unchanged'
        );

        return { status: 'accepted' };
      }

      // Persist the replacement only after its email was delivered. The conditional update still
      // requires an active, verified account, so concurrent suspension prevents token writes.
      // Concurrent successful requests each write only a delivered token; the last completed
      // update is current and invalidates earlier tokens per the single-token policy.
      const targetUserId = target.userId.toString();
      try {
        const rotated = await userRepository.rotatePasswordResetTokenByEmail(
          target.email,
          resetTokenHash,
          passwordResetExpiresAt
        );

        if (!rotated) {
          logger.warn(
            { userId: targetUserId, reason: 'ROTATION_NOT_APPLIED' },
            'Password reset email delivered but token rotation did not apply'
          );
        }
      } catch (rotationError) {
        logger.error(
          {
            userId: targetUserId,
            reason: 'ROTATION_FAILED',
            errorName: rotationError instanceof Error ? rotationError.name : 'UnknownError'
          },
          'Password reset email delivered but token rotation failed'
        );
      }

      return { status: 'accepted' };
    },

    async resetPassword(input: ResetPasswordInput): Promise<ResetPasswordResult> {
      const tokenHash = hashVerificationToken(input.token.trim());
      // Hashing happens before the transaction so the expensive work does not hold a database
      // session open.
      const passwordHash = await dependencies.passwordHasher.hash(input.password);
      const currentTime = now();

      // Token consumption, password update, and revocation of every existing refresh session
      // commit atomically. If the token is invalid or already consumed, the transaction rolls
      // back and no session revocation or password change survives.
      const mongoSession = await mongoose.startSession();
      try {
        await mongoSession.withTransaction(async () => {
          const updatedUser = await userRepository.consumePasswordResetTokenAndUpdatePassword(
            tokenHash,
            passwordHash,
            currentTime,
            { session: mongoSession }
          );

          if (!updatedUser) {
            throw new PasswordResetTokenConflictError();
          }

          await refreshSessionRepository.revokeAllForUser(
            updatedUser._id,
            {
              revokedAt: currentTime,
              revocationReason: 'password_changed'
            },
            { session: mongoSession }
          );
        });
      } catch (error) {
        if (error instanceof PasswordResetTokenConflictError) {
          throw invalidResetTokenError();
        }

        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'Password reset transaction failed and was rolled back'
        );
        throw error;
      } finally {
        await mongoSession.endSession();
      }

      return { status: 'password_reset' };
    },

    async login(input: LoginInput): Promise<LoginResult> {
      const user = await userRepository.findByEmail(input.email, { includeSensitiveFields: true });

      if (!user) {
        // Equalize work for unknown accounts: verify against a fixed dummy hash before failing.
        await dependencies.passwordHasher.verify(DUMMY_PASSWORD_HASH, input.password);
        throw invalidCredentialsError();
      }

      const passwordMatches = await dependencies.passwordHasher.verify(
        user.passwordHash,
        input.password
      );

      if (!passwordMatches || !isEligibleForSession(user)) {
        throw invalidCredentialsError();
      }

      const currentTime = now();
      const familyId = generateSessionFamilyId();
      const sessionId = new Types.ObjectId();
      const refreshToken = generateRefreshToken();

      const userAgent = truncateMetadata(input.userAgent, USER_AGENT_MAX_LENGTH);
      const ipAddress = truncateMetadata(input.ipAddress, IP_ADDRESS_MAX_LENGTH);

      await refreshSessionRepository.create({
        sessionId,
        userId: user._id,
        tokenHash: hashRefreshToken(refreshToken),
        familyId,
        expiresAt: new Date(currentTime.getTime() + refreshTokenTtlMs()),
        ...(userAgent === undefined ? {} : { userAgent }),
        ...(ipAddress === undefined ? {} : { ipAddress })
      });

      await userRepository.updateLastLogin(user._id, currentTime);

      const accessToken = signAccessToken({
        sub: user._id.toString(),
        role: user.role,
        sid: sessionId.toString(),
        fam: familyId
      });

      return {
        user: toPublicUser(user),
        tokens: { accessToken, refreshToken }
      };
    },

    async refresh(input: RefreshInput): Promise<LoginResult> {
      const currentTime = now();
      const session = await refreshSessionRepository.findByTokenHash(
        hashRefreshToken(input.refreshToken)
      );

      if (!session || session.revokedAt) {
        throw invalidRefreshTokenError();
      }

      // A consumed refresh token presented again is a replay. Revoke the entire rotation family
      // so any tokens derived from it stop working immediately.
      if (session.consumedAt) {
        await refreshSessionRepository.revokeFamily(session.familyId, {
          revokedAt: currentTime,
          revocationReason: 'reuse_detected'
        });
        throw invalidRefreshTokenError();
      }

      if (session.expiresAt.getTime() <= currentTime.getTime()) {
        throw invalidRefreshTokenError();
      }

      const user = await userRepository.findById(session.userId);

      if (!user || !isEligibleForSession(user)) {
        await refreshSessionRepository.revokeFamily(session.familyId, {
          revokedAt: currentTime,
          revocationReason: 'admin_action'
        });
        throw invalidRefreshTokenError();
      }

      const userAgent = truncateMetadata(input.userAgent, USER_AGENT_MAX_LENGTH);
      const ipAddress = truncateMetadata(input.ipAddress, IP_ADDRESS_MAX_LENGTH);
      let newSessionId = new Types.ObjectId();
      let newRefreshToken = generateRefreshToken();

      // Replacement creation, consumption of the presented session, and last-used tracking are
      // committed atomically. If the consume loses a concurrent race (or any step fails), the
      // transaction rolls back so no orphan replacement session survives.
      const mongoSession = await mongoose.startSession();
      try {
        await mongoSession.withTransaction(async () => {
          newSessionId = new Types.ObjectId();
          newRefreshToken = generateRefreshToken();

          await refreshSessionRepository.create(
            {
              sessionId: newSessionId,
              userId: session.userId,
              tokenHash: hashRefreshToken(newRefreshToken),
              familyId: session.familyId,
              expiresAt: new Date(currentTime.getTime() + refreshTokenTtlMs()),
              ...(userAgent === undefined ? {} : { userAgent }),
              ...(ipAddress === undefined ? {} : { ipAddress })
            },
            { session: mongoSession }
          );

          const consumed = await refreshSessionRepository.markConsumed(
            session._id,
            {
              consumedAt: currentTime,
              replacedBySessionId: newSessionId
            },
            { session: mongoSession }
          );

          if (!consumed) {
            throw new RefreshConsumeConflictError();
          }

          await refreshSessionRepository.touchLastUsed(session._id, currentTime, {
            session: mongoSession
          });
        });
      } catch (error) {
        if (error instanceof RefreshConsumeConflictError) {
          // A concurrent refresh consumed or revoked the session first. The transaction has
          // already rolled back the replacement; revoke the family outside the transaction.
          await refreshSessionRepository.revokeFamily(session.familyId, {
            revokedAt: currentTime,
            revocationReason: 'reuse_detected'
          });
          throw invalidRefreshTokenError();
        }

        logger.error(
          { errorName: error instanceof Error ? error.name : 'UnknownError' },
          'Refresh session rotation failed and was rolled back'
        );
        throw error;
      } finally {
        await mongoSession.endSession();
      }

      const accessToken = signAccessToken({
        sub: user._id.toString(),
        role: user.role,
        sid: newSessionId.toString(),
        fam: session.familyId
      });

      return {
        user: toPublicUser(user),
        tokens: { accessToken, refreshToken: newRefreshToken }
      };
    },

    async logout(input: LogoutInput): Promise<LogoutResult> {
      const currentTime = now();
      let revoked = false;

      if (input.refreshToken) {
        const session = await refreshSessionRepository.findByTokenHash(
          hashRefreshToken(input.refreshToken)
        );

        if (session && !session.revokedAt) {
          // Revoking the session immediately invalidates access tokens bound to it as well.
          await refreshSessionRepository.revokeSession(session._id, {
            revokedAt: currentTime,
            revocationReason: 'logout'
          });
          revoked = true;
        }
      }

      if (!revoked && input.accessToken) {
        const claims = verifyAccessToken(input.accessToken);
        if (claims) {
          const session = await refreshSessionRepository.findById(claims.sid);
          if (
            session &&
            !session.revokedAt &&
            session.familyId === claims.fam &&
            session.userId.toString() === claims.sub
          ) {
            await refreshSessionRepository.revokeSession(session._id, {
              revokedAt: currentTime,
              revocationReason: 'logout'
            });
          }
        }
      }

      return { status: 'logged_out' };
    },

    async getCurrentUser(userId: string): Promise<PublicUser> {
      const user = await userRepository.findById(userId);

      if (!user || !isEligibleForSession(user)) {
        throw new AppError(401, 'Authentication required', 'UNAUTHENTICATED');
      }

      return toPublicUser(user);
    }
  };
}
