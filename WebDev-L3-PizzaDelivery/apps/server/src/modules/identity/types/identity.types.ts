import type { AccountStatus, UserRole } from '@oibsip/shared-types';

export const USER_ROLES = ['customer', 'admin'] as const satisfies readonly UserRole[];
export const ACCOUNT_STATUSES = ['pending', 'active', 'suspended'] as const satisfies readonly AccountStatus[];
export const LANGUAGES = ['en', 'ar'] as const;
export const THEMES = ['light', 'dark'] as const;

export const REFRESH_SESSION_REVOCATION_REASONS = [
  'rotated',
  'logout',
  'password_changed',
  'admin_action',
  'reuse_detected'
] as const;

export type Language = (typeof LANGUAGES)[number];
export type Theme = (typeof THEMES)[number];
export type RefreshSessionRevocationReason = (typeof REFRESH_SESSION_REVOCATION_REASONS)[number];
