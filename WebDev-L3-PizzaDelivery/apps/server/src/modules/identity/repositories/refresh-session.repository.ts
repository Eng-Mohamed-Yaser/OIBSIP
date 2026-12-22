import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { RefreshSessionModel, type RefreshSessionDocument } from '../models/refresh-session.model.js';
import type { RefreshSessionRevocationReason } from '../types/identity.types.js';
import { isDuplicateKeyError } from './mongo-errors.js';

export interface CreateRefreshSessionInput {
  sessionId?: Types.ObjectId;
  userId: Types.ObjectId | string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  userAgent?: string;
  ipAddress?: string;
  cleanupAt?: Date;
}

export interface WriteOptions {
  session?: ClientSession;
}

export interface TokenHashOptions {
  includeTokenHash?: boolean;
}

export interface ConsumeSessionInput {
  consumedAt: Date;
  replacedBySessionId?: Types.ObjectId | string;
}

export interface RevokeSessionInput {
  revokedAt: Date;
  revocationReason: RefreshSessionRevocationReason;
  cleanupAt?: Date;
}

function isObjectIdString(value: string): boolean {
  return Types.ObjectId.isValid(value);
}

function buildSessionUpdate(input: RevokeSessionInput | ConsumeSessionInput): Record<string, unknown> {
  const update: Record<string, unknown> = {};
  if ('revokedAt' in input) {
    update.revokedAt = input.revokedAt;
    update.revocationReason = input.revocationReason;
    if (input.cleanupAt !== undefined) update.cleanupAt = input.cleanupAt;
  }
  if ('consumedAt' in input) {
    update.consumedAt = input.consumedAt;
    if (input.replacedBySessionId !== undefined) update.replacedBySessionId = input.replacedBySessionId;
  }
  return update;
}

export async function create(
  input: CreateRefreshSessionInput,
  options: WriteOptions = {}
): Promise<RefreshSessionDocument> {
  const document = {
    ...(input.sessionId === undefined ? {} : { _id: input.sessionId }),
    userId: input.userId,
    tokenHash: input.tokenHash,
    familyId: input.familyId,
    expiresAt: input.expiresAt,
    ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
    ...(input.ipAddress === undefined ? {} : { ipAddress: input.ipAddress }),
    ...(input.cleanupAt === undefined ? {} : { cleanupAt: input.cleanupAt })
  };

  try {
    const [session] = await RefreshSessionModel.create([document], options.session ? { session: options.session } : {});
    if (!session) throw new Error('Refresh session creation returned no document');
    return session;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'Refresh session already exists', 'REFRESH_SESSION_CONFLICT');
    }
    throw error;
  }
}

export async function findByTokenHash(
  tokenHash: string,
  options: TokenHashOptions = {}
): Promise<RefreshSessionDocument | null> {
  let query = RefreshSessionModel.findOne({ tokenHash });
  if (options.includeTokenHash) {
    query = query.select('+tokenHash');
  }
  return query.exec();
}

export async function findById(
  sessionId: string | Types.ObjectId,
  options: TokenHashOptions = {}
): Promise<RefreshSessionDocument | null> {
  if (typeof sessionId === 'string' && !isObjectIdString(sessionId)) return null;

  let query = RefreshSessionModel.findById(sessionId);
  if (options.includeTokenHash) {
    query = query.select('+tokenHash');
  }
  return query.exec();
}

export async function findByFamilyId(familyId: string): Promise<RefreshSessionDocument[]> {
  return RefreshSessionModel.find({ familyId }).sort({ createdAt: 1 }).exec();
}

export async function findActiveByUserId(
  userId: string | Types.ObjectId,
  now: Date = new Date()
): Promise<RefreshSessionDocument[]> {
  if (typeof userId === 'string' && !isObjectIdString(userId)) return [];
  return RefreshSessionModel.find({
    userId,
    consumedAt: { $exists: false },
    revokedAt: { $exists: false },
    expiresAt: { $gt: now }
  })
    .sort({ createdAt: -1 })
    .exec();
}

// Consumes an unconsumed, unrevoked session. Returns null when the session is no longer consumable.
export async function markConsumed(
  sessionId: string | Types.ObjectId,
  input: ConsumeSessionInput,
  options: WriteOptions = {}
): Promise<RefreshSessionDocument | null> {
  if (typeof sessionId === 'string' && !isObjectIdString(sessionId)) return null;
  return RefreshSessionModel.findOneAndUpdate(
    { _id: sessionId, consumedAt: { $exists: false }, revokedAt: { $exists: false } },
    { $set: buildSessionUpdate(input) },
    {
      returnDocument: 'after',
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
}

// Revokes a single unrevoked session. Returns null when the session was already revoked.
export async function revokeSession(
  sessionId: string | Types.ObjectId,
  input: RevokeSessionInput,
  options: WriteOptions = {}
): Promise<RefreshSessionDocument | null> {
  if (typeof sessionId === 'string' && !isObjectIdString(sessionId)) return null;
  return RefreshSessionModel.findOneAndUpdate(
    { _id: sessionId, revokedAt: { $exists: false } },
    { $set: buildSessionUpdate(input) },
    {
      returnDocument: 'after',
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
}

// Revokes every not-yet-revoked session for a user (used when a password reset invalidates all
// existing sessions). Returns the number of sessions revoked.
export async function revokeAllForUser(
  userId: string | Types.ObjectId,
  input: RevokeSessionInput,
  options: WriteOptions = {}
): Promise<number> {
  if (typeof userId === 'string' && !isObjectIdString(userId)) return 0;
  const result = await RefreshSessionModel.updateMany(
    { userId, revokedAt: { $exists: false } },
    { $set: buildSessionUpdate(input) },
    {
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
  return result.modifiedCount;
}

// Revokes every not-yet-revoked session in a rotation family (used when token reuse is detected).
export async function revokeFamily(
  familyId: string,
  input: RevokeSessionInput,
  options: WriteOptions = {}
): Promise<number> {
  const result = await RefreshSessionModel.updateMany(
    { familyId, revokedAt: { $exists: false } },
    { $set: buildSessionUpdate(input) },
    {
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
  return result.modifiedCount;
}

export async function touchLastUsed(
  sessionId: string | Types.ObjectId,
  lastUsedAt: Date = new Date(),
  options: WriteOptions = {}
): Promise<RefreshSessionDocument | null> {
  if (typeof sessionId === 'string' && !isObjectIdString(sessionId)) return null;
  return RefreshSessionModel.findByIdAndUpdate(
    sessionId,
    { $set: { lastUsedAt } },
    {
      returnDocument: 'after',
      runValidators: true,
      ...(options.session ? { session: options.session } : {})
    }
  ).exec();
}
