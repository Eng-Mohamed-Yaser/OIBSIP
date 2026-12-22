# Phase 3 - Backend Foundation & Project Setup

**Status:** Foundation validated  
**Development branch:** `development`  
**Runtime baseline:** Node.js 22+ and npm 10+  
**No business modules implemented in this phase**

## 1. Workspace Decisions

- Monorepo managed with npm workspaces (`apps/client/*`, `apps/server`, `packages/*`).
- TypeScript is used across the API and both frontend applications.
- Applications: `apps/server` (API), `apps/client/customer` (Customer), `apps/client/admin` (Admin).
- Shared workspace packages: `packages/shared-types`, `packages/api-contracts`, `packages/shared-config`.
- Backend module style: modular monolith.
- API response envelope: `{ success, message, data }`.
- Approved requirements, system architecture, and database decisions remain unchanged.

## 2. Final Project Structure

```text
WebDev-L3-PizzaDelivery/
├── apps/
│   ├── client/
│   │   ├── admin/
│   │   │   ├── src/
│   │   │   │   ├── config/env.ts
│   │   │   │   ├── App.tsx
│   │   │   │   ├── main.tsx
│   │   │   │   ├── style.css
│   │   │   │   └── vite-env.d.ts
│   │   │   ├── .env.example
│   │   │   ├── index.html
│   │   │   ├── package.json
│   │   │   ├── tsconfig.json
│   │   │   └── vite.config.ts
│   │   └── customer/
│   │       ├── src/
│   │       │   ├── config/env.ts
│   │       │   ├── App.tsx
│   │       │   ├── main.tsx
│   │       │   ├── style.css
│   │       │   └── vite-env.d.ts
│   │       ├── .env.example
│   │       ├── index.html
│   │       ├── package.json
│   │       ├── tsconfig.json
│   │       └── vite.config.ts
│   └── server/
│       ├── src/
│       │   ├── config/{env.ts,logger.ts}
│       │   ├── infrastructure/
│       │   │   ├── database/connect.ts
│       │   │   ├── queues/index.ts
│       │   │   └── redis/client.ts
│       │   ├── middleware/{error-handler.ts,not-found.ts,rate-limit.ts,validate.ts}
│       │   ├── modules/health/{health.routes.ts,health.routes.test.ts}
│       │   ├── shared/errors/app-error.ts
│       │   ├── app.ts
│       │   └── server.ts
│       ├── .env.example
│       ├── README.md
│       ├── package.json
│       ├── tsconfig.json
│       └── vitest.config.ts
├── packages/
│   ├── api-contracts/{src/index.ts,package.json}
│   ├── shared-config/{src/index.ts,package.json}
│   └── shared-types/{src/index.ts,package.json}
├── Docs/
│   ├── architecture/system-architecture.txt
│   ├── database/{database-design.md,database-schema.md,database-validation.txt}
│   ├── phase-3/backend-foundation.md
│   └── requirements/requirement.md
├── .gitignore
├── .npmrc
├── eslint.config.mjs
├── package-lock.json
├── package.json
├── README.md
└── tsconfig.base.json
```

Generated `dist/` folders and `node_modules/` are not committed.

## 3. Configuration Decisions

### 3.1 TypeScript

- Root `tsconfig.base.json` holds shared strict compiler options.
- All three applications extend `tsconfig.base.json`.
- The API uses `module`/`moduleResolution` set to `NodeNext`; both frontends use `moduleResolution: "bundler"` and `jsx: "react-jsx"`.
- Shared workspace packages export TypeScript source from `src/index.ts`; they are consumed inside the workspace by TypeScript, Vite, and Node 24 type stripping. They are not published packages.

### 3.2 React Compiler

- `babel-plugin-react-compiler` (`^1.0.0`) is a devDependency of both `@oibsip/customer-web` and `@oibsip/admin-web`.
- Both `vite.config.ts` files configure it through `@vitejs/plugin-react`:

```ts
react({
  babel: {
    plugins: [['babel-plugin-react-compiler', { target: '19' }]]
  }
})
```

- React Compiler is active in development and production builds. This was verified by inspecting Vite-transformed modules (compiler runtime import and `_c(...)` memo cache calls) and by confirming both production bundles include the React Compiler memo cache runtime.

### 3.3 Frontend Routing, Environment, and Ports

- Both applications use `react-router-dom` with a minimal `BrowserRouter` foundation:
  - `/` renders the existing foundation placeholder.
  - `*` renders a minimal not-found placeholder.
  - No business pages are implemented.
- Each application has `.env.example`, `src/vite-env.d.ts`, and `src/config/env.ts`.
- `VITE_API_BASE_URL` defaults to `http://localhost:4000/api/v1`, must use `http:` or `https:`, and has trailing slashes removed.
- Fixed dev ports match the API CORS defaults: Customer `5173`, Admin `5174` (`strictPort: true`). Preview ports are `4173` and `4174`.

### 3.4 API Foundation

- Express application and HTTP server lifecycle are separated.
- Environment variables are parsed and validated with Zod; invalid configuration exits immediately.
- Helmet security headers are enabled.
- CORS uses an explicit origin allow-list (`CLIENT_ORIGINS`).
- JSON and URL-encoded request bodies have size limits.
- Pino structured HTTP/application logging is configured with sensitive-field redaction.
- Global API rate limiting is configured with `express-rate-limit` and returns the standard error envelope with HTTP 429.
- Centralized application, validation, and unexpected-error handling is configured.
- A standard 404 response envelope is configured.
- MongoDB connection lifecycle is isolated behind infrastructure functions.
- Redis connection lifecycle is isolated behind infrastructure functions.
- BullMQ queue names and queue instances are centralized for email, notifications, and outbox processing.
- Graceful shutdown closes the HTTP server, queues, MongoDB, and Redis.
- Health endpoints distinguish liveness from dependency readiness.
- API tests use Vitest and Supertest and cover liveness, readiness when dependencies are disconnected, the standard 404 envelope, and rate-limit enforcement.

### 3.5 Shared Packages

- `@oibsip/shared-types`: type-only exports (`UserRole`, `AccountStatus`, `ProductType`, `MeasurementUnit`, `ApiResponse`).
- `@oibsip/api-contracts`: type-only exports (`HealthCheckResponse`).
- `@oibsip/shared-config`: runtime development defaults (`DEFAULT_API_PORT`, `DEFAULT_API_PREFIX`, `DEFAULT_CUSTOMER_DEV_PORT`, `DEFAULT_ADMIN_DEV_PORT`, `DEFAULT_CLIENT_ORIGINS`).
- All three declare workspace exports and resolve from both frontend and API TypeScript probes.

### 3.6 Linting

- Root ESLint flat config (`eslint.config.mjs`) uses `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks` (`recommended-latest`), and `eslint-plugin-react-refresh` (`vite` rules).
- `@typescript-eslint/no-unused-vars` allows underscore-prefixed unused arguments, required for Express error middleware signatures.

## 4. Required Environment Variables

### API (`apps/server/.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4000` | API port |
| `API_PREFIX` | `/api/v1` | Route prefix |
| `CLIENT_ORIGINS` | `http://localhost:5173,http://localhost:5174` | Comma-separated CORS allow-list |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/oibsip_pizza?replicaSet=rs0` | Replica set required for transaction workflows |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis connection string |
| `TRUST_PROXY_HOPS` | `0` | Trusted reverse-proxy hops (`0` disables trust proxy so `X-Forwarded-For` is not trusted; set to the approved production proxy hop count) |
| `LOG_LEVEL` | `debug` | Pino log level |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Rate-limit window (15 minutes) |
| `RATE_LIMIT_MAX` | `300` | Requests allowed per window per client |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000` | Stricter auth endpoint rate-limit window (register, verify-email, forgot-password, reset-password) |
| `AUTH_RATE_LIMIT_MAX` | `30` | Auth endpoint requests allowed per window per client |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | `60000` | Login endpoint rate-limit window |
| `LOGIN_RATE_LIMIT_MAX` | `10` | Login requests allowed per window per IP |
| `AUTHENTICATED_RATE_LIMIT_WINDOW_MS` | `60000` | Authenticated-user rate-limit window |
| `AUTHENTICATED_RATE_LIMIT_MAX` | `100` | Requests allowed per window per authenticated account |
| `JWT_ACCESS_SECRET` | dev-only default | HMAC signing secret, min 32 chars; in production both the development default and the `.env.example` placeholder are rejected |
| `JWT_ACCESS_TTL_MINUTES` | `60` | Access token lifetime |
| `REFRESH_TOKEN_TTL_DAYS` | `3` | Refresh token/session lifetime (rotation issues a fresh expiry) |
| `EMAIL_PROVIDER` | `unconfigured` | Only the unconfigured placeholder is supported until a provider adapter is approved |
| `EMAIL_FROM` | unset | Optional sender address for a future provider adapter |
| `EMAIL_VERIFICATION_URL` | `http://localhost:5173/verify-email` | Base URL used to build verification links |
| `EMAIL_VERIFICATION_TOKEN_TTL_MINUTES` | `1440` | Verification token lifetime (24 hours) |
| `PASSWORD_RESET_URL` | `http://localhost:5173/reset-password` | Base URL used to build password reset links; production rejects localhost URLs |
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | `20` | Password reset token lifetime in minutes (1–1440; owner-approved default 20) |
| `PASSWORD_HASH_MEMORY_COST` | `65536` | Argon2id memory cost in KiB (64 MiB) |
| `PASSWORD_HASH_TIME_COST` | `3` | Argon2id iteration count |
| `PASSWORD_HASH_PARALLELISM` | `1` | Argon2id parallelism |

### Frontends (`apps/client/customer/.env.example`, `apps/client/admin/.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `VITE_API_BASE_URL` | `http://localhost:4000/api/v1` | Must be an `http:` or `https:` URL |

Copy each `.env.example` to `.env` in the same directory. Never commit `.env` files or secrets.

## 5. Available Scripts

### Root (`WebDev-L3-PizzaDelivery/`)

| Script | Purpose |
|---|---|
| `npm run dev:api` | Start API in watch mode (port 4000) |
| `npm run start:api` | Run built API (`apps/server/dist/server.js`) |
| `npm run build:api` | Build API |
| `npm run typecheck:api` | Type-check API |
| `npm run dev:customer` | Start Customer app (port 5173) |
| `npm run build:customer` | Build Customer app |
| `npm run typecheck:customer` | Type-check Customer app |
| `npm run dev:admin` | Start Admin app (port 5174) |
| `npm run build:admin` | Build Admin app |
| `npm run typecheck:admin` | Type-check Admin app |
| `npm run lint` | Lint the monorepo with ESLint |
| `npm run lint:fix` | Lint and apply automatic fixes |
| `npm run typecheck` | Type-check every workspace |
| `npm run build` | Build every workspace |
| `npm run test` | Run tests in every workspace |
| `npm run test:integration` | Run API integration tests (requires local MongoDB replica set and Redis) |

### Workspace Scripts

- API (`apps/server`): `dev`, `build`, `start`, `typecheck`, `test`, `test:watch`.
- Customer (`apps/client/customer`): `dev`, `preview`, `build`, `typecheck`.
- Admin (`apps/client/admin`): `dev`, `preview`, `build`, `typecheck`.

## 6. How to Run Each Application

Install dependencies from the project root:

```bash
npm install
```

### API

```bash
cp apps/server/.env.example apps/server/.env   # adjust local values
npm run dev:api                                # development
npm run build:api && npm run start:api         # production build
```

MongoDB (replica set for transactions) and Redis must be reachable for the API process to start, because startup connects to both before listening.

### Customer Application

```bash
cp apps/client/customer/.env.example apps/client/customer/.env   # optional; defaults are safe for local development
npm run dev:customer                                              # http://localhost:5173
npm run build:customer
```

### Admin Application

```bash
cp apps/client/admin/.env.example apps/client/admin/.env   # optional; defaults are safe for local development
npm run dev:admin                                          # http://localhost:5174
npm run build:admin
```

## 7. Health Endpoints

- `GET /api/v1/health/live` - process liveness; does not require external dependencies.
- `GET /api/v1/health/ready` - readiness; returns HTTP 503 if MongoDB or Redis is unavailable.
- `GET /api/v1/health` - aggregate dependency health.

Readiness reports only MongoDB and Redis connectivity. It does not verify Razorpay, email-provider, or worker-level functionality.

## 8. Customer Registration and Email Verification (IAM Step 2)

- `POST /api/v1/auth/register` - creates a normalized, pending, unverified customer account. Caller-supplied `role`, `status`, and `emailVerified` fields are rejected. Passwords must be 8-128 characters with at least one letter and one number and are hashed with Argon2id.
- Registration returns `202` with the neutral message "Registration request received." and `data: { "status": "accepted" }`. Successful registration, duplicate email registration (active, suspended, or pending), configured-provider verification-email delivery failure, cleanup failure, and pending-recovery delivery failure all return this same response; the response does not claim that email delivery succeeded. Duplicate detection remains internal to the repository with the unique email index unchanged.
- Duplicate registration for an active or suspended account does not rotate verification credentials and does not send an email. Duplicate registration for a pending, unverified account sends a fresh verification email only to the stored normalized email address; it never changes the stored password, profile fields, role, status, or verification state from the retry request. Only after that delivery succeeds does the service atomically store the new token hash and expiry, conditional on the account still being pending and unverified. If replacement delivery fails, no token state is written and the previously stored, still-valid token remains usable. A successful replacement invalidates the previously stored token under the existing single-token policy. Concurrent failed recovery requests perform no token write and cannot overwrite or restore over a newer successful rotation. Concurrent successful recoveries each write only a token whose email delivery succeeded, so the single current token always corresponds to a successfully delivered replacement; earlier successfully delivered tokens may be invalidated by a later successful replacement. If the account is verified or suspended before the post-delivery update, the conditional update does not write token state. No new endpoint, schema field, index, or background worker is added.
- When a newly created pending registration fails verification-email delivery, the service attempts the existing compensating delete. Cleanup outcomes are logged truthfully without tokens or provider errors: deletion success, cleanup returning `false`, and cleanup throwing are logged with distinct messages, and rollback success is never logged when deletion did not succeed. If cleanup returns `false` or throws, the pending account remains and is recoverable through a later duplicate registration. When delivery fails during pending-account recovery, no token state is written: the previously stored token remains unchanged and usable while unexpired, and the account remains pending and eligible for retry on a later duplicate registration. No background retry worker exists, so recovery relies on the user retrying registration.
- Missing email-provider configuration returns the same `503` response before account lookup for both new and existing emails. This reduces enumeration through registration responses, but response timing can still differ because a new account performs a write and delivery attempt while a duplicate stops at the uniqueness conflict and may perform recovery work.
- `POST /api/v1/auth/verify-email` - atomically consumes an unexpired verification token hash, activates only a pending account, and clears the verification hash and expiry. Invalid, expired, reused, and suspended-account attempts receive the same generic error.
- Verification tokens are generated from 32 cryptographically random bytes and only the SHA-256 hash and expiry are persisted. Token hashes are single-use and never returned by the API, and raw tokens are never persisted, returned, or logged.
- No email provider is implemented yet. The provider-independent `EmailSender` boundary uses an explicit unconfigured adapter that returns HTTP 503 (`EMAIL_DELIVERY_NOT_CONFIGURED`); pending registration delivery failure attempts compensating cleanup, while pending-account recovery delivery failure leaves the previously stored token unchanged and the account eligible for a later retry.

## 8.1 Authentication and Session Management (IAM Step 3)

> **Approval status note:** The Step 3 behavioral parameters below (token lifetimes, cookie attributes, Argon2id cost, rate limits, and the login/refresh/logout/me endpoint contracts) were explicitly approved by the project owner on 2026-12-22, together with the `jsonwebtoken` `^9.0.3` dependency, consumed-session access-token rejection, access-cookie logout fallback, and `TRUST_PROXY_HOPS`. The approval record is maintained in `docs/api/api-contract.md` section 6.3.

- `POST /api/v1/auth/login` - body `{ email, password }` (`email` normalized; `password` non-empty, max 128; unknown fields rejected). Login is rate-limited to 10 requests/minute/IP by default. Success returns `200` with `{ user }` (public profile only) and sets two HttpOnly, `SameSite=Strict` cookies: `oibsip_access_token` (JWT HS256, `Path=/api/v1`, 60-minute lifetime) and `oibsip_refresh_token` (opaque 256-bit random token, `Path=/api/v1/auth`, 3-day lifetime). `Secure` is set when `NODE_ENV=production` (TLS deployments); local HTTP development/tests omit it. Tokens never appear in response bodies. Session metadata sanitizes the `User-Agent` (trimmed and truncated to 512 characters) and IP address (trimmed and truncated to 64 characters) before persistence.
- Login failures (unknown email, wrong password, pending/unverified account, suspended account) all return `401` with the identical body `{"success":false,"message":"Invalid email or password","data":{"code":"INVALID_CREDENTIALS"}}` and no cookies. Unknown-email attempts verify against a fixed Argon2id dummy hash to reduce timing differences. Only `active` + `emailVerified` accounts can obtain sessions. Successful login records `lastLoginAt`.
- Refresh tokens are stored only as SHA-256 hashes in `refreshSessions` with `userId`, `familyId`, `expiresAt`, `consumedAt`, `revokedAt`, `revocationReason`, `replacedBySessionId`, `userAgent`, and `ipAddress`. No schema or index changes were made.
- `POST /api/v1/auth/refresh` - reads the refresh cookie and rotates on every successful use inside a MongoDB replica-set transaction: the replacement session is created in the same family, the presented session is marked consumed with `replacedBySessionId`, and last-used tracking is updated atomically. If any step fails or the consume loses a concurrent race, the transaction rolls back (no orphan replacement session persists), the family is revoked outside the transaction with reason `reuse_detected`, and the caller receives `401 INVALID_REFRESH_TOKEN`. New access/refresh cookies are issued only after commit. Re-presenting a consumed token revokes the entire family with reason `reuse_detected`. Expired, missing, revoked, or ineligible-account sessions return `401 INVALID_REFRESH_TOKEN`, and auth cookies are cleared on failure.
- Access tokens bound to a consumed (rotated), revoked, or expired session are rejected immediately. In particular, after a successful refresh the previous session's access token no longer authenticates even though it has not reached its own JWT expiry; clients must use the newly issued access token.
- `POST /api/v1/auth/logout` - revokes the session matching the presented refresh cookie with reason `logout`, clears both cookies, and returns `200` `{ "status": "logged_out" }`. If the refresh cookie is absent or does not match a session but a valid access cookie is present, the token is verified and the session bound to its `sid` is revoked instead. Idempotent without cookies. Access tokens bound to the revoked session fail on the next request.
- `GET /api/v1/auth/me` - requires a valid access cookie and enforces the authenticated-user limit (100 requests/minute/account, keyed by account id). The access token is verified, then the account and bound session are loaded from the database on every request. Role and status come from `Account.Role`/persisted status, never from token claims alone; suspended/unverified accounts, consumed/revoked/expired/mismatched sessions, and malformed tokens return `401 UNAUTHENTICATED`. Returns `200` with `{ user }`.
- Trusted proxies are configured explicitly with validated `TRUST_PROXY_HOPS` (default `0`, disabling `trust proxy`). Production deployments behind a TLS-terminating reverse proxy must set this to the approved hop count so login/global rate-limit keys and session IP metadata use the forwarded client address; without configuration, `X-Forwarded-For` headers are ignored.
- Reusable authorization middleware `authenticate` and `authorizeRoles(...roles)` are provided; missing authentication returns `401 UNAUTHENTICATED`, insufficient role returns `403 FORBIDDEN`. IAM Step 4 adds centralized `authorize(permission)` with the approved permission matrix in `docs/security/authorization.md`.
- Argon2id defaults were updated to 64 MiB memory, 3 iterations, parallelism 1. Password hashing now also exposes verification with malformed hashes treated as non-matches.
- Logger redaction now also covers `set-cookie` headers and access/refresh token fields.
- New dependency: `jsonwebtoken` (`^9.0.3`) with `@types/jsonwebtoken`; `npm audit` reported 0 vulnerabilities after install.
- Pending-account recovery handles post-delivery verification-token rotation failures without exposing tokens: if the conditional rotation returns `null`, a warning is logged with a neutral reason; if it throws, an error is logged with only the user id and error name. In both cases the response remains the neutral `202` registration envelope and the previously stored token remains unchanged and eligible for retry.
- Production environment validation rejects both the development default and the `.env.example` placeholder value for `JWT_ACCESS_SECRET`.

## 8.2 Authorization and Access Control (IAM Step 4)

> The detailed endpoint authorization matrix, approved role/permission definitions, resource ownership matrix, administrative capability matrix, real-time assessment, threat assessment, and unresolved decisions are maintained in `docs/security/authorization.md`.

- Centralized policy module `apps/server/src/shared/security/authorization.ts` defines exactly the approved permission identifiers (`Products.Read/Create/Update/Delete`, `Orders.Create/ReadOwn/ReadAll/Manage`, `Inventory.Read/Manage`, `Dashboard.Access`) and the exact `customer`/`admin` matrix from `docs/requirements/requirement.md` §6.3 and `docs/architecture/system-architecture.txt` §7.3. Roles are not hierarchical. `hasPermission` and `isUserRole` deny unknown roles, unknown permissions, and malformed values by default. `isResourceOwner` compares the trusted authenticated user id with the persisted owner id.
- Authorization middleware `apps/server/src/middleware/authorize.ts` separates authorization from authentication (`middleware/authenticate.ts`). `authorize(permission)` enforces the centralized permission policy; `authorizeRoles(...roles)` preserves the existing explicit role gate. Both evaluate the database-backed `AuthContext` and return `401 UNAUTHENTICATED` / `403 FORBIDDEN` with the standard envelope. `authorizeRoles` and the policy helpers are re-exported from the identity module index.
- Existing endpoints were classified without adding or changing endpoint contracts. Public: `GET /`, `GET /api/v1/health/live`, `GET /api/v1/health/ready`, `GET /api/v1/health`, `POST /api/v1/auth/register`, `POST /api/v1/auth/verify-email`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`. Authenticated: `GET /api/v1/auth/me` (self profile only, derived from `auth.userId`; no id parameter). No administrative, order, cart, catalog, payment, inventory, or dashboard endpoints exist yet.
- Registration continues to reject caller-supplied `role`, `status`, and `emailVerified` and always creates `customer`; authorization decisions use persisted `Account.Role` rather than JWT role claims or client-provided role hints in query parameters, headers, or bodies. No schema, index, token, cookie, response-envelope, or endpoint-contract change was made.
- Ownership: `/api/v1/auth/me` binds the response to the server-side session identity and is integration-tested with two customers and manipulated query/header identifiers. Order/cart ownership enforcement is a documented boundary for those unimplemented modules.
- Socket.IO is still not initialized; future real-time authorization requirements are recorded in `docs/security/authorization.md` §6. No real-time endpoints or tests were fabricated.

## 8.3 Account Management and Final IAM Security Verification (IAM Step 5)

> **Scope decision (documentation-first):** The approved documentation confirms account-management requirements but defines no API contract for them.
>
> Confirmed in approved documents:
> - FR-02: "Support password recovery and reset" (`docs/requirements/requirement.md` §4); FR-10 lists password reset as a transactional email.
> - Identity & Access module responsibility: "Password recovery" (`docs/architecture/system-architecture.txt` §6.4); password reset emails are listed as a background job type (§10.3).
> - Database contract (`docs/database/database-schema.md` §2–§3): `passwordResetTokenHash` and `passwordResetExpiresAt` on `users`; reset tokens must be hashed, expiring, and single-use; a successful password change/reset must revoke all active refresh sessions; `password_changed` is an approved refresh-session revocation reason. `docs/database/database-validation.txt` requires the test "Password reset revokes active sessions".
> - FR-16/FR-17: `preferredLanguage` and `preferredTheme` are persisted user preferences.
> - Customer capability "Manage their account information" (`requirement.md` §3.1) is not further specified.
>
> Not present in any approved document: endpoint methods/paths (request and consume reset), request/response schemas, HTTP status codes, error codes, rate-limit policy, reset URL/TTL environment configuration names/defaults, email template/content/localization, eligibility rules for pending/suspended/unverified accounts, whether reset consumes tokens or sets cookies, and profile/preferences update endpoints. `docs/api/api-contract.md` §2 and §4 forbid inferring contracts or independently assigning status codes.
>
> **Implementation decision:** No account-management endpoint, password-reset flow, email template, schema change, or configuration key was invented in Step 5. `docs/api/api-contract.md` §7 lists no approved account-management or password-reset endpoint. Password recovery/reset is **blocked** pending the project-owner decisions listed below.

### Existing Account Management surface (unchanged in Step 5)

- `GET /api/v1/auth/me` returns the authenticated account's own public profile including `preferredLanguage` and `preferredTheme`; identity is derived from the server-side session and no account identifier parameter is accepted.
- Registration accepts and persists optional `preferredLanguage` (`en`/`ar`) and `preferredTheme` (`light`/`dark`).
- The `User` model already defines `passwordResetTokenHash`/`passwordResetExpiresAt` with sensitive-field redaction, and the refresh-session schema already supports the `password_changed` revocation reason. No repository method, service method, email adapter method, route, validation schema, or rate limiter exists for issuing or consuming a password reset token.
- Profile editing, authenticated password change, email change, account deletion, and session listing/management are not documented in approved API contracts; they were not implemented.

### Final IAM security review (implemented surface)

Reviewed registration, email verification, login, refresh rotation/replay detection, logout, `/auth/me`, authorization policy/middleware, cookies/tokens, password hashing, validation, rate limiting, error handling, CORS/helmet configuration, logging redaction, environment validation, and the existing unit/integration suites. **Result: no Critical or High severity findings for the implemented IAM surface.** Controls confirmed include Argon2id password hashing with malformed-hash safety, SHA-256 hash-only refresh/verification token storage, constant-time token-hash comparison, HttpOnly `SameSite=Strict` cookies with `Secure` in production, transactional refresh rotation with family revocation on reuse/concurrency loss, immediate rejection of consumed/revoked sessions, database-backed role/status checks on every authenticated request, strict Zod schemas that reject protected fields, session-bound profile ownership, explicit CORS allow-list, Helmet headers, multiple rate limits with the standard envelope, no token/secret exposure in responses, and structured-logger redaction.

| Severity | Observation | Disposition |
|---|---|---|
| Low | Malformed JSON, bodies over the 1 MB limit, and requests from unapproved CORS origins reach the generic error handler and return the standard `500` envelope. The body limit and CORS origin rejection are still enforced (no route processing, no CORS allow header), and no stack trace or internal detail is returned outside development mode. `api-contract.md` does not approve `400`, `413`, or CORS-rejection status mappings. | Deferred pending project-owner approval of status-code mappings; no bypass or data exposure. |
| Low | Rate limiting uses the default in-memory store, so counters are per API process and reset on restart. | Acceptable for the current single-process scope; a shared store is required before horizontally scaled production deployment and is an infrastructure/owner decision. |
| Low | Unknown-email login verifies against a fixed dummy Argon2id hash using the approved defaults (64 MiB / 3 iterations / parallelism 1). If a deployment overrides `PASSWORD_HASH_*` parameters, dummy verification work can differ from real account verification work, creating a minor timing difference. | Deferred/minor; defaults match the approved parameters. Revisit if production overrides Argon2id costs. |
| Informational | `POST /api/v1/auth/logout` given an already-consumed refresh cookie revokes that consumed session rather than its active replacement; the documented access-cookie fallback covers absent/unmatched refresh cookies, and consumed sessions already reject authentication. | Documented behavior; no privilege escalation. |
| Informational | In `development` mode unexpected errors include `error.message` in response `data.detail`; test/production return `data: null`. | Accepted per engineering standards. |
| Informational | Logger redaction covers authorization/cookie/`set-cookie` headers and password/token fields; the email adapter test asserts the raw verification token is not logged. There is no dedicated runtime capture test for every redacted field path. | Reviewed; track per feature. |

Added baseline security tests in `apps/server/src/app.security.test.ts`: Helmet security headers and removal of `x-powered-by`; configured CORS origin with credentials; absence of CORS allow headers for unapproved origins; rejection of JSON bodies larger than the 1 MB limit. Existing authentication/session/authorization tests are unchanged.

### Owner decisions required before password recovery/reset implementation

1. Endpoint methods/paths for requesting a reset and consuming a reset token.
2. Request and response schemas, error codes, HTTP status mappings, and neutral-response behavior for unknown/ineligible accounts.
3. Rate-limit policy for reset request and token submission (limits, window, keying).
4. Reset URL and token TTL configuration names/defaults, and whether reset clears existing auth cookies.
5. Email content/template/localization and delivery behavior when the email provider is unconfigured or fails (including effect on stored token state).
6. Eligibility rules for pending, unverified, suspended, or already-active accounts.
7. Whether profile editing, password change, email change, account deletion, or session listing/management are in scope and, if so, their approved contracts; the current docs do not define them.

> **Status update (2026-12-22):** The project owner subsequently approved FR-02 password recovery/reset, which was implemented under that approval (see §8.4 and `docs/api/api-contract.md` §6.5). Owner decisions 1–6 are resolved by that approval: (1) endpoints `POST /api/v1/auth/forgot-password` and `POST /api/v1/auth/reset-password`; (2) strict request schemas, neutral `202` forgot-password response, `200` reset response, and the `400 INVALID_RESET_TOKEN` / `503 EMAIL_DELIVERY_NOT_CONFIGURED` error envelopes; (3) reuse of the existing `authRateLimiter` with no dedicated configuration; (4) `PASSWORD_RESET_URL` and `PASSWORD_RESET_TOKEN_TTL_MINUTES` (default 20, owner override), with existing auth cookies cleared on successful reset and no new login cookies issued; (5) synchronous delivery through the existing `EmailSender` extended with `sendPasswordResetEmail`, a minimal reset email containing the reset URL and expiration, neutral `202` on configured-provider delivery failure with no new token written, and the `503` pre-lookup behavior when unconfigured; (6) eligibility limited to `active` + `emailVerified` accounts. Decision 7 (profile/preferences update, authenticated password change, email change, account deletion, and session listing/management contracts) remains pending owner approval and unimplemented.

## 8.4 Password Recovery and Reset (FR-02)

> **Approval status note:** Explicitly approved by the project owner on 2026-12-22; the contract record is in `docs/api/api-contract.md` §6.5. The owner overrode the reset token TTL default to 20 minutes. Follow-up owner decisions on 2026-12-22 retained the neutral forgot-password response as an intentional privacy-preserving exception to the §6.1 delivery-claim rule and temporarily accepted the synchronous-delivery timing side-channel risk for the MVP as a deferred security improvement.

- `POST /api/v1/auth/forgot-password` - strict body `{ email }` (trimmed, lowercased, valid email, max 254 characters); uses the existing `authRateLimiter`. Returns `202` with the neutral envelope `{ success: true, message: "If an account exists for that email, a password reset email has been sent.", data: { status: "accepted" } }` for known eligible accounts, unknown emails, ineligible accounts (pending, suspended, unverified), and configured-provider delivery or rotation failures. When email delivery is unconfigured, returns `503` `{ success: false, message: "Email delivery is not configured", data: { code: "EMAIL_DELIVERY_NOT_CONFIGURED" } }` before account lookup for both known and unknown emails.
- Only `active` + `emailVerified` accounts are eligible to receive a reset email or consume a reset token.
- Reset tokens reuse `generateVerificationToken()` (32 random bytes, base64url) and `hashVerificationToken()` (SHA-256 hex). Only `passwordResetTokenHash`/`passwordResetExpiresAt` are persisted, using the existing partial unique index and sensitive-field redaction; no schema or index changes were made. The token TTL is `PASSWORD_RESET_TOKEN_TTL_MINUTES` (default 20). Raw tokens are never stored, returned by the API, or logged.
- Token-state behavior: delivery is attempted synchronously via `EmailSender.sendPasswordResetEmail` (`{ to, firstName, resetToken, expiresInMinutes }`) before persistence, with the reset URL built from `PASSWORD_RESET_URL` and the token as the `token` query parameter. Failed delivery writes no new token and preserves any previously valid token; a successful new request conditionally replaces the previous token on an account still active and verified. Delivery and rotation failures are logged safely with no raw token, email address, or provider error details, and never alter the neutral response.
- Residual timing side channel: unknown or ineligible forgot-password requests return after the account lookup, while eligible accounts await synchronous email delivery and conditional token rotation before returning the same response body. Response-body neutrality is not timing resistance. The owner temporarily accepts this residual risk for the MVP (2026-12-22); no timing equalization, asynchronous delivery, queues, workers, or additional infrastructure are introduced. This is recorded as a deferred security improvement for future reassessment.
- Logging: `apps/server/src/config/logger.ts` redacts `*.resetToken` alongside the existing token fields; `apps/server/src/config/logger.test.ts` verifies that logging a password-reset message object emits `[REDACTED]` and not the raw token.
- Neutral response and §6.1 rule: the owner confirmed on 2026-12-22 that the §6.1 rule against claiming email delivery applies to registration and email verification, and that the approved forgot-password response `"If an account exists for that email, a password reset email has been sent."` is an intentional privacy-preserving exception retained unchanged. The same response remains independent of account existence, eligibility, and email-delivery outcome.
- Email boundary: the existing `EmailSender` interface was extended with `sendPasswordResetEmail` and the unconfigured adapter supports it; no provider, queue, worker, template engine, or localization subsystem was added. A minimal reset email carries the reset URL and expiration duration.
- Environment configuration: `PASSWORD_RESET_URL` defaults to `http://localhost:5173/reset-password` in development and is rejected at startup in production when it points to localhost; `PASSWORD_RESET_TOKEN_TTL_MINUTES` is validated as an integer from 1 to 1440 with default 20.
- `POST /api/v1/auth/reset-password` - strict body `{ token, password }` (`token` trimmed, 1–512 characters; `password` 8–128 characters with at least one letter and one digit); uses the existing `authRateLimiter`. Success returns `200` `{ success: true, message: "Password reset successful", data: { status: "password_reset" } }`. Invalid, expired, reused, or ineligible-account tokens return `400` `{ success: false, message: "Invalid or expired password reset token", data: { code: "INVALID_RESET_TOKEN" } }`.
- Reset flow: the password is hashed with the existing Argon2id hasher before the transaction; a MongoDB replica-set transaction atomically consumes the matching unexpired token hash on an active, email-verified account, updates `passwordHash`, clears the reset hash and expiry, and revokes all not-yet-revoked refresh sessions with reason `password_changed`. Concurrent consumption succeeds at most once; losing attempts roll back and return `400 INVALID_RESET_TOKEN`. If session revocation or any transaction step fails, the transaction rolls back and no password change or revocation persists.
- On successful reset the existing authentication cookies are cleared and no new login cookies are issued; failed reset attempts do not clear cookies. Access tokens bound to revoked sessions and old refresh cookies are rejected afterward; the user logs in again with the new password.
- Repository/service additions: `findPasswordResetTargetByEmail`, `rotatePasswordResetTokenByEmail`, and `consumePasswordResetTokenAndUpdatePassword` in `user.repository.ts`; `revokeAllForUser` in `refresh-session.repository.ts`; `requestPasswordReset` and `resetPassword` in `auth.service.ts`; validation schemas in `validators/auth.schemas.ts`; routes in `auth.routes.ts`. No dependencies or database schema/index changes were introduced.

## 9. Verification Results

### FR-02 and final workspace verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after implementing FR-02 password recovery/reset and addressing follow-up review findings against real local infrastructure:

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/api`, `@oibsip/customer-web`, and `@oibsip/admin-web` |
| `npm run lint` | 0 | Passed with no errors or warnings |
| `npm test` | 0 | Passed: 20 test files, 88 tests (includes logger `resetToken` redaction test) |
| `npm run test:integration` | 0 | Passed: 8 test files, 90 tests against the real local MongoDB replica set; Redis was exercised only by the infrastructure and lifecycle suites |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |

`npm audit` was not rerun for FR-02 because no dependencies were added or changed; the last audit on 2026-12-22 reported `found 0 vulnerabilities` (historical Step 5 run below).

The integration suite used the real local MongoDB replica set `rs0` (per-run test database); Redis test database 15 was used only by `infrastructure/infrastructure.integration.test.ts` and `lifecycle.integration.test.ts`. No service mocks were used. The identity integration suites, including FR-02 coverage in `apps/server/src/modules/identity/auth.password-reset.integration.test.ts`, use the real MongoDB replica set only and do not connect to or use Redis. Dedicated FR-02 rate-limit tests are `auth.forgot-password.rate-limit.test.ts` and `auth.reset-password.rate-limit.test.ts` (kept as separate files because `vi.resetModules()` in a combined file re-registers Mongoose models); `config/logger.test.ts` covers `*.resetToken` log redaction. Authorization middleware unit tests use the repository's existing mocked-repository convention for unit isolation; real-database identity/session authorization behavior is covered by `auth.authorization.integration.test.ts`. The suite still emits pre-existing Mongoose deprecation warnings for the `new` option in `user.repository.ts`; tests pass and the warning is out of scope.

> **Historical note:** The earlier foundation-phase validation ran when local MongoDB and Redis were unavailable. See [Phase 3.1 — Infrastructure Readiness](infrastructure-readiness.md) for that phase's results and remaining limitations. Historical IAM Step 5 evidence (typecheck/lint/build exit 0; 17 unit test files / 80 tests; 7 integration test files / 79 tests; `npm audit` `found 0 vulnerabilities`) is superseded by the current table above; the Step 5 scope and review findings remain in §8.3.

## 9. Known Limitations and Unresolved Issues

- The full integration run requires a local MongoDB replica set and Redis (Redis is used only by the infrastructure and lifecycle suites; identity integration suites require the MongoDB replica set only); it cannot be reported as passing when required services are unavailable.
- Socket.IO initialization is deferred until the real JWT authentication and socket authorization boundary exists; do not expose unauthenticated order events.
- Worker processors and retry/backoff/dead-letter policies are deferred until event contracts are finalized.
- Request correlation IDs are not yet implemented. Authentication rate limits and request-validation schemas exist for the implemented identity endpoints; other sensitive endpoints will add their own as introduced.
- `npm audit` reports 0 vulnerabilities as of the 2026-12-22 verification run.
- npm warns that install scripts for `esbuild` and `msgpackr-extract` are not covered by allowScripts; builds and tests succeeded regardless.
- No ordering, menu, payment, or other business modules/pages are implemented beyond the identity foundation. Authorization policies for those modules exist centrally but their endpoints and ownership enforcement must be implemented and verified when each module is introduced; see `docs/security/authorization.md` §9 for pending owner decisions.
- Password recovery/reset (FR-02) is implemented under §8.4 and `docs/api/api-contract.md` §6.5. Profile editing, authenticated password change, email change, account deletion, and session-management endpoints are not implemented because no approved API contracts define them; see §8.3 for the required owner decisions (decision 7).
- Malformed/oversized JSON and unapproved-origin CORS requests currently use the generic `500` envelope pending approved status-code mappings; see §8.3 observations.

## 10. Next Implementation Sequence

1. Review and commit the validated foundation on `development`.
2. Implement Identity & Access models and services from the approved database contract (separate task; not started here).
3. Add JWT access-token verification and refresh-session rotation/reuse detection.
4. Initialize Socket.IO with authenticated connection middleware after the identity boundary exists.
5. Add feature-specific rate limits and centralized request schemas as endpoints are introduced.
