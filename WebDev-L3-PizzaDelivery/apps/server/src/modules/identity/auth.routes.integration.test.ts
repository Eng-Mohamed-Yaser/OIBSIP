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
  PasswordResetEmailMessage,
  VerificationEmailMessage
} from './email/email-sender.js';
import { UserModel } from './models/user.model.js';
import { argon2PasswordHasher } from './security/password.js';
import { hashVerificationToken } from './security/verification-token.js';
import { createAuthService } from './services/auth.service.js';

type EmailSendHandler = (message: VerificationEmailMessage, attemptNumber: number) => Promise<void>;

class CapturingEmailSender implements EmailSender {
  messages: VerificationEmailMessage[] = [];
  attempted: VerificationEmailMessage[] = [];
  passwordResetMessages: PasswordResetEmailMessage[] = [];
  failure: unknown = null;
  sendHandler: EmailSendHandler | null = null;

  isConfigured(): boolean {
    return true;
  }

  async sendVerificationEmail(message: VerificationEmailMessage): Promise<void> {
    const attemptNumber = this.attempted.length + 1;
    this.attempted.push({ ...message });
    if (this.sendHandler) {
      await this.sendHandler({ ...message }, attemptNumber);
    } else if (this.failure) {
      throw this.failure;
    }
    this.messages.push({ ...message });
  }

  async sendPasswordResetEmail(message: PasswordResetEmailMessage): Promise<void> {
    if (this.failure) {
      throw this.failure;
    }
    this.passwordResetMessages.push({ ...message });
  }

  reset(): void {
    this.messages = [];
    this.attempted = [];
    this.passwordResetMessages = [];
    this.failure = null;
    this.sendHandler = null;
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

function createDeferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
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

  it('rotates verification credentials for a duplicate pending account without changing credentials or profile data', async () => {
    const first = await registerAndCaptureToken({
      email: ' Sara@Example.COM ',
      firstName: ' Sara ',
      lastName: ' Ali '
    });
    const before = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(before).not.toBeNull();

    const duplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(
        registrationPayload({
          email: 'SARA@EXAMPLE.COM',
          firstName: ' Other ',
          lastName: ' Name ',
          password: 'OtherPass9',
          preferredLanguage: 'ar',
          preferredTheme: 'dark'
        })
      );

    expect(duplicate.status).toBe(202);
    expect(duplicate.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(duplicate.body).toEqual(first.response.body);
    expect(JSON.stringify(duplicate.body)).not.toMatch(/already registered|exists/i);
    expect(await UserModel.countDocuments()).toBe(1);
    expect(emailSender.messages).toHaveLength(2);

    const recoveryMessage = emailSender.messages[1]!;
    expect(recoveryMessage.to).toBe('sara@example.com');
    expect(recoveryMessage.firstName).toBe('Sara');
    expect(recoveryMessage.verificationToken).not.toBe(first.token);

    const after = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(after).not.toBeNull();
    expect(after?.emailVerificationTokenHash).toBe(hashVerificationToken(recoveryMessage.verificationToken));
    expect(after?.emailVerificationTokenHash).not.toBe(hashVerificationToken(first.token));
    expect(after?.passwordHash).toBe(before!.passwordHash);
    expect(await argon2.verify(after!.passwordHash, 'Pizza1234')).toBe(true);
    expect(await argon2.verify(after!.passwordHash, 'OtherPass9')).toBe(false);
    expect(after?.firstName).toBe('Sara');
    expect(after?.lastName).toBe('Ali');
    expect(after?.preferredLanguage).toBe('en');
    expect(after?.preferredTheme).toBe('light');
    expect(after?.role).toBe('customer');
    expect(after?.status).toBe('pending');
    expect(after?.emailVerified).toBe(false);

    const ttlMs = env.EMAIL_VERIFICATION_TOKEN_TTL_MINUTES * 60_000;
    const remainingMs = after!.emailVerificationExpiresAt!.getTime() - Date.now();
    expect(remainingMs).toBeGreaterThan(ttlMs - 60_000);
    expect(remainingMs).toBeLessThanOrEqual(ttlMs + 5_000);

    const staleVerification = await request(app).post('/api/v1/auth/verify-email').send({ token: first.token });
    expect(staleVerification.status).toBe(400);
    const recoveredVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: recoveryMessage.verificationToken });
    expect(recoveredVerification.status).toBe(200);
  });

  it('does not rotate tokens or send email for active or suspended duplicate accounts', async () => {
    const activeRegistration = await registerAndCaptureToken({ email: 'active@example.com' });
    await request(app).post('/api/v1/auth/verify-email').send({ token: activeRegistration.token });
    const activeBefore = await UserModel.collection.findOne({ email: 'active@example.com' });

    const activeDuplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'ACTIVE@example.com', password: 'OtherPass9' }));

    expect(activeDuplicate.status).toBe(202);
    expect(activeDuplicate.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(1);
    const activeAfter = await UserModel.collection.findOne({ email: 'active@example.com' });
    expect(activeAfter?.emailVerificationTokenHash).toBeUndefined();
    expect(activeAfter?.emailVerificationExpiresAt).toBeUndefined();
    expect(activeAfter?.passwordHash).toBe(activeBefore!.passwordHash);

    const suspendedRegistration = await registerAndCaptureToken({ email: 'suspended@example.com' });
    const suspendedBefore = await UserModel.collection.findOne({ email: 'suspended@example.com' });
    await UserModel.collection.updateOne(
      { email: 'suspended@example.com' },
      { $set: { status: 'suspended' } }
    );

    const suspendedDuplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'SUSPENDED@example.com', password: 'OtherPass9' }));

    expect(suspendedDuplicate.status).toBe(202);
    expect(suspendedDuplicate.body).toEqual(activeDuplicate.body);
    expect(emailSender.messages).toHaveLength(2);
    const suspendedAfter = await UserModel.collection.findOne({ email: 'suspended@example.com' });
    expect(suspendedAfter?.emailVerificationTokenHash).toBe(suspendedBefore?.emailVerificationTokenHash);
    expect(suspendedAfter?.emailVerificationTokenHash).toBe(
      hashVerificationToken(suspendedRegistration.token)
    );
    expect(suspendedAfter?.emailVerificationExpiresAt).toEqual(suspendedBefore?.emailVerificationExpiresAt);
    expect(suspendedAfter?.passwordHash).toBe(suspendedBefore!.passwordHash);
    expect(suspendedAfter?.status).toBe('suspended');
    expect(suspendedAfter?.emailVerified).toBe(false);
  });

  it('returns indistinguishable responses for successful, duplicate pending recovery, and configured-provider delivery-failure registrations', async () => {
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
    expect(emailSender.messages).toHaveLength(2);
  });

  it('keeps active, suspended, and recovery-delivery-failure duplicate responses neutral', async () => {
    const activeRegistration = await registerAndCaptureToken({ email: 'active@example.com' });
    await request(app).post('/api/v1/auth/verify-email').send({ token: activeRegistration.token });
    const activeDuplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'ACTIVE@example.com' }));

    await registerAndCaptureToken({ email: 'suspended@example.com' });
    await UserModel.collection.updateOne(
      { email: 'suspended@example.com' },
      { $set: { status: 'suspended' } }
    );
    const suspendedDuplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'SUSPENDED@example.com' }));

    await registerAndCaptureToken({ email: 'recovery-failure@example.com' });
    emailSender.failure = new Error('SMTP recovery unavailable');
    const recoveryFailureDuplicate = await request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload({ email: 'RECOVERY-FAILURE@example.com' }));

    expect(activeDuplicate.status).toBe(202);
    expect(suspendedDuplicate.status).toBe(202);
    expect(recoveryFailureDuplicate.status).toBe(202);
    expect(activeDuplicate.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(suspendedDuplicate.body).toEqual(activeDuplicate.body);
    expect(recoveryFailureDuplicate.body).toEqual(activeDuplicate.body);
    expect(JSON.stringify(recoveryFailureDuplicate.body)).not.toContain('SMTP');
    expect(JSON.stringify(recoveryFailureDuplicate.body)).not.toContain('EMAIL_DELIVERY');
  });

  it('keeps the previously delivered token unchanged after a recovery email delivery failure', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const { token: initialToken } = await registerAndCaptureToken();
    const before = await UserModel.collection.findOne({ email: 'sara@example.com' });
    const initialTokenHash = hashVerificationToken(initialToken);
    expect(before?.emailVerificationTokenHash).toBe(initialTokenHash);

    emailSender.failure = new Error('SMTP recovery unavailable');
    const failedRecovery = await request(app).post('/api/v1/auth/register').send(registrationPayload());

    expect(failedRecovery.status).toBe(202);
    expect(failedRecovery.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(1);
    expect(emailSender.attempted).toHaveLength(2);
    const failedRecoveryToken = emailSender.attempted[1]!.verificationToken;
    const failedTokenHash = hashVerificationToken(failedRecoveryToken);

    const afterFailure = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(afterFailure?.emailVerificationTokenHash).toBe(initialTokenHash);
    expect(afterFailure?.emailVerificationTokenHash).not.toBe(failedTokenHash);
    expect(afterFailure?.emailVerificationExpiresAt).toEqual(before!.emailVerificationExpiresAt);
    expect(afterFailure?.passwordHash).toBe(before!.passwordHash);
    expect(afterFailure?.status).toBe('pending');
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: expect.any(String), errorCode: 'EMAIL_DELIVERY_FAILED' }),
      'Verification email recovery delivery failed; pending account remains eligible for retry'
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(failedRecoveryToken);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SMTP');
    errorSpy.mockRestore();

    emailSender.failure = null;
    const retry = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(2);
    const recoveryToken = emailSender.messages[1]!.verificationToken;
    const afterRetry = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(afterRetry?.emailVerificationTokenHash).toBe(hashVerificationToken(recoveryToken));
    expect(afterRetry?.passwordHash).toBe(before!.passwordHash);

    const previousVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: initialToken });
    expect(previousVerification.status).toBe(400);
    const failedVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: failedRecoveryToken });
    expect(failedVerification.status).toBe(400);
    const recoveredVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: recoveryToken });
    expect(recoveredVerification.status).toBe(200);
  });

  it('keeps the previously delivered verification token usable when replacement delivery fails', async () => {
    const { token: initialToken } = await registerAndCaptureToken();
    emailSender.failure = new Error('SMTP recovery unavailable');

    const failedRecovery = await request(app).post('/api/v1/auth/register').send(registrationPayload());

    expect(failedRecovery.status).toBe(202);
    expect(failedRecovery.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(1);
    expect(emailSender.attempted).toHaveLength(2);

    const verified = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: initialToken });
    expect(verified.status).toBe(200);
    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.status).toBe('active');
    expect(raw?.emailVerified).toBe(true);
    expect(raw?.emailVerificationTokenHash).toBeUndefined();
    expect(raw?.emailVerificationExpiresAt).toBeUndefined();
  });

  it('does not let a stale recovery delivery failure overwrite a newer successful rotation', async () => {
    await registerAndCaptureToken();
    const staleSendStarted = createDeferred();
    const staleSendFailure = createDeferred();

    emailSender.sendHandler = async (_message, attemptNumber) => {
      if (attemptNumber === 2) {
        staleSendStarted.resolve();
        await staleSendFailure.promise;
        throw new Error('stale SMTP failure');
      }
    };

    const staleRequest = request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload())
      .then((response) => response);
    await staleSendStarted.promise;
    const staleToken = emailSender.attempted[1]!.verificationToken;

    const newerRequest = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(newerRequest.status).toBe(202);
    expect(newerRequest.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(2);
    const newerToken = emailSender.messages[1]!.verificationToken;
    expect(newerToken).not.toBe(staleToken);
    expect((await UserModel.collection.findOne({ email: 'sara@example.com' }))?.emailVerificationTokenHash).toBe(
      hashVerificationToken(newerToken)
    );

    const errorSpy = vi.spyOn(logger, 'error');
    staleSendFailure.reject(new Error('stale SMTP failure'));
    const staleResponse = await staleRequest;

    expect(staleResponse.status).toBe(202);
    expect(staleResponse.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: expect.any(String), errorCode: 'EMAIL_DELIVERY_FAILED' }),
      'Verification email recovery delivery failed; pending account remains eligible for retry'
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(staleToken);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SMTP');
    errorSpy.mockRestore();

    const afterStaleFailure = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(afterStaleFailure?.emailVerificationTokenHash).toBe(hashVerificationToken(newerToken));
    expect(afterStaleFailure?.emailVerificationTokenHash).not.toBe(hashVerificationToken(staleToken));

    const staleVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: staleToken });
    expect(staleVerification.status).toBe(400);
    const newerVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: newerToken });
    expect(newerVerification.status).toBe(200);
  });

  it('does not invalidate a delivered recovery token when a concurrent replacement fails out of order', async () => {
    await registerAndCaptureToken();
    const successfulDeliveryStarted = createDeferred();
    const releaseSuccessfulDelivery = createDeferred();

    emailSender.sendHandler = async (_message, attemptNumber) => {
      if (attemptNumber === 2) {
        successfulDeliveryStarted.resolve();
        await releaseSuccessfulDelivery.promise;
        return;
      }
      if (attemptNumber === 3) {
        throw new Error('concurrent SMTP failure');
      }
    };

    const successfulRequest = request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload())
      .then((response) => response);
    await successfulDeliveryStarted.promise;
    const successfulToken = emailSender.attempted[1]!.verificationToken;

    const failedRequest = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(failedRequest.status).toBe(202);
    expect(failedRequest.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    const failedToken = emailSender.attempted[2]!.verificationToken;
    expect(failedToken).not.toBe(successfulToken);

    releaseSuccessfulDelivery.resolve();
    const successfulResponse = await successfulRequest;
    expect(successfulResponse.status).toBe(202);
    expect(successfulResponse.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(2);
    expect(emailSender.messages[1]!.verificationToken).toBe(successfulToken);
    expect(emailSender.messages).not.toContainEqual(
      expect.objectContaining({ verificationToken: failedToken })
    );

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(successfulToken));
    expect(raw?.emailVerificationTokenHash).not.toBe(hashVerificationToken(failedToken));

    const failedVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: failedToken });
    expect(failedVerification.status).toBe(400);
    const successfulVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: successfulToken });
    expect(successfulVerification.status).toBe(200);
  });

  it('keeps a delivered token current across out-of-order concurrent successful deliveries', async () => {
    await registerAndCaptureToken();
    const firstDeliveryStarted = createDeferred();
    const releaseFirstDelivery = createDeferred();

    emailSender.sendHandler = async (_message, attemptNumber) => {
      if (attemptNumber === 2) {
        firstDeliveryStarted.resolve();
        await releaseFirstDelivery.promise;
      }
    };

    const firstRequest = request(app)
      .post('/api/v1/auth/register')
      .send(registrationPayload())
      .then((response) => response);
    await firstDeliveryStarted.promise;
    const firstDeliveredToken = emailSender.attempted[1]!.verificationToken;

    const secondResponse = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(secondResponse.status).toBe(202);
    expect(secondResponse.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(2);
    const secondDeliveredToken = emailSender.messages[1]!.verificationToken;
    expect(secondDeliveredToken).not.toBe(firstDeliveredToken);

    releaseFirstDelivery.resolve();
    const firstResponse = await firstRequest;
    expect(firstResponse.status).toBe(202);
    expect(firstResponse.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(3);
    expect(emailSender.messages[2]!.verificationToken).toBe(firstDeliveredToken);

    const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(firstDeliveredToken));
    expect(raw?.emailVerificationTokenHash).not.toBe(hashVerificationToken(secondDeliveredToken));

    const earlierDeliveredVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: secondDeliveredToken });
    expect(earlierDeliveredVerification.status).toBe(400);
    const currentDeliveredVerification = await request(app)
      .post('/api/v1/auth/verify-email')
      .send({ token: firstDeliveredToken });
    expect(currentDeliveredVerification.status).toBe(200);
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
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ userId: expect.any(String), errorCode: 'EMAIL_DELIVERY_FAILED' }),
      'Verification email delivery failed; pending registration rolled back'
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('cleanup returned false');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('cleanup threw an error');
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

  it('logs a false cleanup result truthfully and keeps the pending account recoverable', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const deleteSpy = vi
      .spyOn(UserModel, 'deleteOne')
      .mockReturnValueOnce({ exec: async () => ({ deletedCount: 0 }) } as never);
    emailSender.failure = new Error('SMTP server unavailable');

    try {
      const failed = await request(app).post('/api/v1/auth/register').send(registrationPayload());

      expect(failed.status).toBe(202);
      expect(failed.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(await UserModel.countDocuments()).toBe(1);
      const attemptedToken = emailSender.attempted[0]?.verificationToken;
      expect(attemptedToken).toBeDefined();

      const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
      expect(raw?.status).toBe('pending');
      expect(raw?.emailVerified).toBe(false);
      expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(attemptedToken!));

      const messages = errorSpy.mock.calls.map((call) => call[1]);
      expect(messages).toContain('Verification email delivery failed; pending registration cleanup returned false');
      expect(messages).not.toContain('Verification email delivery failed; pending registration rolled back');
      expect(messages).not.toContain(
        'Verification email delivery failed; pending registration cleanup threw an error'
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: expect.any(String), errorCode: 'EMAIL_DELIVERY_FAILED' }),
        'Verification email delivery failed; pending registration cleanup returned false'
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(attemptedToken!);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SMTP');
    } finally {
      errorSpy.mockRestore();
      deleteSpy.mockRestore();
    }

    emailSender.failure = null;
    const retry = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(1);
    const recoveryToken = emailSender.messages[0]!.verificationToken;
    const recovered = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(recovered?.emailVerificationTokenHash).toBe(hashVerificationToken(recoveryToken));
    const verified = await request(app).post('/api/v1/auth/verify-email').send({ token: recoveryToken });
    expect(verified.status).toBe(200);
  });

  it('logs a thrown cleanup error truthfully and keeps the pending account recoverable', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const deleteSpy = vi.spyOn(UserModel, 'deleteOne').mockImplementationOnce(() => {
      throw new Error('simulated cleanup failure');
    });
    emailSender.failure = new Error('SMTP server unavailable');

    try {
      const failed = await request(app).post('/api/v1/auth/register').send(registrationPayload());

      expect(failed.status).toBe(202);
      expect(failed.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(await UserModel.countDocuments()).toBe(1);
      const attemptedToken = emailSender.attempted[0]?.verificationToken;
      expect(attemptedToken).toBeDefined();

      const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
      expect(raw?.status).toBe('pending');
      expect(raw?.emailVerified).toBe(false);
      expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(attemptedToken!));

      const messages = errorSpy.mock.calls.map((call) => call[1]);
      expect(messages).toContain('Verification email delivery failed; pending registration cleanup threw an error');
      expect(messages).not.toContain('Verification email delivery failed; pending registration rolled back');
      expect(messages).not.toContain(
        'Verification email delivery failed; pending registration cleanup returned false'
      );
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: expect.any(String),
          errorCode: 'EMAIL_DELIVERY_FAILED',
          errorName: 'Error'
        }),
        'Verification email delivery failed; pending registration cleanup threw an error'
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(attemptedToken!);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('SMTP');
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('simulated cleanup failure');
    } finally {
      errorSpy.mockRestore();
      deleteSpy.mockRestore();
    }

    emailSender.failure = null;
    const retry = await request(app).post('/api/v1/auth/register').send(registrationPayload());
    expect(retry.status).toBe(202);
    expect(retry.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
    expect(emailSender.messages).toHaveLength(1);
    const recoveryToken = emailSender.messages[0]!.verificationToken;
    const recovered = await UserModel.collection.findOne({ email: 'sara@example.com' });
    expect(recovered?.emailVerificationTokenHash).toBe(hashVerificationToken(recoveryToken));
    const verified = await request(app).post('/api/v1/auth/verify-email').send({ token: recoveryToken });
    expect(verified.status).toBe(200);
  });

  it('logs when post-delivery recovery rotation returns null without exposing tokens and keeps the previous token usable', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    const rotateSpy = vi
      .spyOn(UserModel, 'findOneAndUpdate')
      .mockImplementationOnce(() => ({ exec: async () => null }) as never);
    const { token: initialToken } = await registerAndCaptureToken();

    try {
      const recovery = await request(app).post('/api/v1/auth/register').send(registrationPayload());
      expect(recovery.status).toBe(202);
      expect(recovery.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
      expect(emailSender.messages).toHaveLength(2);
      const deliveredRecoveryToken = emailSender.messages[1]!.verificationToken;

      expect(rotateSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ userId: expect.any(String), reason: 'ROTATION_NOT_APPLIED' }),
        'Verification email recovery delivered but token rotation did not apply; account remains eligible for retry'
      );
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(initialToken);
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(deliveredRecoveryToken);

      const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
      expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(initialToken));
      const deliveredVerification = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: deliveredRecoveryToken });
      expect(deliveredVerification.status).toBe(400);
      const initialVerification = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: initialToken });
      expect(initialVerification.status).toBe(200);
    } finally {
      warnSpy.mockRestore();
      rotateSpy.mockRestore();
    }
  });

  it('logs safely when post-delivery recovery rotation throws without exposing tokens and keeps the previous token usable', async () => {
    const errorSpy = vi.spyOn(logger, 'error');
    const rotateSpy = vi.spyOn(UserModel, 'findOneAndUpdate').mockImplementationOnce(
      () =>
        ({
          exec: async () => {
            throw new Error('simulated rotation persistence failure');
          }
        }) as never
    );
    const { token: initialToken } = await registerAndCaptureToken();

    try {
      const recovery = await request(app).post('/api/v1/auth/register').send(registrationPayload());
      expect(recovery.status).toBe(202);
      expect(recovery.body).toEqual(GENERIC_REGISTRATION_RESPONSE);
      expect(emailSender.messages).toHaveLength(2);
      const deliveredRecoveryToken = emailSender.messages[1]!.verificationToken;

      expect(rotateSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: expect.any(String),
          reason: 'ROTATION_FAILED',
          errorName: 'Error'
        }),
        'Verification email recovery delivered but token rotation failed; account remains eligible for retry'
      );
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(initialToken);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(deliveredRecoveryToken);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('simulated rotation persistence failure');

      const raw = await UserModel.collection.findOne({ email: 'sara@example.com' });
      expect(raw?.emailVerificationTokenHash).toBe(hashVerificationToken(initialToken));
      const deliveredVerification = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: deliveredRecoveryToken });
      expect(deliveredVerification.status).toBe(400);
      const initialVerification = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: initialToken });
      expect(initialVerification.status).toBe(200);
    } finally {
      errorSpy.mockRestore();
      rotateSpy.mockRestore();
    }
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
