import type { Types } from 'mongoose';
import { UserModel } from '../../identity/models/user.model.js';

export interface NotificationRecipient {
  userId: Types.ObjectId;
  email: string;
  firstName: string;
  preferredLanguage: string;
}

export type OrderOwnerRecipientSuppressionReason =
  | 'ORDER_OWNER_NOT_FOUND'
  | 'ORDER_OWNER_INACTIVE'
  | 'ORDER_OWNER_EMAIL_UNVERIFIED';

export type OrderOwnerRecipientResolution =
  | { eligible: true; recipient: NotificationRecipient }
  | {
      eligible: false;
      reason: OrderOwnerRecipientSuppressionReason;
      userId: Types.ObjectId;
    };

function toRecipient(user: {
  _id: Types.ObjectId;
  email: string;
  firstName: string;
  preferredLanguage: string;
}): NotificationRecipient {
  return {
    userId: user._id,
    email: user.email,
    firstName: user.firstName,
    preferredLanguage: user.preferredLanguage
  };
}

// Resolves the persisted order owner and reports a safe, non-PII reason when the account is not
// eligible. Only active, email-verified accounts may receive order notifications; checkout input
// is never used as a fallback address.
export async function resolveOrderOwnerRecipient(
  userId: Types.ObjectId
): Promise<OrderOwnerRecipientResolution> {
  const user = await UserModel.findById(userId)
    .select({
      _id: 1,
      email: 1,
      firstName: 1,
      preferredLanguage: 1,
      status: 1,
      emailVerified: 1
    })
    .lean()
    .exec();
  if (!user) {
    return { eligible: false, reason: 'ORDER_OWNER_NOT_FOUND', userId };
  }
  if (user.status !== 'active') {
    return { eligible: false, reason: 'ORDER_OWNER_INACTIVE', userId };
  }
  if (user.emailVerified !== true) {
    return { eligible: false, reason: 'ORDER_OWNER_EMAIL_UNVERIFIED', userId };
  }
  return { eligible: true, recipient: toRecipient(user) };
}

// Strictly eligible lookup retained for callers that only need a recipient and not the reason.
export async function findOrderOwnerRecipient(
  userId: Types.ObjectId
): Promise<NotificationRecipient | null> {
  const user = await UserModel.findOne({
    _id: userId,
    status: 'active',
    emailVerified: true
  })
    .select({ _id: 1, email: 1, firstName: 1, preferredLanguage: 1 })
    .lean()
    .exec();
  if (!user) return null;
  return toRecipient(user);
}

// Only active, email-verified administrators are eligible. Suspended/pending/unverified admins
// and all non-admin roles are excluded by the persistence query itself.
export async function findActiveVerifiedAdminRecipients(): Promise<NotificationRecipient[]> {
  const users = await UserModel.find({
    role: 'admin',
    status: 'active',
    emailVerified: true
  })
    .select({ _id: 1, email: 1, firstName: 1, preferredLanguage: 1 })
    .sort({ _id: 1 })
    .lean()
    .exec();
  return users.map(toRecipient);
}
