import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { UserModel, type UserDocument } from '../models/user.model.js';
import type { Language, Theme } from '../types/identity.types.js';
import { isDuplicateKeyError } from './mongo-errors.js';

// Deliberately excludes role and account state: callers cannot request elevated accounts.
export interface CustomerCreationInput {
  firstName: string;
  lastName: string;
  email: string;
  passwordHash: string;
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: Date;
  preferredLanguage?: Language;
  preferredTheme?: Theme;
}

export type CreateCustomerInput = CustomerCreationInput;

export interface SensitiveFieldOptions {
  includeSensitiveFields?: boolean;
}

export interface WriteOptions {
  session?: ClientSession;
}

const SENSITIVE_FIELD_PROJECTION = '+passwordHash +emailVerificationTokenHash +passwordResetTokenHash';

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

// The only supported account creation path. Role and account state are fixed internally and are
// never read from caller input, so arbitrary roles cannot be assigned through this repository.
// Administrative provisioning requires a separately approved, protected workflow.
export async function createCustomer(
  input: CustomerCreationInput,
  options: WriteOptions = {}
): Promise<UserDocument> {
  const document = {
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    passwordHash: input.passwordHash,
    role: 'customer' as const,
    status: 'pending' as const,
    emailVerified: false,
    ...(input.emailVerificationTokenHash === undefined
      ? {}
      : { emailVerificationTokenHash: input.emailVerificationTokenHash }),
    ...(input.emailVerificationExpiresAt === undefined
      ? {}
      : { emailVerificationExpiresAt: input.emailVerificationExpiresAt }),
    ...(input.preferredLanguage === undefined ? {} : { preferredLanguage: input.preferredLanguage }),
    ...(input.preferredTheme === undefined ? {} : { preferredTheme: input.preferredTheme })
  };

  try {
    const [user] = await UserModel.create([document], options.session ? { session: options.session } : {});
    if (!user) throw new Error('User creation returned no document');
    return user;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Email is already registered', 'EMAIL_ALREADY_EXISTS');
    }
    throw error;
  }
}

export async function findByEmail(
  email: string,
  options: SensitiveFieldOptions = {}
): Promise<UserDocument | null> {
  let query = UserModel.findOne({ email: normalizeEmail(email) });
  if (options.includeSensitiveFields) {
    query = query.select(SENSITIVE_FIELD_PROJECTION);
  }
  return query.exec();
}

export async function findById(
  userId: string | Types.ObjectId,
  options: SensitiveFieldOptions = {}
): Promise<UserDocument | null> {
  if (typeof userId === 'string' && !isObjectIdString(userId)) return null;

  let query = UserModel.findById(userId);
  if (options.includeSensitiveFields) {
    query = query.select(SENSITIVE_FIELD_PROJECTION);
  }
  return query.exec();
}

export async function existsByEmail(email: string): Promise<boolean> {
  const result = await UserModel.exists({ email: normalizeEmail(email) });
  return result !== null;
}

export async function updateLastLogin(
  userId: string | Types.ObjectId,
  lastLoginAt: Date = new Date()
): Promise<UserDocument | null> {
  if (typeof userId === 'string' && !isObjectIdString(userId)) return null;
  return UserModel.findByIdAndUpdate(
    userId,
    { $set: { lastLoginAt } },
    { new: true, runValidators: true }
  ).exec();
}

// Atomic single-use consumption: only one caller can match an unexpired token on a pending,
// unverified account. Suspended and already-active accounts are never matched or reactivated.
export async function verifyEmailByTokenHash(
  tokenHash: string,
  now: Date = new Date()
): Promise<UserDocument | null> {
  if (tokenHash.length === 0) return null;

  return UserModel.findOneAndUpdate(
    {
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: now },
      emailVerified: false,
      status: 'pending'
    },
    {
      $set: { emailVerified: true, status: 'active' },
      $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 }
    },
    { returnDocument: 'after', runValidators: true }
  ).exec();
}

export interface PendingVerificationRecoveryTarget {
  userId: Types.ObjectId;
  email: string;
  firstName: string;
}

// Looks up a recovery target before sending a replacement email. No token state is changed by
// this read, so active and suspended accounts are never candidates and the existing token remains
// usable until a replacement is actually delivered.
export async function findPendingVerificationRecoveryTargetByEmail(
  email: string
): Promise<PendingVerificationRecoveryTarget | null> {
  const user = await UserModel.findOne({
    email: normalizeEmail(email),
    status: 'pending',
    emailVerified: false
  })
    .select('_id email firstName')
    .exec();

  if (!user) return null;

  return {
    userId: user._id,
    email: user.email,
    firstName: user.firstName
  };
}

// Atomically stores a delivered replacement verification credential only for an existing pending,
// unverified account. Active and suspended accounts are never matched, and the previous token
// hash is invalidated in the same single-document update that stores the new hash and expiry.
// This is called only after replacement delivery succeeds, so failed requests never write state.
export async function rotatePendingVerificationTokenByEmail(
  email: string,
  tokenHash: string,
  expiresAt: Date
): Promise<PendingVerificationRecoveryTarget | null> {
  const user = await UserModel.findOneAndUpdate(
    {
      email: normalizeEmail(email),
      status: 'pending',
      emailVerified: false
    },
    {
      $set: {
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: expiresAt
      }
    },
    { returnDocument: 'after', runValidators: true }
  ).exec();

  if (!user) return null;

  return {
    userId: user._id,
    email: user.email,
    firstName: user.firstName
  };
}

// Compensating cleanup for a registration whose verification email could not be delivered.
// The filter ensures only the just-created, still-pending account with that token can be removed.
export async function deletePendingUnverifiedUser(
  userId: string | Types.ObjectId,
  tokenHash: string
): Promise<boolean> {
  if (typeof userId === 'string' && !isObjectIdString(userId)) return false;

  const result = await UserModel.deleteOne({
    _id: userId,
    status: 'pending',
    emailVerified: false,
    emailVerificationTokenHash: tokenHash
  }).exec();
  return result.deletedCount === 1;
}

export interface PasswordResetTarget {
  userId: Types.ObjectId;
  email: string;
  firstName: string;
}

// Looks up a password-reset target without changing token state. Only active, email-verified
// accounts are eligible, so pending and suspended accounts never receive a reset email.
export async function findPasswordResetTargetByEmail(
  email: string
): Promise<PasswordResetTarget | null> {
  const user = await UserModel.findOne({
    email: normalizeEmail(email),
    status: 'active',
    emailVerified: true
  })
    .select('_id email firstName')
    .exec();

  if (!user) return null;

  return {
    userId: user._id,
    email: user.email,
    firstName: user.firstName
  };
}

// Atomically stores a delivered reset credential only for an active, verified account. The
// previous token hash is invalidated in the same single-document update that stores the new hash
// and expiry. Called only after delivery succeeds, so failed requests never write state.
export async function rotatePasswordResetTokenByEmail(
  email: string,
  tokenHash: string,
  expiresAt: Date
): Promise<PasswordResetTarget | null> {
  const user = await UserModel.findOneAndUpdate(
    {
      email: normalizeEmail(email),
      status: 'active',
      emailVerified: true
    },
    {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt
      }
    },
    { returnDocument: 'after', runValidators: true }
  ).exec();

  if (!user) return null;

  return {
    userId: user._id,
    email: user.email,
    firstName: user.firstName
  };
}

// Atomic single-use consumption: only one caller can match an unexpired reset token on an
// active, email-verified account. The reset token fields are cleared in the same update that
// stores the new password hash.
export async function consumePasswordResetTokenAndUpdatePassword(
  tokenHash: string,
  passwordHash: string,
  now: Date = new Date(),
  options: WriteOptions = {}
): Promise<UserDocument | null> {
  if (tokenHash.length === 0) return null;

  return UserModel.findOneAndUpdate(
    {
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: now },
      status: 'active',
      emailVerified: true
    },
    {
      $set: { passwordHash },
      $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 }
    },
    {
      returnDocument: 'after',
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
}
