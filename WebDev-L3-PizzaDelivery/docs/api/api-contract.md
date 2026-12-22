# API Contract Registry — OIBSIB

**Status:** Draft — Endpoint Contracts Require Explicit Approval\
**API Base Path:** `/api/v1`\
**Response Envelope:** `{ success, message, data }`

## 1. Purpose

This document is the central registry for externally observable API behavior.

It records approved endpoint definitions, request and response schemas, authentication requirements, authorization requirements, validation behavior, and HTTP status codes.

It complements:

- `docs/requirements/requirement.md`
- `docs/architecture/system-architecture.txt`
- `docs/engineering-standards.md`
- `docs/backend-fundations/backend-foundation.md`

It does not replace those documents.

## 2. Contract Authority

An API contract is considered approved only when its behavior has been explicitly reviewed and approved.

An implementation agent must not infer missing contract details from:

- Existing controller behavior alone.
- Framework defaults.
- Common REST conventions.
- Frontend assumptions.
- Test implementation details.
- Personal preference.

If implementation and approved contract differ, the approved contract takes precedence. Report the discrepancy rather than silently changing either side.

## 3. Global API Conventions

### 3.1 Base Path

The current backend foundation documents the API base path as:

`/api/v1`

### 3.2 Response Envelope

The project standard response envelope is:

```
{
  "success": true,
  "message": "Operation completed.",
  "data": {}
}
```

The error form follows the same envelope:

```
{
  "success": false,
  "message": "A safe error message.",
  "data": null
}
```

These examples illustrate the envelope shape. They do not approve endpoint-specific messages, payloads, or status codes.

Validation responses may include structured validation details in `data` where supported by the approved implementation and contract.

### 3.3 Response Rules

- Use the standard response envelope.
- Do not expose stack traces in production.
- Do not expose secrets or internal implementation details.
- Do not return database documents directly when a dedicated response DTO is required.
- Do not expose password hashes, token hashes, or internal security fields.
- Do not trust client-provided prices, totals, roles, ownership, or payment status.
- Keep response DTOs separate from persistence models.
- Document nullable and optional fields explicitly.
- Document pagination and sorting behavior when an endpoint supports them.

### 3.4 API Versioning

The current API base path uses `/api/v1`.

Changes that break an approved contract require explicit review and a versioning decision.

## 4. HTTP Status-Code Governance

The existing project documentation explicitly establishes the following mappings:

| Scenario                       | Documented status |
| ------------------------------ | ----------------- |
| Zod request validation failure | 400               |
| Unknown route                  | 404               |
| Global rate limit exceeded     | 429               |
| Unexpected server error        | 500               |
| Global backend rate limiting   | 429               |

The following rule is also documented: expected application errors use the project's `AppError` with an HTTP status and a stable error code.

However, the current supplied documentation does not establish a complete endpoint-by-endpoint status-code matrix.

Therefore:

- Do not assume that every unauthorized request must use a particular status code without checking the approved contract.
- Do not independently assign 401, 403, 409, 422, 503, or other status codes to endpoint scenarios.
- Do not change an existing endpoint's status code based only on REST convention.
- Record unresolved mappings as `Pending Approval`.

The status-code mapping for each endpoint must be approved before its contract is considered complete.

## 5. Endpoint Contract Template

Use the following template for every endpoint.

### Endpoint: [Name]

**Contract Status:** Draft / Approved / Deprecated

| Property              | Definition         |
| --------------------- | ------------------ |
| Method                | Pending definition |
| Path                  | Pending definition |
| Purpose               | Pending definition |
| Authentication        | Pending definition |
| Authorization         | Pending definition |
| Request content type  | Pending definition |
| Response content type | JSON               |
| Idempotency           | Pending definition |

#### Request

**Path parameters:**

Pending definition.

**Query parameters:**

Pending definition.

**Headers:**

Pending definition.

**Body schema:**

Pending definition.

#### Response

**Success response:**

Pending definition.

**Error responses:**

| Condition        | HTTP status      | Response body     |
| ---------------- | ---------------- | ----------------- |
| Pending scenario | Pending Approval | Standard envelope |

#### Business Rules

List the approved business rules enforced by this endpoint.

#### Security Requirements

List authentication, authorization, ownership, validation, rate-limiting, and data-protection requirements.

#### Acceptance Tests

List the tests required to verify the endpoint contract.

#### Approval

- Decision owner:
- Approval status:
- Approval date:
- Related requirement:
- Related business rule:

---

## 6. Existing Endpoint Registry

This section records only endpoints explicitly visible in the supplied backend foundation documentation. It is not a complete API inventory.

### 6.1 Customer Registration

**Method:** `POST`\
**Path:** `/api/v1/auth/register`

**Purpose:** Create a pending, unverified customer account.

Documented behavior:

- Normalize the email address.
- Create a pending, unverified customer account.
- Reject caller-supplied `role`, `status`, and `emailVerified` fields.
- Enforce the documented password constraints.
- Hash passwords before persistence.
- Prevent duplicate email registrations.
- Do not allow public registration to create administrative accounts.

The backend foundation documents a neutral `202` registration response for successful registration, duplicate email registration, and configured-provider verification-email delivery failure.

The documented neutral response is:

```
{
  "success": true,
  "message": "Registration request received.",
  "data": {
    "status": "accepted"
  }
}
```

This example reflects the backend foundation's documented behavior. Verify it against the current implementation before treating it as the current runtime contract.

**Important:** Do not claim that an email was sent when delivery failed. This rule applies to the registration and email-verification flows. The external response must preserve the approved anti-enumeration behavior without making a false delivery claim.

**Owner decision (2026-12-22):** The forgot-password response in §6.5 is an intentional privacy-preserving exception to this general rule. Its approved message is retained unchanged and remains independent of account existence, eligibility, and email-delivery outcome; see §6.5.

### 6.2 Email Verification

**Method:** `POST`\
**Path:** `/api/v1/auth/verify-email`

**Purpose:** Verify a customer's email address.

Documented behavior:

- Atomically consume an unexpired verification token hash.
- Activate only an eligible pending account.
- Clear the verification token hash and expiry after successful consumption.
- Reject invalid, expired, reused, or otherwise ineligible verification attempts using the documented generic error behavior.

The exact request schema, success response, and HTTP status mappings must be recorded and approved.

### 6.3 Login, Refresh, Logout, and Current Session (IAM Step 3)

These endpoints were implemented in IAM Step 3. **Contract Status: Approved** — explicitly approved by the project owner on 2026-12-22.

**Approval record:**
- Decision owner: Project owner
- Approval status: Approved
- Approval date: 2026-12-22
- Approved scope: login/refresh/logout/me contracts and error/status mappings; access JWT 60-minute and refresh session 3-day lifetimes; HttpOnly `SameSite=Strict` cookies with `Secure` in production; login 10/min/IP, global 300/15-minute, and authenticated 100/min/account rate limits; Argon2id defaults 64 MiB / 3 iterations / parallelism 1; `jsonwebtoken` `^9.0.3` dependency; consumed-session access-token rejection; access-cookie logout fallback; and `TRUST_PROXY_HOPS` (default `0`; production must set the approved proxy hop count).

| Method | Path | Authentication | Rate limit | Success | Errors |
|---|---|---|---|---|---|
| `POST` | `/api/v1/auth/login` | Public | 10/min/IP (`LOGIN_RATE_LIMIT_MAX`) | `200` envelope, `data.user`, sets HttpOnly `SameSite=Strict` access (60 min) and refresh (3 day) cookies | `400` validation; `401 INVALID_CREDENTIALS` identical for unknown email, wrong password, pending, suspended; `429` |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie | Global | `200` envelope, `data.user`, rotates cookies | `401 INVALID_REFRESH_TOKEN` (missing/expired/revoked/replayed/ineligible), clears cookies |
| `POST` | `/api/v1/auth/logout` | Public (optional refresh cookie; if absent or unmatched, a valid access cookie revokes its bound session) | Global | `200` envelope, `data: { status: "logged_out" }`, revokes bound session and clears cookies | None expected |
| `GET` | `/api/v1/auth/me` | Access cookie | 100/min/authenticated account (`AUTHENTICATED_RATE_LIMIT_MAX`) | `200` envelope, `data.user` | `401 UNAUTHENTICATED`; `429` |

Request body for login is strictly `{ email, password }` (email trimmed/lowercased; password non-empty, max 128). Tokens are delivered only in HttpOnly cookies and never returned in bodies or logs. `Secure` is set in production. Access tokens are JWTs verified against the database account (`Account.Role`) and bound refresh session on every request; revocation and consumption are immediate, so the previous session's access token is rejected as soon as refresh rotation commits. Refresh rotation runs in a replica-set transaction that atomically creates the replacement session and consumes the presented one; a conflict rolls back and revokes the family as reuse. Argon2id defaults: 64 MiB, 3 iterations, parallelism 1. Replay of a consumed refresh token revokes the whole rotation family and returns `401`. Session metadata truncates `User-Agent` to 512 characters and IP address to 64 characters. Trusted proxies are configured with `TRUST_PROXY_HOPS` (default `0`, disabled); production deployments behind a proxy must set the approved hop count so client IP rate limiting and session metadata are accurate.

Authorization for these endpoints is unchanged: `/login`, `/refresh`, and `/logout` reject ineligible/suspended/unverified accounts through their documented contracts; `/me` requires a valid access cookie and returns only the authenticated account. IAM Step 4 added the centralized permission policy (`authorize(permission)`) and separated role/permission authorization middleware; the full endpoint matrix, role/permission definitions, ownership rules, and security assessment are recorded in `docs/security/authorization.md`.

### 6.4 Foundation and Health Endpoints

These routes are already documented in `docs/backend-fundations/backend-foundation.md` §7 and are registered in the current application. Their authorization classification is **Public** (no authentication or role required) and they expose no user-owned or sensitive business data.

| Method | Path | Purpose | Authentication | Authorization |
| --- | --- | --- | --- | --- |
| `GET` | `/` | Service name/version information | Public | None |
| `GET` | `/api/v1/health/live` | Process liveness | Public | None |
| `GET` | `/api/v1/health/ready` | Dependency readiness | Public | None |
| `GET` | `/api/v1/health` | Aggregate dependency health | Public | None |

The complete endpoint authorization matrix is maintained in `docs/security/authorization.md` §3.

### 6.5 Password Recovery and Reset (FR-02)

**Contract Status:** Approved — explicitly approved by the project owner on 2026-12-22. Implemented on `development`. Follow-up owner decisions on 2026-12-22 (neutral-response exception and temporary acceptance of timing risk) are recorded below; the runtime contract is unchanged.

**Approval record:**
- Decision owner: Project owner
- Approval status: Approved
- Approval date: 2026-12-22
- Related requirement: FR-02 `User Authentication` (`docs/requirements/requirement.md` §4) — "Support password recovery and reset"; FR-10 lists password reset as a transactional email.
- Approved scope: the two endpoint paths and methods below; strict request DTOs; response envelopes, HTTP status codes, error codes, and exact neutral success message; reuse of the existing `authRateLimiter` with no dedicated rate-limit configuration; `PASSWORD_RESET_TOKEN_TTL_MINUTES` default `20`; `PASSWORD_RESET_URL` environment-configured URL with a localhost development default and a production non-localhost requirement; eligibility limited to `active` + `emailVerified` accounts; synchronous delivery through the existing `EmailSender` interface extended with `sendPasswordResetEmail` (no BullMQ workers, queues, or new email infrastructure); token-state behavior (send before persist; failed delivery writes no new token and preserves any previously valid token; a successful new request replaces the previous token; failures logged safely); clearing existing auth cookies on successful reset and issuing no new login cookies; a minimal reset email containing the reset URL and expiration information with no template engine or localization subsystem; and no database schema or index changes.

**Owner decisions (2026-12-22):**
- **Neutral forgot-password response:** Retain the approved response `"If an account exists for that email, a password reset email has been sent."` unchanged as an intentional privacy-preserving exception to the §6.1 rule about not claiming successful email delivery (which applies to registration and email verification). The same response must remain independent of account existence, eligibility, and email-delivery outcome.
- **Forgot-password timing side channel:** The owner temporarily accepts the residual timing side-channel risk caused by synchronous email delivery for the MVP. No timing equalization, asynchronous delivery, queues, workers, or additional infrastructure are introduced; this is recorded as a deferred security improvement for future reassessment.

#### 6.5.1 Request Password Reset

**Method:** `POST`
**Path:** `/api/v1/auth/forgot-password`
**Authentication:** Public
**Rate limit:** Existing `authRateLimiter` (default 30 requests / 15 minutes / IP; shared with the other auth endpoints that use it)
**Success status:** `202`

**Request body schema (strict):**

| Field | Type | Constraints |
|---|---|---|
| `email` | string | Trimmed, lowercased, valid email address, max 254 characters |

Unknown fields are rejected with the standard validation error.

**Neutral success response (`202`):**

```json
{
  "success": true,
  "message": "If an account exists for that email, a password reset email has been sent.",
  "data": {
    "status": "accepted"
  }
}
```

The same neutral response is returned for a known eligible account, an unknown email, an ineligible account (pending, suspended, or not email-verified), and a configured-provider delivery failure or post-delivery rotation failure. The response does not confirm account existence, eligibility, or delivery outcome. This is an intentional privacy-preserving exception to §6.1, and the response remains independent of account existence, eligibility, and email-delivery outcome.

**Error responses:**

| Condition | HTTP status | Response body |
|---|---|---|
| Request validation failure | `400` | Standard validation envelope (`success: false`, `message: "Request validation failed"`, `data` with validation details) |
| Auth rate limit exceeded | `429` | `{ "success": false, "message": "Too many requests. Please try again later.", "data": null }` |
| Email delivery provider not configured | `503` | `{ "success": false, "message": "Email delivery is not configured", "data": { "code": "EMAIL_DELIVERY_NOT_CONFIGURED" } }` |

When email delivery is not configured, the `503` response is returned **before account lookup** for both known and unknown email addresses. Unexpected server errors use the standard `500` envelope.

**Behavior:**

- Only `active` + `emailVerified` accounts receive a reset email.
- A reset token is generated from 32 cryptographically random bytes (base64url); only its SHA-256 hash and expiry are persisted in `passwordResetTokenHash` / `passwordResetExpiresAt`. Raw tokens are never stored, returned by the API, or logged.
- Expiry is `PASSWORD_RESET_TOKEN_TTL_MINUTES` from the request time; default `20` minutes.
- Email delivery is attempted synchronously through `EmailSender.sendPasswordResetEmail` before token persistence. Delivery failure writes no new token state, leaves any previously delivered token unchanged, and is logged safely without the raw token, email address, or provider error details.
- After successful delivery, the replacement token hash/expiry is persisted conditionally on the account still being active and verified, replacing any previous token under the single-token policy. Rotation failures are logged safely without token values and do not change the neutral response.
- The reset email carries the reset URL built from `PASSWORD_RESET_URL` with the token as the `token` query parameter and the expiration duration in minutes.
- No database schema or index change was introduced; the existing fields, partial unique index, and sensitive-field redaction are reused.
- Residual timing side channel: unknown or ineligible accounts return immediately after lookup, while eligible accounts wait for synchronous email delivery and conditional token rotation before receiving the same response body. Response-body neutrality is not timing resistance. The owner temporarily accepts this residual risk for the MVP (2026-12-22); no timing equalization, asynchronous delivery, queues, workers, or additional infrastructure are introduced. This is recorded as a deferred security improvement for future reassessment.

**Owner resolution of the §6.1 wording conflict (2026-12-22):** The §6.1 rule about not claiming successful email delivery applies to registration and email-verification flows. The forgot-password message in §6.5 is an intentional privacy-preserving exception; it is retained unchanged and remains independent of account existence, eligibility, and email-delivery outcome.

#### 6.5.2 Reset Password

**Method:** `POST`
**Path:** `/api/v1/auth/reset-password`
**Authentication:** Public token-based flow
**Rate limit:** Existing `authRateLimiter` (default 30 requests / 15 minutes / IP)
**Success status:** `200`

**Request body schema (strict):**

| Field | Type | Constraints |
|---|---|---|
| `token` | string | Trimmed, 1–512 characters |
| `password` | string | 8–128 characters, at least one letter and one number |

`confirmPassword` is not accepted; unknown fields are rejected with the standard validation error.

**Success response (`200`):**

```json
{
  "success": true,
  "message": "Password reset successful",
  "data": {
    "status": "password_reset"
  }
}
```

**Error responses:**

| Condition | HTTP status | Response body |
|---|---|---|
| Request validation failure | `400` | Standard validation envelope (`success: false`, `message: "Request validation failed"`, `data` with validation details) |
| Invalid, expired, reused, or ineligible-account token | `400` | `{ "success": false, "message": "Invalid or expired password reset token", "data": { "code": "INVALID_RESET_TOKEN" } }` |
| Auth rate limit exceeded | `429` | `{ "success": false, "message": "Too many requests. Please try again later.", "data": null }` |
| Unexpected server error | `500` | `{ "success": false, "message": "Internal server error", "data": null }` |

**Behavior:**

- The password is hashed with the existing Argon2id hasher before the transaction starts.
- A MongoDB replica-set transaction atomically consumes the matching unexpired reset token hash on an active, email-verified account, updates `passwordHash`, clears `passwordResetTokenHash` and `passwordResetExpiresAt`, and revokes every not-yet-revoked refresh session for the account with revocation reason `password_changed`.
- Concurrent consumption attempts against the same token succeed at most once; losing requests roll back and receive the same generic `400 INVALID_RESET_TOKEN` response.
- If the account is no longer active/verified or any step fails, the transaction rolls back; no password change or session revocation survives.
- On success, existing authentication cookies presented to the endpoint are cleared and no new login cookies are issued; the user logs in again with the new password.
- The response never includes the reset token, the new password, or password/token hashes. Failed reset attempts do not clear cookies.

**Acceptance tests:** `apps/server/src/modules/identity/auth.password-reset.integration.test.ts` (real MongoDB replica set only; no Redis usage), `apps/server/src/modules/identity/auth.forgot-password.rate-limit.test.ts`, `apps/server/src/modules/identity/auth.reset-password.rate-limit.test.ts`, `apps/server/src/modules/identity/email/email-sender.test.ts`, `apps/server/src/config/logger.test.ts`, and `apps/server/src/config/env.test.ts`. Redis coverage is provided only by the integration tests that actually use it (`infrastructure/infrastructure.integration.test.ts` and `lifecycle.integration.test.ts`), not by the password-reset suite.

## 7. API Contract Inventory

Add an entry for each endpoint as it is approved.

| Module         | Method  | Path                        | Contract status         | Authentication          | Authorization                   |
| -------------- | ------- | --------------------------- | ----------------------- | ----------------------- | ------------------------------- |
| Foundation     | GET     | `/`                         | Draft — documented in foundation | Public                  | Public informational route      |
| Health         | GET     | `/api/v1/health/live`       | Draft — documented in foundation | Public                  | Public liveness check           |
| Health         | GET     | `/api/v1/health/ready`      | Draft — documented in foundation | Public                  | Public readiness check          |
| Health         | GET     | `/api/v1/health`            | Draft — documented in foundation | Public                  | Public health aggregate         |
| Authentication | POST    | `/api/v1/auth/register`     | Verify current contract | Public                  | Registration restrictions apply; role fixed to `customer` |
| Authentication | POST    | `/api/v1/auth/verify-email` | Verify current contract | Public token-based flow | Verification rules apply        |
| Authentication | POST    | `/api/v1/auth/login`        | Approved | Public (rate-limited) | Active verified accounts only |
| Authentication | POST    | `/api/v1/auth/refresh`      | Approved | Refresh cookie | Active verified accounts only |
| Authentication | POST    | `/api/v1/auth/forgot-password` | Approved | Public (rate-limited) | Active verified accounts receive reset email; neutral response for all eligible outcomes |
| Authentication | POST    | `/api/v1/auth/reset-password`  | Approved | Public token-based flow (rate-limited) | Valid unexpired single-use token; consumes token, updates password, revokes sessions |
| Authentication | POST    | `/api/v1/auth/logout`       | Approved | Optional refresh cookie; valid access cookie fallback | Revokes bound session |
| Authentication | GET     | `/api/v1/auth/me`           | Approved | Access cookie | Any authenticated active account; self profile only |
| Authentication | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Customer       | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Cart           | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Catalog        | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Orders         | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Payments       | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Inventory      | Pending | Pending                     | Pending                 | Pending                 | Pending                         |
| Admin          | Pending | Pending                     | Pending                 | Pending                 | Pending                         |

Endpoint authorization details and the approved role/permission matrix are maintained in `docs/security/authorization.md`. No endpoint contract, status code, schema, role, or permission was changed by IAM Step 4.

IAM Step 5 (2026-12-22) documentation review confirmed that no account-management or password-recovery/reset endpoint contract is approved. FR-02 password recovery/reset, profile/preferences update, authenticated password change, email change, account deletion, and session-management flows remain unimplemented pending project-owner approval of their endpoint methods/paths, schemas, status codes, rate limits, reset URL/TTL configuration, email content, and eligibility rules (see `docs/backend-fundations/backend-foundation.md` §8.3). No contract was inferred or added.

**Status update (2026-12-22):** FR-02 password recovery/reset was subsequently approved by the project owner and implemented; see §6.5 and `docs/backend-fundations/backend-foundation.md` §8.4. Profile/preferences update, authenticated password change, email change, account deletion, and session-management contracts remain pending owner approval.

Do not fill missing endpoint definitions with assumptions.

## 8. Authentication and Authorization Contract

Each protected endpoint must explicitly document:

- Whether authentication is required.
- Accepted authentication mechanism.
- Required role, if any.
- Required permission, if any.
- Resource ownership requirements.
- Resource-level authorization behavior.
- Behavior for suspended, unverified, or otherwise restricted accounts where applicable.

Authorization must be enforced on the backend.

Frontend route guards and UI visibility do not replace backend authorization.

## 9. Validation Contract

Each endpoint must document:

- Required fields.
- Optional fields.
- Nullability.
- Data types.
- Length and range constraints.
- Allowed values.
- Normalization rules.
- Cross-field validation.
- Rejected fields.
- Validation error structure.

Untrusted input must be validated on the backend.

Do not accept sensitive server-controlled properties from clients, including roles, ownership, payment status, and authoritative prices.

## 10. Error Contract

All error responses must use the standard response envelope.

The project engineering standards establish:

- Zod validation failures map to HTTP 400.
- Unknown routes map to HTTP 404.
- Unexpected errors map to HTTP 500.
- Global rate limiting maps to HTTP 429.
- Expected application errors use `AppError` with an HTTP status and stable error code.

Endpoint-specific error mappings must be added only after approval.

The following fields are not automatically part of the public response contract:

- Stack traces.
- Database error details.
- Internal exception messages.
- Secret values.
- Password or token data.
- Internal infrastructure details.

## 11. Contract Change Procedure

Any change to an approved endpoint must document:

1. Existing behavior.
2. Proposed behavior.
3. Reason for the change.
4. Request compatibility impact.
5. Response compatibility impact.
6. HTTP status-code impact.
7. Authentication and authorization impact.
8. Frontend impact.
9. Test changes.
10. Versioning or migration requirements.

The change must receive explicit approval before implementation.

## 12. Completion Criteria

An endpoint contract is complete only when:

- Method and path are defined.
- Request schema is defined.
- Response schema is defined.
- Authentication behavior is defined.
- Authorization behavior is defined.
- Business rules are referenced.
- HTTP status codes are approved for documented scenarios.
- Validation behavior is defined.
- Security requirements are identified.
- Contract tests are specified.
- Approval status is recorded.
