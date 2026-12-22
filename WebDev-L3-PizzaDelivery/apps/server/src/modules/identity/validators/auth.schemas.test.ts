import { describe, expect, it } from 'vitest';
import { loginBodySchema, registerBodySchema, verifyEmailBodySchema } from './auth.schemas.js';

function validRegistration() {
  return {
    firstName: ' Sara ',
    lastName: ' Ali ',
    email: '  Sara@Example.COM ',
    password: 'Pizza1234'
  };
}

describe('identity validation schemas', () => {
  it('normalizes registration names and email and accepts optional preferences', () => {
    const parsed = registerBodySchema.parse({
      ...validRegistration(),
      preferredLanguage: 'ar',
      preferredTheme: 'dark'
    });

    expect(parsed).toEqual({
      firstName: 'Sara',
      lastName: 'Ali',
      email: 'sara@example.com',
      password: 'Pizza1234',
      preferredLanguage: 'ar',
      preferredTheme: 'dark'
    });
  });

  it('normalizes login email and accepts an arbitrary non-empty password', () => {
    const parsed = loginBodySchema.parse({ email: '  Sara@Example.COM ', password: 'x' });

    expect(parsed).toEqual({ email: 'sara@example.com', password: 'x' });
  });

  it('rejects empty credentials and unknown login fields', () => {
    expect(loginBodySchema.safeParse({ email: 'sara@example.com', password: '' }).success).toBe(false);
    expect(loginBodySchema.safeParse({ email: 'not-an-email', password: 'x' }).success).toBe(false);
    expect(
      loginBodySchema.safeParse({ email: 'sara@example.com', password: 'x', role: 'admin' }).success
    ).toBe(false);
  });

  it.each(['role', 'status', 'emailVerified', 'passwordHash', 'emailVerificationTokenHash'])(
    'rejects mass-assignment field %s',
    (field) => {
      const result = registerBodySchema.safeParse({ ...validRegistration(), [field]: 'admin' });

      expect(result.success).toBe(false);
    }
  );

  it.each([
    ['too short', 'Ab1'],
    ['missing a number', 'PasswordOnly'],
    ['missing a letter', '12345678'],
    ['too long', `${'a'.repeat(125)}1234`]
  ])('rejects a password that is %s', (_description, password) => {
    expect(registerBodySchema.safeParse({ ...validRegistration(), password }).success).toBe(false);
  });

  it('rejects invalid emails and names that are blank after trimming', () => {
    const invalidEmail = registerBodySchema.safeParse({ ...validRegistration(), email: 'not-an-email' });
    const blankName = registerBodySchema.safeParse({ ...validRegistration(), firstName: '   ' });
    const longEmail = registerBodySchema.safeParse({
      ...validRegistration(),
      email: `${'a'.repeat(250)}@example.com`
    });

    expect(invalidEmail.success).toBe(false);
    expect(blankName.success).toBe(false);
    expect(longEmail.success).toBe(false);
  });

  it('trims verification tokens and rejects empty or unexpected fields', () => {
    expect(verifyEmailBodySchema.parse({ token: '  token-value  ' })).toEqual({ token: 'token-value' });
    expect(verifyEmailBodySchema.safeParse({ token: '   ' }).success).toBe(false);
    expect(verifyEmailBodySchema.safeParse({ token: 'token-value', email: 'a@b.com' }).success).toBe(false);
  });
});
