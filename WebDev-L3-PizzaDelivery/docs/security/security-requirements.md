# Security Requirements and Verification — OIBSIB

**Status:** Draft — Complements Approved Security Requirements\
**Security Baseline:** OWASP ASVS, OWASP Top 10, OWASP Cheat Sheet Series, and PortSwigger Web Security Academy.

## 1. Purpose

This document organizes the project's existing security requirements into a practical implementation and verification register.

It does not introduce a replacement security architecture.

The approved security requirements remain documented in:

- `docs/requirements/requirement.md`
- `docs/architecture/system-architecture.txt`
- `docs/engineering-standards.md`
- `docs/database/database-schema.md`
- `docs/database/database-validation.txt`

If this document conflicts with an approved source, stop and request clarification.

## 2. Security Principles

The system must:

- Enforce security controls on the backend.
- Apply least privilege.
- Validate all untrusted input.
- Enforce authentication and authorization centrally.
- Enforce resource ownership.
- Protect sensitive data at rest and in transit.
- Avoid exposing internal implementation details.
- Preserve data integrity across orders, payments, and inventory.
- Apply defense in depth.
- Record security-relevant events without logging secrets.
- Verify security-sensitive behavior through automated tests where practical.

## 3. Authentication and Account Security

### Requirements

- Passwords must be securely hashed.
- Plaintext passwords must never be stored.
- Refresh tokens and other sensitive authentication credentials must not be stored in plaintext where the approved design requires hashing.
- Authentication must be enforced by the backend.
- Public customer registration must not create administrative accounts.
- Account verification requirements must be enforced for operations that require verified accounts.
- Suspended or otherwise restricted accounts must follow approved access restrictions.
- Login, registration, password recovery, and other sensitive operations must have appropriate rate limiting.
- Token lifecycle behavior must follow the approved authentication design.

### Verification

- Verify that passwords are not stored in plaintext.
- Verify that sensitive token values are not persisted or logged in plaintext.
- Verify registration rejects caller-controlled role and account-state fields.
- Verify unverified accounts cannot perform restricted operations.
- Verify restricted accounts cannot bypass account-state checks.
- Verify authentication failures do not expose sensitive account information.
- Verify rate limits on the applicable sensitive endpoints.

### 3.1 Password recovery and reset (FR-02 — 2026-12-22)

- Endpoints: `POST /api/v1/auth/forgot-password` and `POST /api/v1/auth/reset-password`, implemented against the project-owner-approved contract in `docs/api/api-contract.md` §6.5 with the shared `authRateLimiter`.
- Token handling: reset tokens use 32 cryptographically random bytes (base64url); only the SHA-256 hash and expiry are persisted (`passwordResetTokenHash`/`passwordResetExpiresAt`); raw tokens are never stored, returned in responses, or logged. Tokens expire after `PASSWORD_RESET_TOKEN_TTL_MINUTES` (default 20) and are single-use.
- Enumeration resistance: unknown, ineligible (pending, suspended, unverified), and delivery-failure cases return the same neutral `202` response; an unconfigured email provider returns `503 EMAIL_DELIVERY_NOT_CONFIGURED` before account lookup. Only `active` + `emailVerified` accounts can receive a reset email or consume a token.
- Token state and delivery: email delivery is attempted synchronously through `EmailSender.sendPasswordResetEmail` before persistence; a failed delivery writes no new token and preserves any previously valid token; a successful new request replaces the previous token. Delivery and rotation failures are logged safely without raw tokens, email addresses, or provider error details.
- Residual timing side channel: unknown or ineligible forgot-password requests return after the account lookup, while eligible accounts await synchronous email delivery and conditional token rotation before returning the same response body. Response-body neutrality is not timing resistance. This timing difference is an inherent residual risk of the approved synchronous-delivery contract; explicit project-owner risk acceptance or a timing-mitigation decision is required. Equalizing response timing or moving delivery off the request path requires explicit project-owner approval.
- Logging: `apps/server/src/config/logger.ts` redacts `*.resetToken` alongside existing token fields; `apps/server/src/config/logger.test.ts` verifies that a logged password-reset message object emits `[REDACTED]` and not the raw token.
- Open contract wording conflict (project-owner decision required): `docs/api/api-contract.md` §6.1 says not to claim that an email was sent when delivery failed, while the owner-approved §6.5 message `"If an account exists for that email, a password reset email has been sent."` is returned even for configured-provider delivery/rotation failure. The implementation retains the approved §6.5 message unchanged pending project-owner resolution recorded in `docs/api/api-contract.md` §6.5.
- Reset atomicity: in a MongoDB replica-set transaction, the password is hashed with the existing Argon2id hasher before the transaction, and the unexpired token is atomically consumed while `passwordHash` is updated and every not-yet-revoked refresh session is revoked with reason `password_changed`; concurrent reuse succeeds at most once and losers receive the generic `400 INVALID_RESET_TOKEN`. Invalid, expired, reused, or ineligible tokens return the same `400 INVALID_RESET_TOKEN` envelope.
- Cookies: successful reset clears existing authentication cookies and issues no new login cookies; failed attempts do not clear cookies.
- Configuration: `PASSWORD_RESET_URL` defaults to `http://localhost:5173/reset-password` for local development and must be a non-localhost URL in production (startup validation rejects localhost in production); the reset email contains the reset URL and expiration information.
- Verification evidence: `apps/server/src/modules/identity/auth.password-reset.integration.test.ts` (real MongoDB replica set only; no Redis usage), `auth.forgot-password.rate-limit.test.ts`, `auth.reset-password.rate-limit.test.ts`, `email/email-sender.test.ts`, `config/logger.test.ts`, and `config/env.test.ts`; results recorded in `docs/backend-fundations/backend-foundation.md` §9.

## 4. Authorization and Ownership

### Requirements

Authorization must be enforced on the backend and must not depend on frontend controls.

The approved authorization model includes:

- Authentication.
- Role authorization.
- Permission authorization.
- Resource authorization.
- Ownership authorization.

Authorization policies must be centralized rather than scattered across route handlers and controllers.

### Verification

- Verify unauthenticated access is rejected where authentication is required.
- Verify users cannot access resources outside their authorized scope.
- Verify customers cannot access another customer's private resources.
- Verify administrative operations require the approved administrative authority.
- Verify frontend-only restrictions cannot be bypassed to perform protected backend actions.
- Verify authorization is checked for real-time communication events where applicable.

Do not invent role names, permission names, or endpoint-specific status codes. Use the approved requirements and API contract.

### 4.1 Implementation status (IAM Step 4 — 2026-12-22)

- Centralized policy: `apps/server/src/shared/security/authorization.ts` implements the approved `customer`/`admin` permission matrix from `requirement.md` §6.3 / architecture §7.3 with deny-by-default handling for unknown roles or permissions.
- Authorization middleware: `apps/server/src/middleware/authorize.ts` provides permission-based `authorize(permission)` and role-based `authorizeRoles(...roles)`, both evaluated against the database-backed authentication context with `401 UNAUTHENTICATED` / `403 FORBIDDEN` standard envelopes. Authentication and authorization responsibilities are separated.
- Ownership: the implemented profile endpoint (`GET /api/v1/auth/me`) derives identity solely from the authenticated session and accepts no resource identifier; client-supplied user ids and role hints are ignored (integration-tested with two customers). The reusable ownership comparison helper is unit-tested. Order, cart, and other user-owned resources are not implemented yet; their ownership rules are recorded as implementation boundaries in `docs/security/authorization.md`.
- Administrative operations: no administrative HTTP endpoints are implemented; public registration cannot create an admin account and the approved permission policy denies customers and unknown roles. Administrative provisioning remains pending an approved protected workflow.
- Real-time: Socket.IO is not initialized or exposed; no unauthenticated real-time events exist. Authorization requirements for the future real-time phase are recorded in `docs/security/authorization.md` §6.
- Full endpoint matrix, resource ownership matrix, threat assessment, and unresolved decisions: `docs/security/authorization.md`.
- Verification evidence: unit tests and real-service integration suites recorded in `docs/backend-fundations/backend-foundation.md` §9. The authorization integration suite uses the real MongoDB replica set only; Redis is exercised only by the infrastructure and lifecycle integration suites (`src/infrastructure/infrastructure.integration.test.ts` and `src/lifecycle.integration.test.ts`).

### 4.2 Final IAM security verification (IAM Step 5 — 2026-12-22)

- Reviewed the implemented IAM surface: registration, email verification, login, refresh rotation/replay detection, logout, `/auth/me`, authorization policy/middleware, cookies/tokens, password hashing, validation, rate limiting, error handling, CORS/Helmet, logger redaction, and environment validation.
- Result: no Critical or High severity findings for the implemented surface. Detailed observations, deferred low-severity items, and account-management scope decisions are recorded in `docs/backend-fundations/backend-foundation.md` §8.3.
- Account management: the only implemented surface is the existing authenticated profile read (`GET /api/v1/auth/me`) and persisted preferences accepted at registration. Password recovery/reset is confirmed by FR-02, the architecture, and the database contract, but no API contract (paths, schemas, status codes, rate limits, reset URL/TTL configuration, email content, eligibility rules) is approved. It is **Blocked** pending project-owner approval; no endpoint was invented.
- Baseline HTTP security tests added in `apps/server/src/app.security.test.ts`: Helmet security headers and removal of `x-powered-by`; configured CORS origin with credentials; absence of CORS allow headers for unapproved origins; rejection of JSON bodies over the 1 MB limit.
- Existing authentication, session, and authorization suites remain green; verification evidence is in `docs/backend-fundations/backend-foundation.md` §9.
- **Status update (2026-12-22):** FR-02 password recovery/reset has since been approved by the project owner and implemented under `docs/api/api-contract.md` §6.5 and `docs/backend-fundations/backend-foundation.md` §8.4; the password-recovery/reset portion of the blocked note above is superseded (see §3.1). Profile editing, authenticated password change, email change, account deletion, and session-management contracts remain pending owner approval (owner decision 7).

## 5. Input Validation and Injection Prevention

### Requirements

- Validate all untrusted input on the backend.
- Use approved request schemas.
- Reject unexpected or prohibited fields where required.
- Prevent NoSQL injection.
- Prevent mass assignment.
- Avoid unsafe dynamic query construction.
- Validate identifiers, ranges, lengths, formats, and allowed values.
- Validate uploaded files according to the approved file-upload policy.
- Do not rely on frontend validation as a security control.

### Verification

- Test malformed and unexpected input.
- Test injection payloads against relevant query and input boundaries.
- Test attempts to set protected fields.
- Test invalid identifiers and unsupported values.
- Test boundary values and oversized input.
- Verify validation errors use the standard error envelope.
- Verify validation failures do not leak internal details.

## 6. Cross-Site Scripting and Browser Security

### Requirements

- Prevent stored, reflected, and DOM-based XSS.
- Encode or sanitize untrusted content according to its output context.
- Apply approved HTTP security headers.
- Configure CORS using an explicit allow-list.
- Use secure cookie settings where browser authentication uses cookies.
- Apply CSRF protection where required by the authentication model.
- Do not expose sensitive authentication values to browser JavaScript when the approved design requires HttpOnly cookies.

### Verification

- Test untrusted content in relevant UI rendering contexts.
- Verify browser authentication cookie attributes.
- Verify CORS rejects unapproved origins.
- Verify required CSRF controls are active.
- Verify the approved security headers are present.

The exact header configuration and cookie policy must follow the approved architecture and implementation decisions.

## 7. Transport, Secrets, and Configuration

### Requirements

- Enforce HTTPS in production.
- Do not commit secrets to source control.
- Validate environment configuration at startup.
- Fail fast when required configuration is invalid.
- Avoid exposing environment variables or secret values in logs and responses.
- Use appropriate HTTP security headers.
- Apply secure configuration to production deployments.

### Verification

- Inspect tracked files for accidentally committed secrets.
- Verify invalid required configuration prevents normal startup.
- Verify production responses do not expose secrets or stack traces.
- Verify production transport uses HTTPS.
- Verify secret-bearing fields are redacted in structured logs.

## 8. Rate Limiting and Abuse Prevention

### Requirements

- Maintain a global baseline rate limit.
- Apply stricter limits to sensitive endpoints as they are introduced.
- Protect login, registration, password recovery, and other sensitive operations.
- Apply request body size limits.
- Protect expensive operations from abuse.
- Preserve the approved error envelope for rate-limit responses.

### Verification

- Verify the global rate limit is active.
- Verify the documented global rate-limit response uses HTTP 429.
- Verify feature-specific limits when implemented.
- Verify oversized request bodies are handled safely.
- Verify rate limiting does not expose sensitive internal details.

The current backend foundation documents a global baseline limiter. Do not claim that all feature-specific limits exist until they are implemented and tested.

## 9. Payment Security

### Requirements

- Do not trust client-provided payment status.
- Verify payment results through the approved backend workflow.
- Validate payment-provider notifications or callbacks according to the approved provider integration.
- Preserve payment idempotency requirements.
- Prevent unauthorized payment-state transitions.
- Do not expose provider secrets.
- Do not mark an order as paid based solely on a frontend response.

### Verification

- Test invalid payment verification data.
- Test repeated payment notifications.
- Test unauthorized payment-state changes.
- Test attempts to manipulate client-provided payment status.
- Verify secrets are not logged or returned.
- Verify payment and order state remain consistent.

The payment provider's exact verification protocol must be documented in the approved payment integration contract.

## 10. Inventory and Order Integrity

### Requirements

- Inventory changes must follow the approved recipe and inventory workflow.
- Prevent duplicate inventory deduction.
- Preserve approved reservation and release behavior.
- Prevent unauthorized order-state changes.
- Validate allowed order status transitions on the backend.
- Preserve transaction and idempotency requirements.
- Do not trust client-provided order totals or product prices.

### Verification

- Test duplicate order processing.
- Test duplicate inventory deduction prevention.
- Test unauthorized order updates.
- Test invalid order-state transitions.
- Test concurrent operations where relevant.
- Verify database consistency after failed operations.

## 11. Real-Time Communication Security

### Requirements

- Authenticate real-time connections according to the approved authentication design.
- Authorize access to each protected real-time event or resource.
- Do not expose order events to unauthenticated or unauthorized users.
- Validate event payloads.
- Avoid trusting client-provided ownership information.
- Protect sensitive event data.

### Verification

- Test unauthenticated connection attempts.
- Test access to another customer's order events.
- Test unauthorized administrative events.
- Test malformed event payloads.
- Verify event authorization is enforced by the backend.

## 12. Logging, Monitoring, and Auditability

### Requirements

- Use structured logging.
- Redact authorization headers, cookies, passwords, password hashes, tokens, and token hashes.
- Do not log secrets or sensitive authentication data.
- Record security-relevant events where required.
- Avoid exposing internal errors to clients.
- Preserve the approved audit-log requirements and retention decisions.

### Verification

- Inspect representative logs for sensitive data leakage.
- Test error logging paths.
- Verify authentication credentials are redacted.
- Verify security-relevant events are recorded according to the approved requirements.
- Verify log retention follows approved policy.

## 13. Dependency and Supply-Chain Security

### Requirements

- Use maintained dependencies.
- Review material dependency upgrades.
- Avoid unnecessary dependencies.
- Run available dependency security checks.
- Do not introduce packages that conflict with approved architecture or security requirements.
- Review dependency changes for compatibility and security impact.

### Verification

- Run the project's available dependency audit.
- Review newly introduced dependencies.
- Record relevant vulnerabilities and remediation status.
- Do not claim a clean dependency audit unless the command was executed.

## 14. File Upload Security

Where file uploads are implemented, apply the approved file-upload security requirements.

Verification must cover:

- File type validation.
- File size limits.
- File-name handling.
- Storage isolation.
- Access authorization.
- Unsafe content handling.
- Rejection of unsupported or malformed files.

Do not implement a new upload mechanism or storage provider without approval if it changes architecture or security boundaries.

## 15. Security Verification Register

| Security area    | Minimum verification evidence                      | Status                |
| ---------------- | -------------------------------------------------- | --------------------- |
| Authentication   | Password, token, registration, account-state tests | Verified for implemented IAM scope including FR-02 password recovery/reset (see §3.1); profile/account-management flows pending approved contracts |
| Authorization    | Role, permission, ownership tests                  | Verified for implemented IAM Step 4 scope (identity profile + policy/middleware; business modules not implemented) |
| Input validation | Invalid input and injection tests                  | Verified for implemented IAM endpoints (strict Zod schemas, boundary/mass-assignment/oversized-body tests); track per feature |
| Browser security | XSS, CORS, CSRF, cookie, header checks             | Verified for implemented API baseline (Helmet headers, CORS allow-list, HttpOnly/SameSite cookie tests); XSS/CSRF/UI track per feature |
| Secrets          | Repository and log inspection                      | Startup validation verified; no committed secrets; redaction config reviewed; track per release |
| Rate limiting    | Global and feature-specific tests                  | Verified for implemented IAM endpoints (global, auth shared by register/verify-email/forgot-password/reset-password, login, authenticated) |
| Payments         | Verification and idempotency tests                 | Track per integration |
| Inventory        | Transaction and duplicate-operation tests          | Track per feature     |
| Real-time events | Connection and event authorization tests           | Track per feature     |
| Logging          | Sensitive-data redaction tests                     | Redaction config reviewed; raw verification/reset token log assertions and `config/logger.test.ts` `resetToken` redaction test exist; track per feature |
| Dependencies     | Executed dependency audit                          | Verified 2026-12-22 (`npm audit`: 0 vulnerabilities); track per release |
| File uploads     | Validation and access-control tests                | When implemented      |

A status must be one of:

- `Not Started`
- `In Progress`
- `Implemented`
- `Verified`
- `Blocked`
- `Not Applicable`

Do not mark a control `Verified` without evidence.

## 16. Security Review Gate

Security-sensitive changes must not be considered complete until:

1. The relevant security requirements are identified.
2. Backend enforcement is implemented.
3. Negative and abuse-case tests are executed.
4. Sensitive data exposure is reviewed.
5. Relevant integration behavior is verified.
6. Known limitations are documented.
7. The reviewer accepts the evidence.

## 17. Change Control

Any proposed change that weakens or materially alters an approved security control requires explicit project-owner approval.

The change proposal must include:

- Existing control.
- Proposed change.
- Reason.
- Threat impact.
- Affected modules.
- Data exposure impact.
- Compensating controls, if any.
- Verification plan.
- Approval record.

No AI agent may weaken a security boundary autonomously.
