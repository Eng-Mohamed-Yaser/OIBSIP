import mongoose, { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { refreshSessionSchema, RefreshSessionModel, type RefreshSessionDocument } from './refresh-session.model.js';

function validSessionInput(): Record<string, unknown> {
  return {
    userId: new Types.ObjectId(),
    tokenHash: 'hashed-refresh-token',
    familyId: 'family-1',
    expiresAt: new Date(Date.now() + 60_000)
  };
}

async function validationErrorsOf(
  doc: RefreshSessionDocument
): Promise<mongoose.Error.ValidationError | null> {
  try {
    await doc.validate();
    return null;
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) return error;
    throw error;
  }
}

describe('RefreshSession model validation', () => {
  it('validates a minimal session document', async () => {
    const session = new RefreshSessionModel(validSessionInput());
    expect(await validationErrorsOf(session)).toBeNull();
  });

  it('requires userId, tokenHash, familyId, and expiresAt', async () => {
    const error = await validationErrorsOf(new RefreshSessionModel({}));

    expect(error).not.toBeNull();
    expect(Object.keys(error?.errors ?? {}).sort()).toEqual(
      ['userId', 'tokenHash', 'familyId', 'expiresAt'].sort()
    );
  });

  it('rejects invalid references, hashes, and revocation reasons', async () => {
    const error = await validationErrorsOf(
      new RefreshSessionModel({
        ...validSessionInput(),
        userId: 'not-an-object-id',
        tokenHash: '   ',
        familyId: '   ',
        revocationReason: 'expired_by_cron'
      })
    );

    expect(error?.errors.userId).toBeDefined();
    expect(error?.errors.tokenHash).toBeDefined();
    expect(error?.errors.familyId).toBeDefined();
    expect(error?.errors.revocationReason).toBeDefined();
  });

  it('rejects unknown fields instead of silently persisting them', () => {
    const input = { ...validSessionInput(), rawToken: 'raw-token' };
    expect(() => new RefreshSessionModel(input)).toThrow();
  });

  it('excludes tokenHash from ordinary selection and serialization', () => {
    expect(refreshSessionSchema.path('tokenHash')?.options.select).toBe(false);

    const session = new RefreshSessionModel(validSessionInput());
    expect(session.toJSON()).not.toHaveProperty('tokenHash');
  });

  it('defines the approved lookup indexes and no TTL index', () => {
    const indexes = refreshSessionSchema.indexes();
    const tokenIndex = indexes.find(([fields]) => fields.tokenHash === 1);
    const userIndex = indexes.find(([fields]) => fields.userId === 1 && fields.createdAt === -1);
    const familyIndex = indexes.find(([fields]) => fields.familyId === 1);
    const expiresIndex = indexes.find(
      ([fields]) => fields.expiresAt === 1 && Object.keys(fields).length === 1
    );

    expect(tokenIndex?.[1].unique).toBe(true);
    expect(userIndex).toBeDefined();
    expect(familyIndex).toBeDefined();
    expect(expiresIndex).toBeDefined();
    expect(expiresIndex?.[1].expireAfterSeconds).toBeUndefined();

    // No TTL index is approved yet: automatic deletion must not be configured for sessions.
    expect(indexes.some(([, options]) => options.expireAfterSeconds !== undefined)).toBe(false);
  });

  it('retains cleanupAt as a plain retention timestamp field', async () => {
    const cleanupAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const session = new RefreshSessionModel({ ...validSessionInput(), cleanupAt });

    expect(await validationErrorsOf(session)).toBeNull();
    expect(session.cleanupAt?.toISOString()).toBe(cleanupAt.toISOString());
  });

  it('records only createdAt as a timestamp', () => {
    expect(refreshSessionSchema.path('createdAt')).toBeDefined();
    expect(refreshSessionSchema.path('updatedAt')).toBeUndefined();
  });
});
