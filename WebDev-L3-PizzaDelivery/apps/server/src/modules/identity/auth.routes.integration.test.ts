import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { logger } from '../../config/logger.js';
import { connectDatabase, disconnectDatabase } from '../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../test/integration-helpers.js';
import type { EmailSender, VerificationEmailMessage } from './email/email-sender.js';
import { UserModel } from './models/user.model.js';
import { argon2PasswordHasher } from './security/password.js';
import { hashVerificationToken } from './security/verification-token.js';
import { createAuthService } from './services/auth.service.js';

class CapturingEmailSender implements EmailSender {
  messages: VerificationEmailMessage[] = [];
  attempted: VerificationEmailMessage[] = [];
  failure: unknown = null;

  isConfigured(): boolean {
    return true;
  }

  async sendVerificationEmail(message: VerificationEmailMessage): Promise<void> {
    this.attempted.push({ ...message });
    if (this.failure) throw this.failure;
    this.messages.push({ ...message });
  }

  reset(): void {
    this.messages = [];
    this.attempted = [];
    this.failure = null;
  }
}

const emailSender = new CapturingEmailSender();
const app = createApp({
  authService: createAuthService({
    emailSender,
    passwordHasher: argon2PasswordHasher
  })
});

function registrationPayload(overrides: Record<string, unknown> = {}) {
  return {
    firstName: ' Sara ',
    lastName: ' Ali ',
    email: '  Sara@Example.COM ',
    password: 'Pizza1234',
    ...overrides
  };
}

const GENERIC_REGISTRATION_RESPONSE = {
  success: true,
  message: 'Registration request received.',
  data: { status: 'accepted' }
};

async function registerAndCaptureToken(overrides: Record<string, unknown> = {}) {
  const response = await request(app).post('/api/v1/auth/register').send(registrationPayload(overrides));
  expect(response.status).toBe(202);
  expect(response.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
  const message = emailSender.messages.at(-1);
  expect(message).toBeDefined();
  return {
    response,
    token: message!.verificationToken,
    email: message!.to
  };
}

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  emailSender.reset();
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('customer registration and email verification API', () => {
  it('rejects caller-supplied role and account-state fields', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ role: 'admin', status: 'active', emailVerified: true }));

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      success: false,
      message: 'Request validation failed'
    });
    expect(await UserModel.countDocuments()).toBe(0);
    expect(emailSender.messages).toHaveLength(0);
  });

  it('registers a normalized pending customer with an Argon2id hash and hashed verification token', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: '  Sara@Example.COM ' }));

    expect(response.status).toBe(202);
    expect(response.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
    expect(JSON.stringify(response.body)).not.toContain('verificationToken');
    expect(emailSender.messages).toHaveLength(1);
    const message = emailSender.messages[0]!;
    expect(message.to).toBe('sara@example.com');
    expect(message.firstName).toBe('Sara');
    expect(message.verificationToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw).not.toBeNull();
    expect(raw?.role).toBe('customer');
    expect(raw?.status).toBe('pending');
    expect(raw?.emailVerified).toBe(false);
    expect(raw?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(raw?.passwordHash).not.toBe('Pizza1234');
    expect(await argon2.verify(raw!.passwordHash, 'Pizza1234')).toBe(true);
    expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(message.verificationToken));
    expect(raw?.emailVerificationTokenHash).not.toBe(message.verificationToken);
    expect(raw?.emailVerificationExpiresAt).toBeInstanceOf(Date);
    expect(raw!.emailVerificationExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(raw)).not.toContain(message.verificationToken);
  });

  it('returns the same generic acceptance response for duplicate emails without sending another email', async () => {
    const first = await registerAndCaptureToken();

    const duplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'SARA@example.COM' }));

    expect(duplicate.status).toBe(202);
    expect(duplicate.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(duplicate.body).toEqual(first.response.body);
    expect(JSON.stringify(duplicate.body)).not.toMatch(/already registered|exists/i);
    expect(await UserModel.countDocuments()).toBe(1);
    expect(emailSender.messages).toHaveLength(1);
  });

  it('returns indistinguishable responses for successful, duplicate, and configured-provider delivery-failure registrations', async () => {
    const success = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'success@example.com' }));

    const duplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'SUCCESS@example.com' }));

    emailSender.failure = new Error('SMTP server unavailable');
    const failed = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'failure@example.com' }));

    expect(success.status).toBe(202);
    expect(duplicate.status).toBe(202);
    expect(failed.status).toBe(202);
    expect(success.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(duplicate.body).toEqual(success.body);
    expect(failed.body).toEqual(success.body);
    expect(JSON.stringify(failed.body)).not.toContain('SMTP');
    expect(JSON.stringify(failed.body)).not.toContain('EMAIL_DELIVERY');
    expect(await UserModel.countDocuments({ email: 'success@example.com' })).toBe(1);
    expect(await UserModel.countDocuments({ email: 'failure@example.com' })).toBe(0);
    expect(emailSender.messages).toHaveLength(1);
  });

  it('rolls back a failed delivery internally, logs safely, and allows a clean retry', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    emailSender.failure = new Error('SMTP server unavailable');

    const failed = await request(app).post('/api/v1/auth/register').send(registrationPayload());

    expect(failed.status).toBe(202);
    expect(failed.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(JSON.stringify(failed.body)).not.toContain('SMTP');
    expect(await UserModel.countDocuments()).toBe(0);

    const attemptedToken = emailSender.attempted[0]?.verificationToken;
    expect(attemptedToken).toBeDefined();
    expect(errorSpy).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(attemptedToken!);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SMTP');
    errorSpy.mockRestore();

    emailSender.failure = null;
    const retry = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(await UserModel.countDocuments()).toBe(1);
    expect(emailSender.messages).toHaveLength(1);
  });

  it('reports missing provider configuration consistently for new and existing emails and leaves no pending account', async () => {
    const defaultApp = createApp();

    const fresh = await request(defaultApp).post('/api/v1/auth/register').send(registrationPayload());

    expect(fresh.status).toBe(503);
    expect(fresh.body).toEqual({
      success: false,
      message: 'Email delivery is not configured',
      data: { code: 'EMAIL_DELIVERY_NOT_CONFIGURED' }
    });
    expect(await UserModel.countDocuments()).toBe(0);

    await registerAndCaptureToken();
    const existing = await request(defaultApp)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'sara@example.com' }));

    expect(existing.status).toBe(503);
    expect(existing.body).toEqual(fresh.body);
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it('verifies a valid token once, activates the account, clears credentials, and rejects replay or invalid tokens identically', async () => {
    const { token, email } = await registerAndCaptureToken();

    const verified = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(verified.status).toBe(200);
    expect(verified.body).toEqual({
      success: true,
      message: 'Email verified successfully',
      data: {
        userId: expect.any(String),
        status: 'active',
        emailVerified: true
      }
    });

    const raw = await UserModel.collection.findOne({ email });
    expect(raw?.status).toBe('active');
    expect(raw?.emailVerified).toBe(true);
    expect(raw?.emailVerificationTokenHash).toBeUndefined();
    expect(raw?.emailVerificationExpiresAt).toBeUndefined();

    const replay = await request(app).post('/api/v1/auth/verify-email').send({ token });
    const invalid = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: 'not-a-valid-verification-token' });

    expect(replay.status).toBe(400);
    expect(invalid.status).toBe(400);
    expect(replay.body).toEqual({
      success: false,
      message: 'Invalid or expired verification token',
      data: { code: 'INVALID_VERIFICATION_TOKEN' }
    });
    expect(invalid.body).toEqual(replay.body);
    expect(JSON.stringify(verified.body)).not.toContain(token);
  });

  it('rejects expired tokens without activating the account', async () => {
    const { token, email } = await registerAndCaptureToken();

    await UserModel.collection.updateOne(
      { email },
      { $set: { emailVerificationExpiresAt: new Date(Date.now() - 1_000) } }
    );

    const response = await request(app).post('/api/v1/auth/verify-email').send({ token });

    expect(response.status).toBe(400);
    expect(response.body.data).toEqual({ code: 'INVALID_VERIFICATION_TOKEN' });
    const raw = await UserModel.collection.findOne({ email });
    expect(raw?.status).toBe('pending');
    expect(raw?.emailVerified).toBe(false);
  });

  it('never activates a suspended account even with a matching unexpired token', async () => {
    const { token, email } = await registerAndCaptureToken();
    await UserModel.collection.updateOne({ email }, { $set: { status: 'suspended' } });

    const response = await request(app).post('/api/v1/auth/verify-email').send({ token });

    expect(response.status).toBe(400);
    expect(response.body.data).toEqual({ code: 'INVALID_VERIFICATION_TOKEN' });
    const raw = await UserModel.collection.findOne({ email });
    expect(raw?.status).toBe('suspended');
    expect(raw?.emailVerified).toBe(false);
    expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(token));
  });

  it('prevents concurrent verification requests from consuming a token twice', async () => {
    const { token, email } = await registerAndCaptureToken();

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post('/api/v1/auth/verify-email').send({ token }))
    );

    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 400)).toHaveLength(4);
    const raw = await UserModel.collection.findOne({ email });
    expect(raw?.status).toBe('active');
    expect(raw?.emailVerified).toBe(true);
    expect(raw?.emailVerificationTokenHash).toBeUndefined();
  });

  it('returns a safe internal error for database failures and does not consume the token', async () => {
    const { token } = await registerAndCaptureToken();
    const querySpy = vi.spyOn(UserModel, 'findOneAndUpdate').mockImplementationOnce(() => {
      throw new Error('simulated database failure');
    });

    const failed = await request(app).post('/api/v1/auth/verify-email').send({ token });

    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({
      success: false,
      message: 'Internal server error',
      data: null
    });
    expect(JSON.stringify(failed.body)).not.toContain('simulated');

    querySpy.mockRestore();
    const retry = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(retry.status).toBe(200);
  });
});
