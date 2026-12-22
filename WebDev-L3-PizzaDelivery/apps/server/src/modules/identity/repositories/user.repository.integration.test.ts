import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../../test/integration-helpers.js';
import { UserModel, type UserDocument } from '../models/user.model.js';
import type { CreateCustomerInput } from './user.repository.js';
import * as userRepository from './user.repository.js';

function validCustomerInput(overrides: Partial<CreateCustomerInput> = {}): CreateCustomerInput {
  return {
    firstName: 'Sara',
    lastName: 'Ali',
    email: 'Sara@Example.com',
    passwordHash: '$argon2id$test-hash',
    ...overrides
  };
}

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('User persistence', () => {
  it('creates normalized customers with default account state', async () => {
    const created = await userRepository.createCustomer(
      validCustomerInput({ email: '  Sara@Example.COM ' })
    );

    expect(created.email).toBe('sara@example.com');
    expect(created.role).toBe('customer');
    expect(created.status).toBe('pending');
    expect(created.emailVerified).toBe(false);
    expect(created.preferredLanguage).toBe('en');
    expect(created.preferredTheme).toBe('light');
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);
  });

  it('rejects duplicate emails regardless of casing and trims safely', async () => {
    await userRepository.createCustomer(validCustomerInput({ email: 'Customer@Example.com' }));

    await expect(
      userRepository.createCustomer(validCustomerInput({ email: 'customer@EXAMPLE.com' }))
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'EMAIL_ALREADY_EXISTS'
    });
    expect(await UserModel.countDocuments()).toBe(1);
    expect(await userRepository.existsByEmail(' CUSTOMER@example.com ')).toBe(true);
  });

  it('enforces the unique email index at the database level', async () => {
    const indexes = await UserModel.collection.indexes();
    const emailIndex = indexes.find(
      (index) => index.unique === true && Object.keys(index.key).length === 1 && index.key.email === 1
    );
    expect(emailIndex).toBeDefined();

    await userRepository.createCustomer(validCustomerInput({ email: 'first@example.com' }));
    const duplicate = new UserModel(validCustomerInput({ email: 'FIRST@example.com' }));

    await expect(duplicate.save()).rejects.toMatchObject({ code: 11000 });
  });

  it('prevents public/customer creation from assigning admin role or elevated state', async () => {
    // Simulates untrusted runtime input carrying extra properties.
    const untrustedInput = {
      ...validCustomerInput(),
      role: 'admin',
      status: 'active',
      emailVerified: true
    };

    const created = await userRepository.createCustomer(untrustedInput);

    expect(created.role).toBe('customer');
    expect(created.status).toBe('pending');
    expect(created.emailVerified).toBe(false);

    // Verify the persisted record, not only the in-memory document, is a customer account.
    const raw = await UserModel.collection.findOne({ _id: created._id });
    expect(raw?.role).toBe('customer');
    expect(raw?.status).toBe('pending');
    expect(raw?.emailVerified).toBe(false);
  });

  it('exposes no admin creation path in the user repository', () => {
    const exportedFunctions = Object.keys(userRepository);
    expect(exportedFunctions).not.toContain('createAdmin');
    expect(new Set(exportedFunctions)).toEqual(
      new Set([
        'createCustomer',
        'findByEmail',
        'findById',
        'existsByEmail',
        'updateLastLogin',
        'verifyEmailByTokenHash',
        'findPendingVerificationRecoveryTargetByEmail',
        'rotatePendingVerificationTokenByEmail',
        'deletePendingUnverifiedUser',
        'findPasswordResetTargetByEmail',
        'rotatePasswordResetTokenByEmail',
        'consumePasswordResetTokenAndUpdatePassword'
      ])
    );
  });

  it('excludes sensitive fields from ordinary queries but returns them only when requested', async () => {
    const created = await userRepository.createCustomer(validCustomerInput());
    const saved = await UserModel.findById(created._id).select('+emailVerificationTokenHash +passwordResetTokenHash');
    expect(saved).not.toBeNull();
    saved!.emailVerificationTokenHash = 'verification-token-hash';
    saved!.passwordResetTokenHash = 'reset-token-hash';
    await saved!.save();

    const ordinaryByEmail = await userRepository.findByEmail('sara@example.com');
    expect(ordinaryByEmail).not.toBeNull();
    expect(ordinaryByEmail?.passwordHash).toBeUndefined();
    expect(ordinaryByEmail?.emailVerificationTokenHash).toBeUndefined();
    expect(ordinaryByEmail?.passwordResetTokenHash).toBeUndefined();

    const ordinaryById = await userRepository.findById(created._id);
    expect(ordinaryById?.passwordHash).toBeUndefined();

    const sensitive = await userRepository.findByEmail('sara@example.com', {
      includeSensitiveFields: true
    });
    expect(sensitive?.passwordHash).toBe('$argon2id$test-hash');
    expect(sensitive?.emailVerificationTokenHash).toBe('verification-token-hash');
    expect(sensitive?.passwordResetTokenHash).toBe('reset-token-hash');

    const serialized = ordinaryByEmail?.toJSON();
    expect(serialized).not.toHaveProperty('passwordHash');
    expect(serialized).not.toHaveProperty('emailVerificationTokenHash');
    expect(serialized).not.toHaveProperty('passwordResetTokenHash');
  });

  it('rejects duplicate partial verification/password-reset token hashes', async () => {
    async function createWithVerificationToken(email: string, tokenHash?: string): Promise<UserDocument> {
      const user = new UserModel({
        ...validCustomerInput({ email }),
        ...(tokenHash === undefined ? {} : { emailVerificationTokenHash: tokenHash })
      });
      return user.save();
    }

    // Users without tokens do not collide on the partial unique index.
    await createWithVerificationToken('one@example.com');
    await createWithVerificationToken('two@example.com');
    await createWithVerificationToken('three@example.com', 'shared-verification-hash');

    await expect(createWithVerificationToken('four@example.com', 'shared-verification-hash')).rejects.toMatchObject({
      code: 11000
    });
  });

  it('atomically verifies a pending user and clears verification credentials', async () => {
    const now = new Date('2026-12-22T10:00:00.000Z');
    const created = await userRepository.createCustomer(
      validCustomerInput({
        emailVerificationTokenHash: 'verification-hash-1',
        emailVerificationExpiresAt: new Date(now.getTime() + 60_000)
      })
    );

    const verified = await userRepository.verifyEmailByTokenHash('verification-hash-1', now);

    expect(verified).not.toBeNull();
    expect(verified?.status).toBe('active');
    expect(verified?.emailVerified).toBe(true);
    expect(verified?.emailVerificationTokenHash).toBeUndefined();
    expect(verified?.emailVerificationExpiresAt).toBeUndefined();

    const raw = await UserModel.collection.findOne({ _id: created._id });
    expect(raw?.status).toBe('active');
    expect(raw?.emailVerified).toBe(true);
    expect(raw?.emailVerificationTokenHash).toBeUndefined();
    expect(raw?.emailVerificationExpiresAt).toBeUndefined();
  });

  it('rejects invalid, expired, reused, and suspended verification attempts without activating', async () => {
    const now = new Date('2026-12-22T10:00:00.000Z');

    expect(await userRepository.verifyEmailByTokenHash('unknown-hash', now)).toBeNull();

    const expiredUser = await userRepository.createCustomer(
      validCustomerInput({
        email: 'expired@example.com',
        emailVerificationTokenHash: 'expired-hash',
        emailVerificationExpiresAt: now
      })
    );
    expect(await userRepository.verifyEmailByTokenHash('expired-hash', now)).toBeNull();
    const rawExpired = await UserModel.collection.findOne({ _id: expiredUser._id });
    expect(rawExpired?.status).toBe('pending');
    expect(rawExpired?.emailVerified).toBe(false);
    expect(rawExpired?.emailVerificationTokenHash).toBe('expired-hash');

    const reusedUser = await userRepository.createCustomer(
      validCustomerInput({
        email: 'reused@example.com',
        emailVerificationTokenHash: 'single-use-hash',
        emailVerificationExpiresAt: new Date(now.getTime() + 60_000)
      })
    );
    expect(await userRepository.verifyEmailByTokenHash('single-use-hash', now)).not.toBeNull();
    expect(await userRepository.verifyEmailByTokenHash('single-use-hash', now)).toBeNull();
    expect((await UserModel.collection.findOne({ _id: reusedUser._id }))?.status).toBe('active');

    const suspendedUser = await userRepository.createCustomer(
      validCustomerInput({
        email: 'suspended@example.com',
        emailVerificationTokenHash: 'suspended-hash',
        emailVerificationExpiresAt: new Date(now.getTime() + 60_000)
      })
    );
    await UserModel.collection.updateOne({ _id: suspendedUser._id }, { $set: { status: 'suspended' } });

    expect(await userRepository.verifyEmailByTokenHash('suspended-hash', now)).toBeNull();
    const rawSuspended = await UserModel.collection.findOne({ _id: suspendedUser._id });
    expect(rawSuspended?.status).toBe('suspended');
    expect(rawSuspended?.emailVerified).toBe(false);
    expect(rawSuspended?.emailVerificationTokenHash).toBe('suspended-hash');
  });

  it('allows only one winner when verification is attempted concurrently', async () => {
    const now = new Date('2026-12-22T10:00:00.000Z');
    await userRepository.createCustomer(
      validCustomerInput({
        emailVerificationTokenHash: 'concurrent-hash',
        emailVerificationExpiresAt: new Date(now.getTime() + 60_000)
      })
    );

    const results = await Promise.all(
      Array.from({ length: 5 }, () => userRepository.verifyEmailByTokenHash('concurrent-hash', now))
    );

    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await UserModel.countDocuments({ status: 'active', emailVerified: true })).toBe(1);
  });

  it('looks up recovery targets and rotates verification credentials only for a pending unverified account', async () => {
    const originalExpiry = new Date(Date.now() + 60_000);
    const pending = await userRepository.createCustomer(
      validCustomerInput({
        email: '  Pending@Example.COM ',
        emailVerificationTokenHash: 'old-pending-hash',
        emailVerificationExpiresAt: originalExpiry,
        preferredLanguage: 'ar',
        preferredTheme: 'dark'
      })
    );
    const nextExpiry = new Date(Date.now() + 120_000);

    expect(await userRepository.findPendingVerificationRecoveryTargetByEmail(' PENDING@example.com ')).toEqual({
      userId: pending._id,
      email: 'pending@example.com',
      firstName: 'Sara'
    });
    expect(await userRepository.findPendingVerificationRecoveryTargetByEmail('missing@example.com')).toBeNull();

    const target = await userRepository.rotatePendingVerificationTokenByEmail(
      ' PENDING@example.com ',
      'new-pending-hash',
      nextExpiry
    );

    expect(target).toEqual({
      userId: pending._id,
      email: 'pending@example.com',
      firstName: 'Sara'
    });
    const rawPending = await UserModel.collection.findOne({ _id: pending._id });
    expect(rawPending?.emailVerificationTokenHash).toBe('new-pending-hash');
    expect(rawPending?.emailVerificationExpiresAt).toEqual(nextExpiry);
    expect(rawPending?.passwordHash).toBe('$argon2id$test-hash');
    expect(rawPending?.firstName).toBe('Sara');
    expect(rawPending?.lastName).toBe('Ali');
    expect(rawPending?.status).toBe('pending');
    expect(rawPending?.emailVerified).toBe(false);
    expect(rawPending?.preferredLanguage).toBe('ar');
    expect(rawPending?.preferredTheme).toBe('dark');

    const active = await userRepository.createCustomer(
      validCustomerInput({
        email: 'active@example.com',
        emailVerificationTokenHash: 'active-hash',
        emailVerificationExpiresAt: originalExpiry
      })
    );
    await UserModel.collection.updateOne({ _id: active._id }, { $set: { status: 'active', emailVerified: true } });

    expect(await userRepository.findPendingVerificationRecoveryTargetByEmail('active@example.com')).toBeNull();
    expect(
      await userRepository.rotatePendingVerificationTokenByEmail('active@example.com', 'blocked-active-hash', nextExpiry)
    ).toBeNull();
    const rawActive = await UserModel.collection.findOne({ _id: active._id });
    expect(rawActive?.emailVerificationTokenHash).toBe('active-hash');
    expect(rawActive?.emailVerificationExpiresAt).toEqual(originalExpiry);

    const suspended = await userRepository.createCustomer(
      validCustomerInput({
        email: 'suspended@example.com',
        emailVerificationTokenHash: 'suspended-hash',
        emailVerificationExpiresAt: originalExpiry
      })
    );
    await UserModel.collection.updateOne({ _id: suspended._id }, { $set: { status: 'suspended' } });

    expect(await userRepository.findPendingVerificationRecoveryTargetByEmail('suspended@example.com')).toBeNull();
    expect(
      await userRepository.rotatePendingVerificationTokenByEmail(
        'suspended@example.com',
        'blocked-suspended-hash',
        nextExpiry
      )
    ).toBeNull();
    const rawSuspended = await UserModel.collection.findOne({ _id: suspended._id });
    expect(rawSuspended?.emailVerificationTokenHash).toBe('suspended-hash');
    expect(rawSuspended?.emailVerificationExpiresAt).toEqual(originalExpiry);
  });

  it('keeps a single current token hash across concurrent rotations', async () => {
    const pending = await userRepository.createCustomer(
      validCustomerInput({
        email: 'concurrent-rotation@example.com',
        emailVerificationTokenHash: 'initial-rotation-hash',
        emailVerificationExpiresAt: new Date(Date.now() + 60_000)
      })
    );
    const expiry = new Date(Date.now() + 120_000);
    const candidateHashes = Array.from({ length: 5 }, (_, index) => `rotated-hash-${index + 1}`);

    const results = await Promise.all(
      candidateHashes.map((hash) =>
        userRepository.rotatePendingVerificationTokenByEmail('concurrent-rotation@example.com', hash, expiry)
      )
    );

    expect(results.every((result) => result?.userId.equals(pending._id))).toBe(true);
    const raw = await UserModel.collection.findOne({ _id: pending._id });
    expect(candidateHashes).toContain(raw?.emailVerificationTokenHash);
    expect(raw?.emailVerificationTokenHash).not.toBe('initial-rotation-hash');
    expect(raw?.emailVerificationExpiresAt).toEqual(expiry);

    const finalHash = raw!.emailVerificationTokenHash as string;
    expect(await userRepository.verifyEmailByTokenHash('initial-rotation-hash', new Date())).toBeNull();
    expect(await userRepository.verifyEmailByTokenHash(finalHash, new Date())).not.toBeNull();
  });

  it('deletes only the matching pending unverified registration during rollback', async () => {
    const pending = await userRepository.createCustomer(
      validCustomerInput({
        email: 'pending@example.com',
        emailVerificationTokenHash: 'rollback-hash',
        emailVerificationExpiresAt: new Date(Date.now() + 60_000)
      })
    );

    expect(await userRepository.deletePendingUnverifiedUser(pending._id, 'wrong-hash')).toBe(false);
    expect(await UserModel.collection.findOne({ _id: pending._id })).not.toBeNull();

    expect(await userRepository.deletePendingUnverifiedUser(pending._id, 'rollback-hash')).toBe(true);
    expect(await UserModel.collection.findOne({ _id: pending._id })).toBeNull();

    const active = await userRepository.createCustomer(
      validCustomerInput({
        email: 'active@example.com',
        emailVerificationTokenHash: 'active-hash',
        emailVerificationExpiresAt: new Date(Date.now() + 60_000)
      })
    );
    await UserModel.collection.updateOne({ _id: active._id }, { $set: { status: 'active', emailVerified: true } });

    expect(await userRepository.deletePendingUnverifiedUser(active._id, 'active-hash')).toBe(false);
    expect(await UserModel.collection.findOne({ _id: active._id })).not.toBeNull();
  });

  it('returns null for invalid identifiers and updates lastLoginAt', async () => {
    expect(await userRepository.findById('not-an-object-id')).toBeNull();

    const created = await userRepository.createCustomer(validCustomerInput());
    const loginAt = new Date('2026-12-22T10:00:00.000Z');
    const updated = await userRepository.updateLastLogin(created._id, loginAt);

    expect(updated?.lastLoginAt?.toISOString()).toBe(loginAt.toISOString());
  });
});
