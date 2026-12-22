import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  REFRESH_SESSION_REVOCATION_REASONS,
  type RefreshSessionRevocationReason
} from '../types/identity.types.js';

function redactTokenHash(_doc: unknown, ret: Record<string, unknown>): void {
  delete ret.tokenHash;
}

const refreshSessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, trim: true, select: false },
    familyId: { type: String, required: true, trim: true, minlength: 1, maxlength: 128 },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date },
    revokedAt: { type: Date },
    revocationReason: { type: String, enum: REFRESH_SESSION_REVOCATION_REASONS },
    replacedBySessionId: { type: Schema.Types.ObjectId, ref: 'RefreshSession' },
    userAgent: { type: String, maxlength: 512 },
    ipAddress: { type: String, trim: true, maxlength: 64 },
    lastUsedAt: { type: Date },
    cleanupAt: { type: Date }
  },
  {
    // Group 1 schema contract defines createdAt only for refresh sessions.
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'refreshSessions',
    versionKey: false,
    strict: 'throw',
    toJSON: { transform: redactTokenHash },
    toObject: { transform: redactTokenHash }
  }
);

refreshSessionSchema.index({ tokenHash: 1 }, { unique: true });
refreshSessionSchema.index({ userId: 1, createdAt: -1 });
refreshSessionSchema.index({ familyId: 1 });
// Expiration is enforced by application logic; this ordinary index supports expiry queries.
refreshSessionSchema.index({ expiresAt: 1 });
// cleanupAt records the retention timestamp only. No TTL index is defined until an approved
// retention policy is configured; session records must never be deleted automatically for now.

export interface RefreshSession {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  consumedAt?: Date;
  revokedAt?: Date;
  revocationReason?: RefreshSessionRevocationReason;
  replacedBySessionId?: Types.ObjectId;
  userAgent?: string;
  ipAddress?: string;
  createdAt: Date;
  lastUsedAt?: Date;
  cleanupAt?: Date;
}

export type RefreshSessionDocument = HydratedDocument<RefreshSession>;
export const RefreshSessionModel = model<RefreshSession>('RefreshSession', refreshSessionSchema);
export { refreshSessionSchema };
