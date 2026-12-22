import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase } from '../../../infrastructure/database/connect.js';
import { cleanupMongoTestDatabase } from '../../../test/integration-helpers.js';
import { RefreshSessionModel } from '../models/refresh-session.model.js';
import { UserModel } from '../models/user.model.js';
import type { CreateRefreshSessionInput } from './refresh-session.repository.js';
import * as refreshSessionRepository from './refresh-session.repository.js';
import * as userRepository from './user.repository.js';

const future = (offsetMs = 60 * 60 * 1000): Date => new Date(Date.now() + offsetMs);

function sessionInput(userId: Types.ObjectId, overrides: Partial<CreateRefreshSessionInput> = {}): CreateRefreshSessionInput {
  return {
    userId,
    tokenHash: 'hash-token-1',
    familyId: 'family-1',
    expiresAt: future(),
    userAgent: 'vitest-agent',
    ipAddress: '127.0.0.1',
    ...overrides
  };
}

let userId: Types.ObjectId;

beforeAll(async () => {
  await connectDatabase();
  await UserModel.init();
  await RefreshSessionModel.init();
});

beforeEach(async () => {
  await RefreshSessionModel.deleteMany({});
  await UserModel.deleteMany({});
  const user = await userRepository.createCustomer({
    firstName: 'Omar',
    lastName: 'Hassan',
    email: `omar-${Date.now()}@example.com`,
    passwordHash: '$argon2id$test-hash'
  });
  userId = user._id;
});

afterAll(async () => {
  await disconnectDatabase();
  await cleanupMongoTestDatabase();
});

describe('RefreshSession persistence', () => {
  it('persists hashed-only session records and hides tokenHash by default', async () => {
    const created = await refreshSessionRepository.create(sessionInput(userId));

    expect(created.userId.equals(userId)).toBe(true);
    expect(created.familyId).toBe('family-1');
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created).not.toHaveProperty('updatedAt');

    const ordinary = await refreshSessionRepository.findById(created._id);
    expect(ordinary).not.toBeNull();
    expect(ordinary?.tokenHash).toBeUndefined();

    const byToken = await refreshSessionRepository.findByTokenHash('hash-token-1');
    expect(byToken?.tokenHash).toBeUndefined();
    expect(byToken?._id.equals(created._id)).toBe(true);

    const withToken = await refreshSessionRepository.findByTokenHash('hash-token-1', {
      includeTokenHash: true
    });
    expect(withToken?.tokenHash).toBe('hash-token-1');

    expect(created.toJSON()).not.toHaveProperty('tokenHash');
  });

  it('rejects duplicate token hashes safely', async () => {
    await refreshSessionRepository.create(sessionInput(userId));

    await expect(
      refreshSessionRepository.create(sessionInput(userId, { familyId: 'family-2' }))
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'REFRESH_SESSION_CONFLICT'
    });
    expect(await RefreshSessionModel.countDocuments()).toBe(1);
  });

  it('validates required data before persistence', async () => {
    const invalid = new RefreshSessionModel({
      userId,
      tokenHash: 'hash-invalid',
      familyId: 'family-invalid',
      expiresAt: new Date('not-a-date'),
      revocationReason: 'unknown_reason'
    });

    await expect(invalid.save()).rejects.toThrow();
    expect(await RefreshSessionModel.countDocuments()).toBe(0);
  });

  it('distinguishes active, expired, consumed, and revoked sessions', async () => {
    const active = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'hash-active', expiresAt: future(120_000) })
    );
    await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'hash-expired', expiresAt: future(-60_000) })
    );
    const consumed = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'hash-consumed', familyId: 'family-2' })
    );
    await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'hash-revoked', familyId: 'family-3' })
    );

    await refreshSessionRepository.markConsumed(consumed._id, { consumedAt: new Date() });
    const revoked = await refreshSessionRepository.findByTokenHash('hash-revoked');
    expect(revoked).not.toBeNull();
    await refreshSessionRepository.revokeSession(revoked!._id, {
      revokedAt: new Date(),
      revocationReason: 'logout'
    });

    const activeSessions = await refreshSessionRepository.findActiveByUserId(userId);
    expect(activeSessions.map((session) => session._id.toString())).toEqual([active._id.toString()]);
    expect(await refreshSessionRepository.findActiveByUserId(userId, future(180_000))).toEqual([]);
  });

  it('records consumption, replacement link, revocation metadata, and cleanup timestamp', async () => {
    const original = await refreshSessionRepository.create(sessionInput(userId));
    const replacement = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'hash-token-2', familyId: 'family-1' })
    );

    const consumedAt = new Date();
    const consumed = await refreshSessionRepository.markConsumed(original._id, {
      consumedAt,
      replacedBySessionId: replacement._id
    });
    expect(consumed?.consumedAt?.toISOString()).toBe(consumedAt.toISOString());
    expect(consumed?.replacedBySessionId?.equals(replacement._id)).toBe(true);
    expect(await refreshSessionRepository.markConsumed(original._id, { consumedAt: new Date() })).toBeNull();

    const revokedAt = new Date();
    const cleanupAt = future(7 * 24 * 60 * 60 * 1000);
    const revoked = await refreshSessionRepository.revokeSession(replacement._id, {
      revokedAt,
      revocationReason: 'rotated',
      cleanupAt
    });
    expect(revoked?.revokedAt?.toISOString()).toBe(revokedAt.toISOString());
    expect(revoked?.revocationReason).toBe('rotated');
    expect(revoked?.cleanupAt?.toISOString()).toBe(cleanupAt.toISOString());

    expect(
      await refreshSessionRepository.revokeSession(replacement._id, {
        revokedAt: new Date(),
        revocationReason: 'logout'
      })
    ).toBeNull();

    const active = await refreshSessionRepository.findByTokenHash('hash-token-2', { includeTokenHash: true });
    expect(active?.revocationReason).toBe('rotated');
  });

  it('revokes an entire token family for reuse handling without affecting other families', async () => {
    const first = await refreshSessionRepository.create(sessionInput(userId, { tokenHash: 'fam1-a', familyId: 'family-1' }));
    const second = await refreshSessionRepository.create(sessionInput(userId, { tokenHash: 'fam1-b', familyId: 'family-1' }));
    await refreshSessionRepository.create(sessionInput(userId, { tokenHash: 'fam2-a', familyId: 'family-2' }));

    await refreshSessionRepository.markConsumed(first._id, {
      consumedAt: new Date(),
      replacedBySessionId: second._id
    });
    const reusedAt = new Date();
    const revokedCount = await refreshSessionRepository.revokeFamily('family-1', {
      revokedAt: reusedAt,
      revocationReason: 'reuse_detected'
    });

    expect(revokedCount).toBe(2);
    const familyOne = await refreshSessionRepository.findByFamilyId('family-1');
    expect(familyOne).toHaveLength(2);
    for (const session of familyOne) {
      expect(session.revokedAt?.toISOString()).toBe(reusedAt.toISOString());
      expect(session.revocationReason).toBe('reuse_detected');
    }

    const familyTwo = await refreshSessionRepository.findByFamilyId('family-2');
    expect(familyTwo).toHaveLength(1);
    expect(familyTwo[0]?.revokedAt).toBeUndefined();
    expect(familyTwo[0]?.revocationReason).toBeUndefined();
  });

  it('rolls back replacement creation, consumption, and last-used update when a rotation transaction aborts', async () => {
    const original = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'tx-original', familyId: 'tx-family' })
    );
    const replacementId = new Types.ObjectId();
    const transactionSession = await mongoose.startSession();

    try {
      transactionSession.startTransaction();

      await refreshSessionRepository.create(
        sessionInput(userId, {
          sessionId: replacementId,
          tokenHash: 'tx-replacement',
          familyId: 'tx-family'
        }),
        { session: transactionSession }
      );

      const consumed = await refreshSessionRepository.markConsumed(
        original._id,
        { consumedAt: new Date(), replacedBySessionId: replacementId },
        { session: transactionSession }
      );
      expect(consumed).not.toBeNull();

      await refreshSessionRepository.touchLastUsed(original._id, new Date(), {
        session: transactionSession
      });

      await transactionSession.abortTransaction();
    } finally {
      await transactionSession.endSession();
    }

    expect(await RefreshSessionModel.countDocuments({ _id: replacementId })).toBe(0);
    const originalAfterRollback = await refreshSessionRepository.findById(original._id);
    expect(originalAfterRollback?.consumedAt).toBeUndefined();
    expect(originalAfterRollback?.replacedBySessionId).toBeUndefined();
    expect(originalAfterRollback?.lastUsedAt).toBeUndefined();
  });

  it('commits replacement creation, consumption, and last-used update atomically', async () => {
    const original = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'tx-commit-original', familyId: 'tx-commit-family' })
    );
    const replacementId = new Types.ObjectId();
    const consumedAt = new Date();
    const transactionSession = await mongoose.startSession();

    try {
      await transactionSession.withTransaction(async () => {
        await refreshSessionRepository.create(
          sessionInput(userId, {
            sessionId: replacementId,
            tokenHash: 'tx-commit-replacement',
            familyId: 'tx-commit-family'
          }),
          { session: transactionSession }
        );

        const consumed = await refreshSessionRepository.markConsumed(
          original._id,
          { consumedAt, replacedBySessionId: replacementId },
          { session: transactionSession }
        );
        expect(consumed).not.toBeNull();

        await refreshSessionRepository.touchLastUsed(original._id, consumedAt, {
          session: transactionSession
        });
      });
    } finally {
      await transactionSession.endSession();
    }

    const replacement = await refreshSessionRepository.findById(replacementId);
    expect(replacement).not.toBeNull();
    const originalAfterCommit = await refreshSessionRepository.findById(original._id);
    expect(originalAfterCommit?.consumedAt?.toISOString()).toBe(consumedAt.toISOString());
    expect(originalAfterCommit?.replacedBySessionId?.toString()).toBe(replacementId.toString());
    expect(originalAfterCommit?.lastUsedAt?.toISOString()).toBe(consumedAt.toISOString());
  });

  it('supports last-used tracking and family ordering', async () => {
    const first = await refreshSessionRepository.create(sessionInput(userId, { tokenHash: 'order-a' }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await refreshSessionRepository.create(sessionInput(userId, { tokenHash: 'order-b' }));

    const family = await refreshSessionRepository.findByFamilyId('family-1');
    expect(family.map((session) => session._id.toString())).toEqual([
      first._id.toString(),
      second._id.toString()
    ]);

    const lastUsedAt = new Date();
    const touched = await refreshSessionRepository.touchLastUsed(second._id, lastUsedAt);
    expect(touched?.lastUsedAt?.toISOString()).toBe(lastUsedAt.toISOString());
  });

  it('stores only the provided token hash and never a raw token', async () => {
    const created = await refreshSessionRepository.create(
      sessionInput(userId, { tokenHash: 'sha256:stored-token-hash-value' })
    );

    const raw = await RefreshSessionModel.collection.findOne({ _id: created._id });
    expect(raw).not.toBeNull();
    expect(raw?.tokenHash).toBe('sha256:stored-token-hash-value');

    // Ordinary model queries omit tokenHash; the raw document is the only place it exists.
    const ordinary = await refreshSessionRepository.findById(created._id);
    expect(ordinary?.tokenHash).toBeUndefined();
  });

  it('creates the approved indexes with no TTL index configured', async () => {
    const indexes = await RefreshSessionModel.collection.indexes();

    const tokenIndex = indexes.find(
      (index) => index.unique === true && Object.keys(index.key).length === 1 && index.key.tokenHash === 1
    );
    const userIndex = indexes.find(
      (index) => index.key.userId === 1 && index.key.createdAt === -1
    );
    const familyIndex = indexes.find(
      (index) => Object.keys(index.key).length === 1 && index.key.familyId === 1
    );
    const expiresIndex = indexes.find(
      (index) => Object.keys(index.key).length === 1 && index.key.expiresAt === 1
    );

    expect(tokenIndex).toBeDefined();
    expect(userIndex).toBeDefined();
    expect(familyIndex).toBeDefined();
    expect(expiresIndex).toBeDefined();
    expect(expiresIndex?.expireAfterSeconds).toBeUndefined();
    expect(indexes.some((index) => index.expireAfterSeconds !== undefined)).toBe(false);
  });

  it('persists expired and revoked sessions for investigation instead of auto-deleting them', async () => {
    const expiredRecord = await refreshSessionRepository.create(
      sessionInput(userId, {
        tokenHash: 'hash-expired-retained',
        expiresAt: future(-24 * 60 * 60 * 1000),
        cleanupAt: future(-60 * 60 * 1000)
      })
    );

    const raw = await RefreshSessionModel.collection.findOne({ _id: expiredRecord._id });
    expect(raw).not.toBeNull();
    expect(raw?.cleanupAt?.toISOString()).toBe(expiredRecord.cleanupAt?.toISOString());
    // Even a cleanupAt in the past must not remove the record while no TTL policy is enabled.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await RefreshSessionModel.countDocuments({ _id: expiredRecord._id })).toBe(1);
  });
});
