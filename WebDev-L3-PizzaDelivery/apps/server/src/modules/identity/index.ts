export * as refreshSessionRepository from './repositories/refresh-session.repository.js';
export * as userRepository from './repositories/user.repository.js';
export { RefreshSessionModel, refreshSessionSchema } from './models/refresh-session.model.js';
export type { RefreshSession, RefreshSessionDocument } from './models/refresh-session.model.js';
export { UserModel, userSchema } from './models/user.model.js';
export type { User, UserDocument } from './models/user.model.js';
export { createAuthRouter } from './auth.routes.js';
export { createAuthService } from './services/auth.service.js';
export type {
  AuthService,
  ForgotPasswordInput,
  ForgotPasswordResult,
  IssuedTokens,
  LoginInput,
  LoginResult,
  LogoutInput,
  LogoutResult,
  RefreshInput,
  RegisterInput,
  ResetPasswordInput,
  ResetPasswordResult,
  VerifyEmailInput
} from './services/auth.service.js';
export { authenticate, getRequestAuth } from '../../middleware/authenticate.js';
export type { AuthContext } from '../../middleware/authenticate.js';
export { authorize, authorizeRoles } from '../../middleware/authorize.js';
export {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  getRolePermissions,
  hasPermission,
  isPermission,
  isResourceOwner,
  isUserRole
} from '../../shared/security/authorization.js';
export type { Permission } from '../../shared/security/authorization.js';
export {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  readAccessTokenCookie,
  readRefreshTokenCookie,
  setAuthCookies
} from './security/cookies.js';
export { DUMMY_PASSWORD_HASH } from './security/password.js';
export {
  generateRefreshToken,
  generateSessionFamilyId,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken
} from './security/tokens.js';
export type { AccessTokenClaims } from './security/tokens.js';
export {
  buildPasswordResetUrl,
  buildVerificationUrl,
  createEmailSender,
  unconfiguredEmailSender
} from './email/email-sender.js';
export type {
  EmailSender,
  PasswordResetEmailMessage,
  VerificationEmailMessage
} from './email/email-sender.js';
export { argon2PasswordHasher } from './security/password.js';
export type { PasswordHasher } from './security/password.js';
export {
  generateVerificationToken,
  hashVerificationToken,
  verificationTokenHashesMatch
} from './security/verification-token.js';
export * from './types/identity.types.js';
