import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { AccountStatus, UserRole } from '@oibsip/shared-types';
import {
  ACCOUNT_STATUSES,
  LANGUAGES,
  THEMES,
  USER_ROLES,
  type Language,
  type Theme
} from '../types/identity.types.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Fields that must never appear in ordinary queries or JSON/object serialization.
const SENSITIVE_USER_FIELDS = [
  'passwordHash',
  'emailVerificationTokenHash',
  'passwordResetTokenHash'
] as const;

function redactSensitiveFields(_doc: unknown, ret: Record<string, unknown>): void {
  for (const field of SENSITIVE_USER_FIELDS) {
    delete ret[field];
  }
}

const userSchema = new Schema(
  {
    firstName: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    lastName: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: [EMAIL_PATTERN, 'Invalid email address']
    },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, required: true, default: 'customer' },
    status: { type: String, enum: ACCOUNT_STATUSES, required: true, default: 'pending' },
    emailVerified: { type: Boolean, required: true, default: false },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date },
    preferredLanguage: { type: String, enum: LANGUAGES, required: true, default: 'en' },
    preferredTheme: { type: String, enum: THEMES, required: true, default: 'light' },
    lastLoginAt: { type: Date }
  },
  {
    timestamps: true,
    collection: 'users',
    versionKey: false,
    strict: 'throw',
    toJSON: { transform: redactSensitiveFields },
    toObject: { transform: redactSensitiveFields }
  }
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ role: 1, status: 1 });
// Hashed tokens are single-use credentials; unique partial indexes prevent collisions
// while allowing documents that do not currently hold a token.
userSchema.index(
  { emailVerificationTokenHash: 1 },
  { unique: true, partialFilterExpression: { emailVerificationTokenHash: { $type: 'string' } } }
);
userSchema.index(
  { passwordResetTokenHash: 1 },
  { unique: true, partialFilterExpression: { passwordResetTokenHash: { $type: 'string' } } }
);

export interface User {
  _id: Types.ObjectId;
  firstName: string;
  lastName: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: Date;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;
  preferredLanguage: Language;
  preferredTheme: Theme;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<User>;
export const UserModel = model<User>('User', userSchema);
export { userSchema };
