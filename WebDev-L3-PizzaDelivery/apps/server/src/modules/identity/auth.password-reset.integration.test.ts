import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import type {
  EmailSender,
  PasswordResetEmailMessage
} from './email/email-sender.js';
import { RefreshSessionModel } from './models/refresh-session.model.js';
import { UserModel } from './models/user.model.js';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from './security/cookies.js';
import { argon2PasswordHasher } from './security/password.js';
import { hashVerificationToken } from './security/verification-token.js';
import { createAuthService } from './services/auth.service.js';

const OLD_PASSWORD = 'Pizza1234';
const NEW_PASSWORD = 'NewPizza5678';

const GENERIC_REQUEST_RESPONSE = {
  success: true,
  message: 'If an account exists for that email, a password reset email has been sent.',
  data: { status: 'accepted' }
};

const INVALID_TOKEN_RESPONSE = {
  success: false,
  message: 'Invalid or expired password reset token',
  data: { code: 'INVALID_RESET_TOKEN' }
};

const RESET_SUCCESS_RESPONSE = {
  success: true,
  message: 'Password reset successful',
  data: { status: 'password_reset' }
};

type ResetSendHandler = (
  message: PasswordResetEmailMessage,
  attemptNumber: number
) => Promise<void>;

class CapturingResetEmailSender implements EmailSender {
  messages: PasswordResetEmailMessage[] = [];
  attempted: PasswordResetEmailMessage[] = [];
  failure: unknown = null;
  sendHandler: ResetSendHandler | null = null;

  isConfigured(): boolean {
    return true;
  }

  async sendVerificationEmail(): Promise<void> {
    throw new Error('Verification email is not used in password reset tests');
  }

  async sendPasswordResetEmail(message: PasswordResetEmailMessage): Promise<void> {
    const attemptNumber = this.attempted.length + 1;
    this.attempted.push({ ...message });
    if (this.sendHandler) {
      await this.sendHandler({ ...message }, attemptNumber);
    } else if (this.failure) {
      throw this.failure;
    }
    this.messages.push({ ...message });
  }

  reset(): void {
    this.messages = [];
    this.attempted = [];
    this.failure = null;
    this.sendHandler = null;
  }
}

const emailSender = new CapturingResetEmailSender();
const app = createApp({
  authService: createAuthService({
    emailSender,
    passwordHasher: argon2PasswordHasher
  })
});

let passwordHash = '';

function setCookiesOf(response: request.Response): string[] {
  const header = response.headers['set-cookie'] as string | string[] | undefined;
  if (header === undefined) return [];
  return Array.isArray(header) ? header : [header];
}

function cookiePair(response: request.Response, name: string): string | undefined {
  const entry = setCookiesOf(response).find((cookie) => cookie.startsWith(`${name}=`));
  if (!entry) return undefined;
  return entry.split(';')[0];
}

function forgotPassword(email: string) {
  return request(app).post('/api/v1/auth/forgot-password').send({ email });
}

function resetPassword(token: string, password: string) {
  return request(app).post('/api/v1/auth/reset-password').send({ token, password });
}

async function createAccount(
  email: string,
  overrides: {
    status?: 'pending' | 'active' | 'suspended';
    emailVerified?: boolean;
  } = {}
) {
  return UserModel.create({
    firstName: 'Sara',
    lastName: 'Ali',
    email,
    passwordHash,
    role: 'customer',
    status: overrides.status ?? 'active',
    emailVerified: overrides.emailVerified ?? true
  });
}

async function requestResetToken(email = 'sara@example.com'): Promise<string> {
  const response = await forgotPassword(email);
  expect(response.status).toBe(202);
  expect(response.body).toEqual(GENERIC_REQUEST_RESPONSE);
  const message = emailSender.messages.at(-1);
  expect(message).toBeDefined();
  return message!.resetToken;
}

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
  await RefreshSessionModel.init();
  passwordHash = await argon2PasswordHasher.hash(OLD_PASSWORD);
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  await RefreshSessionModel.deleteMany({});
  emailSender.reset();
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('password recovery and reset API', () => {
  it('validates both request payloads with the standard validation envelope', async () => {
    const responses = await Promise.all([
      request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'sara@example.com', role: 'admin' }),
      request(app).post('/api/v1/auth/forgot-password').send({ email: 'not-an-email' }),
      request(app).post('/api/v1/auth/forgot-password').send({ email: '  ' }),
      request(app).post('/api/v1/auth/reset-password').send({ password: NEW_PASSWORD }),
      request(app).post('/api/v1/auth/reset-password').send({ token: 'token', password: 'short' }),
      request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: 'token', password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD })
    ]);

    for (const response of responses) {
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        message: 'Request validation failed'
      });
    }
    expect(emailSender.attempted).toHaveLength(0);
  });

  it('returns 503 before account lookup when email delivery is not configured', async () => {
    await createAccount('sara@example.com');
    const defaultApp = createApp();

    const known = await request(defaultApp)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'sara@example.com' });
    const unknown = await request(defaultApp)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'unknown@example.com' });

    const expected = {
      success: false,
      message: 'Email delivery is not configured',
      data: { code: 'EMAIL_DELIVERY_NOT_CONFIGURED' }
    };
    expect(known.status).toBe(503);
    expect(unknown.status).toBe(503);
    expect(known.body).toEqual(expected);
    expect(unknown.body).toEqual(expected);

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.passwordResetTokenHash).toBeUndefined();
    expect(raw?.passwordResetExpiresAt).toBeUndefined();
  });

  it('returns the same neutral response and sends no email for unknown and ineligible accounts', async () => {
    await createAccount('pending@example.com', { status: 'pending', emailVerified: false });
    await createAccount('suspended@example.com', { status: 'suspended' });
    await createAccount('active-unverified@example.com', {
      status: 'active',
      emailVerified: false
    });

    for (const email of [
      'unknown@example.com',
      'pending@example.com',
      'suspended@example.com',
      'active-unverified@example.com'
    ]) {
      const response = await forgotPassword(email);
      expect(response.status).toBe(202);
      expect(response.body).toEqual(GENERIC_REQUEST_RESPONSE);
      expect(JSON.stringify(response.body)).not.toMatch(/pending|suspended|unverified/i);
    }

    expect(emailSender.attempted).toHaveLength(0);
    expect(await UserModel.countDocuments({ passwordResetTokenHash: { $exists: true } })).toBe(0);
  });

  it('sends a minimal reset email and stores only a hashed token with the configured 20 minute TTL', async () => {
    await createAccount('sara@example.com');
    const beforeRequest = await UserModel.collection.findOne({ email: 'sara@example.com' });

    const unknown = await forgotPassword('unknown@example.com');
    const response = await forgotPassword('  SARA@Example.COM ');

    expect(response.status).toBe(202);
    expect(response.body).toEqual(GENERIC_REQUEST_RESPONSE);
    expect(response.body).toEqual(unknown.body);
    expect(emailSender.messages).toHaveLength(1);

    const message = emailSender.messages[0]!;
    expect(message.to).toBe('sara@example.com');
    expect(message.firstName).toBe('Sara');
    expect(message.expiresInMinutes).toBe(20);
    expect(message.resetToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(response.body)).not.toContain(message.resetToken);

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw).not.toBeNull();
    expect(raw?.passwordHash).toBe(beforeRequest!.passwordHash);
    expect(raw?.passwordResetTokenHash).toBe(hashVerificationToken(message.resetToken));
    expect(raw?.passwordResetTokenHash).not.toBe(message.resetToken);
    expect(JSON.stringify(raw)).not.toContain(message.resetToken);

    const ttlMs = env.PASSWORD_RESET_TOKEN_TTL_MINUTES * 60_000;
    expect(env.PASSWORD_RESET_TOKEN_TTL_MINUTES).toBe(20);
    const remainingMs = raw!.passwordResetExpiresAt!.getTime() - Date.now();
    expect(remainingMs).toBeGreaterThan(ttlMs - 60_000);
    expect(remainingMs).toBeLessThanOrEqual(ttlMs + 5_000);
  });

  it('writes no new token and keeps the previous token usable when reset email delivery fails', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    await createAccount('sara@example.com');
    const firstToken = await requestResetToken();
    const beforeFailure = await UserModel.collection.findOne({ email: 'sara@example.com' });

    emailSender.failure = new Error('SMTP reset transport unavailable');
    const failed = await forgotPassword('sara@example.com');

    expect(failed.status).toBe(202);
    expect(failed.body).toEqual(GENERIC_REQUEST_RESPONSE);
    expect(JSON.stringify(failed.body)).not.toContain('SMTP');
    expect(JSON.stringify(failed.body)).not.toContain('EMAIL_DELIVERY');
    expect(emailSender.messages).toHaveLength(1);
    expect(emailSender.attempted).toHaveLength(2);
    const failedToken = emailSender.attempted[1]!.resetToken;
    expect(failedToken).not.toBe(firstToken);

    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: expect.any(String), errorCode: 'EMAIL_DELIVERY_FAILED' }),
      'Password reset email delivery failed; any previously delivered reset token remains unchanged'
    );
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(firstToken);
    expect(logged).not.toContain(failedToken);
    expect(logged).not.toContain('SMTP');
    expect(logged).not.toContain('sara@example.com');
    errorSpy.mockRestore();

    const afterFailure = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(afterFailure?.passwordResetTokenHash).toBe(hashVerificationToken(firstToken));
    expect(afterFailure?.passwordResetTokenHash).not.toBe(hashVerificationToken(failedToken));
    expect(afterFailure?.passwordResetExpiresAt).toEqual(beforeFailure!.passwordResetExpiresAt);
    expect(afterFailure?.passwordHash).toBe(beforeFailure!.passwordHash);

    // The previously delivered token remains valid after the failed replacement request.
    const reset = await resetPassword(firstToken, NEW_PASSWORD);
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual(RESET_SUCCESS_RESPONSE);
  });

  it('replaces the previous token after a successful new request', async () => {
    await createAccount('sara@example.com');
    const firstToken = await requestResetToken();
    const secondToken = await requestResetToken();

    expect(secondToken).not.toBe(firstToken);
    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.passwordResetTokenHash).toBe(hashVerificationToken(secondToken));
    expect(raw?.passwordResetTokenHash).not.toBe(hashVerificationToken(firstToken));

    const stale = await resetPassword(firstToken, NEW_PASSWORD);
    expect(stale.status).toBe(400);
    expect(stale.body).toEqual(INVALID_TOKEN_RESPONSE);
    expect(setCookiesOf(stale)).toHaveLength(0);

    const current = await resetPassword(secondToken, NEW_PASSWORD);
    expect(current.status).toBe(200);
    expect(current.body).toEqual(RESET_SUCCESS_RESPONSE);
  });

  it('logs safely when post-delivery token rotation returns null or throws and keeps no token state', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    const errorSpy = vi.spyOn(logger, 'error');
    const rotateSpy = vi
      .spyOn(UserModel, 'findOneAndUpdate')
      .mockImplementationOnce(() => ({ exec: async () => null }) as never)
      .mockImplementationOnce(
        () =>
          ({
            exec: async () => {
              throw new Error('simulated rotation persistence failure');
            }
          }) as never
      );
    await createAccount('sara@example.com');

    try {
      const first = await forgotPassword('sara@example.com');
      const second = await forgotPassword('sara@example.com');

      expect(first.status).toBe(202);
      expect(first.body).toEqual(GENERIC_REQUEST_RESPONSE);
      expect(second.status).toBe(202);
      expect(second.body).toEqual(GENERIC_REQUEST_RESPONSE);
      expect(emailSender.messages).toHaveLength(2);
      const firstDelivered = emailSender.messages[0]!.resetToken;
      const secondDelivered = emailSender.messages[1]!.resetToken;
      expect(firstDelivered).not.toBe(secondDelivered);

      expect(rotateSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: expect.any(String), reason: 'ROTATION_NOT_APPLIED' }),
        'Password reset email delivered but token rotation did not apply'
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: expect.any(String),
          reason: 'ROTATION_FAILED',
          errorName: 'Error'
        }),
        'Password reset email delivered but token rotation failed'
      );
      const logged = JSON.stringify([...warnSpy.mock.calls, ...errorSpy.mock.calls]);
      expect(logged).not.toContain(firstDelivered);
      expect(logged).not.toContain(secondDelivered);
      expect(logged).not.toContain('simulated rotation persistence failure');

      const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
      expect(raw?.passwordResetTokenHash).toBeUndefined();
      expect(raw?.passwordResetExpiresAt).toBeUndefined();

      const deliveredReset = await resetPassword(firstDelivered, NEW_PASSWORD);
      expect(deliveredReset.status).toBe(400);
      expect(deliveredReset.body).toEqual(INVALID_TOKEN_RESPONSE);
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
      rotateSpy.mockRestore();
    }
  });

  it('rejects invalid, expired, and ineligible-account tokens without changing the password or clearing cookies unexpectedly', async () => {
    await createAccount('sara@example.com');
    const token = await requestResetToken();
    const before = await UserModel.collection.findOne({ email: 'sara@example.com' });

    const invalid = await resetPassword('not-a-valid-reset-token', NEW_PASSWORD);
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual(INVALID_TOKEN_RESPONSE);
    expect(setCookiesOf(invalid)).toHaveLength(0);

    await UserModel.collection.updateOne(
      { email: 'sara@example.com' },
      { $set: { passwordResetExpiresAt: new Date(Date.now() - 1_000) } }
    );
    const expired = await resetPassword(token, NEW_PASSWORD);
    expect(expired.status).toBe(400);
    expect(expired.body).toEqual(INVALID_TOKEN_RESPONSE);
    expect(setCookiesOf(expired)).toHaveLength(0);

    // Restore a valid token state, then make the account ineligible before consumption.
    await UserModel.collection.updateOne(
      { email: 'sara@example.com' },
      {
        $set: {
          passwordResetExpiresAt: before!.passwordResetExpiresAt,
          status: 'suspended'
        }
      }
    );
    const ineligible = await resetPassword(token, NEW_PASSWORD);
    expect(ineligible.status).toBe(400);
    expect(ineligible.body).toEqual(INVALID_TOKEN_RESPONSE);
    expect(setCookiesOf(ineligible)).toHaveLength(0);

    const after = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(after?.passwordHash).toBe(before!.passwordHash);
    expect(after?.status).toBe('suspended');
    expect(await argon2.verify(after!.passwordHash, OLD_PASSWORD)).toBe(true);
    expect(await argon2.verify(after!.passwordHash, NEW_PASSWORD)).toBe(false);
  });

  it('resets the password once, clears cookies, revokes all sessions with password_changed, and rejects old credentials and tokens', async () => {
    await createAccount('sara@example.com');
    const loginOne = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: OLD_PASSWORD });
    const loginTwo = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: OLD_PASSWORD });
    expect(loginOne.status).toBe(200);
    expect(loginTwo.status).toBe(200);
    expect(await RefreshSessionModel.countDocuments()).toBe(2);

    const accessPair = cookiePair(loginOne, ACCESS_TOKEN_COOKIE)!;
    const refreshPair = cookiePair(loginOne, REFRESH_TOKEN_COOKIE)!;
    const token = await requestResetToken();
    const before = await UserModel.collection.findOne({ email: 'sara@example.com' });

    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .set('Cookie', `${accessPair}; ${refreshPair}`)
      .send({ token, password: NEW_PASSWORD });

    expect(reset.status).toBe(200);
    expect(reset.body).toEqual(RESET_SUCCESS_RESPONSE);
    expect(JSON.stringify(reset.body)).not.toContain(token);
    expect(JSON.stringify(reset.body)).not.toContain(NEW_PASSWORD);

    // Existing auth cookies are cleared and no new login cookies are issued.
    const resetCookies = setCookiesOf(reset);
    expect(resetCookies.some((cookie) => cookie.startsWith(`${ACCESS_TOKEN_COOKIE}=;`))).toBe(true);
    expect(resetCookies.some((cookie) => cookie.startsWith(`${REFRESH_TOKEN_COOKIE}=;`))).toBe(true);
    expect(resetCookies).toHaveLength(2);

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.passwordResetTokenHash).toBeUndefined();
    expect(raw?.passwordResetExpiresAt).toBeUndefined();
    expect(raw?.passwordHash).not.toBe(before!.passwordHash);
    expect(await argon2.verify(raw!.passwordHash, NEW_PASSWORD)).toBe(true);
    expect(await argon2.verify(raw!.passwordHash, OLD_PASSWORD)).toBe(false);

    const sessions = await RefreshSessionModel.find({}).exec();
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(session.revokedAt).toBeInstanceOf(Date);
      expect(session.revocationReason).toBe('password_changed');
    }

    const oldAccess = await request(app).get('/api/v1/auth/me').set('Cookie', accessPair);
    expect(oldAccess.status).toBe(401);
    const oldRefresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', refreshPair);
    expect(oldRefresh.status).toBe(401);
    const oldLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: OLD_PASSWORD });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: NEW_PASSWORD });
    expect(newLogin.status).toBe(200);

    const reuse = await resetPassword(token, OLD_PASSWORD);
    expect(reuse.status).toBe(400);
    expect(reuse.body).toEqual(INVALID_TOKEN_RESPONSE);
    const afterReuse = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(await argon2.verify(afterReuse!.passwordHash, NEW_PASSWORD)).toBe(true);
    expect(await argon2.verify(afterReuse!.passwordHash, OLD_PASSWORD)).toBe(false);
  });

  it('prevents concurrent reset requests from consuming the same token twice', async () => {
    await createAccount('sara@example.com');
    const token = await requestResetToken();
    const passwords = ['PizzaFirst1', 'PizzaSecond2', 'PizzaThird3'];

    const responses = await Promise.all(
      passwords.map((password) => resetPassword(token, password))
    );

    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 400)).toHaveLength(2);
    for (const response of responses.filter((entry) => entry.status === 400)) {
      expect(response.body).toEqual(INVALID_TOKEN_RESPONSE);
    }

    const winnerIndex = responses.findIndex((response) => response.status === 200);
    expect(winnerIndex).toBeGreaterThanOrEqual(0);
    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.passwordResetTokenHash).toBeUndefined();
    expect(raw?.passwordResetExpiresAt).toBeUndefined();
    expect(await argon2.verify(raw!.passwordHash, passwords[winnerIndex]!)).toBe(true);
  });

  it('rolls back token consumption and password update when session revocation fails, then allows a retry', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    await createAccount('sara@example.com');
    const loginResponse = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'sara@example.com', password: OLD_PASSWORD });
    expect(loginResponse.status).toBe(200);

    const token = await requestResetToken();
    const beforeReset = await UserModel.collection.findOne({ email: 'sara@example.com' });
    const revokeSpy = vi.spyOn(RefreshSessionModel, 'updateMany').mockImplementationOnce(() => {
      throw new Error('simulated session revocation failure');
    });

    try {
      const failed = await resetPassword(token, NEW_PASSWORD);
      expect(failed.status).toBe(500);
      expect(failed.body).toEqual({
        success: false,
        message: 'Internal server error',
        data: null
      });
      expect(JSON.stringify(failed.body)).not.toContain('simulated');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ errorName: 'Error' }),
        'Password reset transaction failed and was rolled back'
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(token);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('simulated');
    } finally {
      revokeSpy.mockRestore();
      errorSpy.mockRestore();
    }

    const afterFailure = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(afterFailure?.passwordHash).toBe(beforeReset!.passwordHash);
    expect(afterFailure?.passwordResetTokenHash).toBe(beforeReset!.passwordResetTokenHash);
    expect(afterFailure?.passwordResetExpiresAt).toEqual(beforeReset!.passwordResetExpiresAt);

    const sessions = await RefreshSessionModel.find({}).exec();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.revokedAt).toBeUndefined();

    const retry = await resetPassword(token, NEW_PASSWORD);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(RESET_SUCCESS_RESPONSE);
    const afterRetry = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(await argon2.verify(afterRetry!.passwordHash, NEW_PASSWORD)).toBe(true);
    const sessionsAfterRetry = await RefreshSessionModel.find({}).exec();
    expect(sessionsAfterRetry[0]?.revocationReason).toBe('password_changed');
  });
});
