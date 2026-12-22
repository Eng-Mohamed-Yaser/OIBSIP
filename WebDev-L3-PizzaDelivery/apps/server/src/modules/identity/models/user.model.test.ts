import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { userSchema, UserModel, type UserDocument } from './user.model.js';

function validUserInput(): Record<string, unknown> {
  return {
    firstName: '  Sara ',
    lastName: ' Ali  ',
    email: '  Sara.Ali@Example.COM ',
    passwordHash: '$argon2id$test-hash'
  };
}

async function validationErrorsOf(doc: UserDocument): Promise<mongoose.Error.ValidationError | null> {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) return error;
    throw error;
  }
}

describe('User model validation', () => {
  it('validates a minimal customer document and applies approved defaults', async () => {
    const user = new UserModel(validUserInput());

    expect(await validationErrorsOf(user)).toBeNull();
    expect(user.firstName).toBe('Sara');
    expect(user.lastName).toBe('Ali');
    expect(user.email).toBe('sara.ali@example.com');
    expect(user.role).toBe('customer');
    expect(user.status).toBe('pending');
    expect(user.emailVerified).toBe(false);
    expect(user.preferredLanguage).toBe('en');
    expect(user.preferredTheme).toBe('light');
  });

  it('requires identity, credential, and name fields', async () => {
    const error = await validationErrorsOf(new UserModel({}));

    expect(error).not.toBeNull();
    expect(Object.keys(error?.errors ?? {}).sort()).toEqual(
      ['email', 'firstName', 'lastName', 'passwordHash'].sort()
    );
  });

  it('rejects whitespace-only names and invalid email addresses', async () => {
    const error = await validationErrorsOf(
      new UserModel({
        ...validUserInput(),
        firstName: '   ',
        email: 'not-an-email'
      })
    );

    expect(error?.errors.firstName).toBeDefined();
    expect(error?.errors.email).toBeDefined();
  });

  it('rejects values outside the approved enums', async () => {
    const error = await validationErrorsOf(
      new UserModel({
        ...validUserInput(),
        role: 'superadmin',
        status: 'deleted',
        preferredLanguage: 'fr',
        preferredTheme: 'blue'
      })
    );

    expect(error?.errors.role).toBeDefined();
    expect(error?.errors.status).toBeDefined();
    expect(error?.errors.preferredLanguage).toBeDefined();
    expect(error?.errors.preferredTheme).toBeDefined();
  });

  it('rejects unknown fields instead of silently persisting them', () => {
    const input = { ...validUserInput(), isAdmin: true };
    expect(() => new UserModel(input)).toThrow();
  });

  it('excludes sensitive fields from ordinary selection and serialization', () => {
    expect(userSchema.path('passwordHash')?.options.select).toBe(false);
    expect(userSchema.path('emailVerificationTokenHash')?.options.select).toBe(false);
    expect(userSchema.path('passwordResetTokenHash')?.options.select).toBe(false);

    const user = new UserModel({
      ...validUserInput(),
      emailVerificationTokenHash: 'verify-hash',
      passwordResetTokenHash: 'reset-hash'
    });
    const json = user.toJSON();

    expect(json).not.toHaveProperty('passwordHash');
    expect(json).not.toHaveProperty('emailVerificationTokenHash');
    expect(json).not.toHaveProperty('passwordResetTokenHash');
  });

  it('defines the approved indexes', () => {
    const indexes = userSchema.indexes();
    const emailIndex = indexes.find(([fields]) => Object.keys(fields).length === 1 && fields.email === 1);
    const roleStatusIndex = indexes.find(
      ([fields]) => fields.role === 1 && fields.status === 1 && Object.keys(fields).length === 2
    );
    const verificationIndex = indexes.find(([fields]) => fields.emailVerificationTokenHash === 1);
    const resetIndex = indexes.find(([fields]) => fields.passwordResetTokenHash === 1);

    expect(emailIndex?.[1].unique).toBe(true);
    expect(roleStatusIndex).toBeDefined();
    expect(verificationIndex?.[1].unique).toBe(true);
    expect(verificationIndex?.[1].partialFilterExpression).toEqual({
      emailVerificationTokenHash: { $type: 'string' }
    });
    expect(resetIndex?.[1].unique).toBe(true);
    expect(resetIndex?.[1].partialFilterExpression).toEqual({
      passwordResetTokenHash: { $type: 'string' }
    });
  });
});
