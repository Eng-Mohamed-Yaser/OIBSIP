# Phase 3 - Backend Foundation & Project Setup

**Status:** Foundation validated  
**Development branch:** `development`  
**Runtime baseline:** Node.js 22+ and npm 10+  
**Historical foundation-phase note:** No business modules were implemented in the original foundation phase; current implemented backend status (2026-12-22) includes IAM/FR-02, the Pizza Catalog backend, and the Ingredients & Inventory admin HTTP module (§8.6) (see Sections 8.4, 8.5, 8.6, and the verification tables in Section 9). **Current module closure status (2026-12-22):** IAM - **PASS, READY TO CLOSE**; Pizza Catalog - **PASS, READY TO CLOSE**; Ingredients & Inventory (FR-13 HTTP contract) - **IMPLEMENTED AND VERIFIED** (all seven admin routes, tests passing); Order Management & Checkout (Cart/Orders/Payments/Reservations/Outbox domain layer, FR-14 service/persistence) - **IMPLEMENTED, PENDING OWNER DECISIONS** (no HTTP routes mounted; Groups 4–6 database schema approval confirmed; API contracts unresolved; see §8.8).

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
| `PASSWORD_RESET_TOKEN_TTL_MINUTES` | `10` | Password reset token lifetime in minutes (1–1440; owner-approved default 10) |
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
- Existing endpoints were classified without adding or changing endpoint contracts. Public: `GET /`, `GET /api/v1/health/live`, `GET /api/v1/health/ready`, `GET /api/v1/health`, `POST /api/v1/auth/register`, `POST /api/v1/auth/verify-email`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`. Authenticated: `GET /api/v1/auth/me` (self profile only, derived from `auth.userId`; no id parameter). At IAM Step 4, no administrative, order, cart, catalog, payment, inventory, or dashboard endpoints existed yet; catalog and inventory admin endpoints were subsequently added and are documented in §8.5 and §8.6.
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

> **Status update (2026-12-22):** The project owner subsequently approved FR-02 password recovery/reset, which was implemented under that approval (see §8.4 and `docs/api/api-contract.md` §6.5). Owner decisions 1–6 are resolved by that approval: (1) endpoints `POST /api/v1/auth/forgot-password` and `POST /api/v1/auth/reset-password`; (2) strict request schemas, neutral `202` forgot-password response, `200` reset response, and the `400 INVALID_RESET_TOKEN` / `503 EMAIL_DELIVERY_NOT_CONFIGURED` error envelopes; (3) reuse of the existing `authRateLimiter` with no dedicated configuration; (4) `PASSWORD_RESET_URL` and `PASSWORD_RESET_TOKEN_TTL_MINUTES` (owner-approved default 10 minutes), with existing auth cookies cleared on successful reset and no new login cookies issued; (5) synchronous delivery through the existing `EmailSender` extended with `sendPasswordResetEmail`, a minimal reset email containing the reset URL and expiration, neutral `202` on configured-provider delivery failure with no new token written, and the `503` pre-lookup behavior when unconfigured; (6) eligibility limited to `active` + `emailVerified` accounts. Decision 7 (profile/preferences update, authenticated password change, email change, account deletion, and session listing/management contracts) remains pending owner approval and unimplemented.

## 8.4 Password Recovery and Reset (FR-02)

> **Approval status note:** Explicitly approved by the project owner on 2026-12-22; the contract record is in `docs/api/api-contract.md` §6.5. The owner initially overrode the reset token TTL default to 20 minutes and later set the owner decision to **10 minutes** (2026-12-23); implementation, tests, and current contract docs now use the 10-minute default. Follow-up owner decisions on 2026-12-22 retained the neutral forgot-password response as an intentional privacy-preserving exception to the §6.1 delivery-claim rule and temporarily accepted the synchronous-delivery timing side-channel risk for the MVP as a deferred security improvement.

- `POST /api/v1/auth/forgot-password` - strict body `{ email }` (trimmed, lowercased, valid email, max 254 characters); uses the existing `authRateLimiter`. Returns `202` with the neutral envelope `{ success: true, message: "If an account exists for that email, a password reset email has been sent.", data: { status: "accepted" } }` for known eligible accounts, unknown emails, ineligible accounts (pending, suspended, unverified), and configured-provider delivery or rotation failures. When email delivery is unconfigured, returns `503` `{ success: false, message: "Email delivery is not configured", data: { code: "EMAIL_DELIVERY_NOT_CONFIGURED" } }` before account lookup for both known and unknown emails.
- Only `active` + `emailVerified` accounts are eligible to receive a reset email or consume a reset token.
- Reset tokens reuse `generateVerificationToken()` (32 random bytes, base64url) and `hashVerificationToken()` (SHA-256 hex). Only `passwordResetTokenHash`/`passwordResetExpiresAt` are persisted, using the existing partial unique index and sensitive-field redaction; no schema or index changes were made. The token TTL is `PASSWORD_RESET_TOKEN_TTL_MINUTES` (owner-approved default 10 minutes). Raw tokens are never stored, returned by the API, or logged.
- Token-state behavior: delivery is attempted synchronously via `EmailSender.sendPasswordResetEmail` (`{ to, firstName, resetToken, expiresInMinutes }`) before persistence, with the reset URL built from `PASSWORD_RESET_URL` and the token as the `token` query parameter. Failed delivery writes no new token and preserves any previously valid token; a successful new request conditionally replaces the previous token on an account still active and verified. Delivery and rotation failures are logged safely with no raw token, email address, or provider error details, and never alter the neutral response.
- Residual timing side channel: unknown or ineligible forgot-password requests return after the account lookup, while eligible accounts await synchronous email delivery and conditional token rotation before returning the same response body. Response-body neutrality is not timing resistance. The owner temporarily accepts this residual risk for the MVP (2026-12-22); no timing equalization, asynchronous delivery, queues, workers, or additional infrastructure are introduced. This is recorded as a deferred security improvement for future reassessment.
- Logging: `apps/server/src/config/logger.ts` redacts `*.resetToken` alongside the existing token fields; `apps/server/src/config/logger.test.ts` verifies that logging a password-reset message object emits `[REDACTED]` and not the raw token.
- Neutral response and §6.1 rule: the owner confirmed on 2026-12-22 that the §6.1 rule against claiming email delivery applies to registration and email verification, and that the approved forgot-password response `"If an account exists for that email, a password reset email has been sent."` is an intentional privacy-preserving exception retained unchanged. The same response remains independent of account existence, eligibility, and email-delivery outcome.
- Email boundary: the existing `EmailSender` interface was extended with `sendPasswordResetEmail` and the unconfigured adapter supports it; no provider, queue, worker, template engine, or localization subsystem was added. A minimal reset email carries the reset URL and expiration duration.
- Environment configuration: `PASSWORD_RESET_URL` defaults to `http://localhost:5173/reset-password` in development and is rejected at startup in production when it points to localhost; `PASSWORD_RESET_TOKEN_TTL_MINUTES` is validated as an integer from 1 to 1440 with owner-approved default 10.
- `POST /api/v1/auth/reset-password` - strict body `{ token, password }` (`token` trimmed, 1–512 characters; `password` 8–128 characters with at least one letter and one digit); uses the existing `authRateLimiter`. Success returns `200` `{ success: true, message: "Password reset successful", data: { status: "password_reset" } }`. Invalid, expired, reused, or ineligible-account tokens return `400` `{ success: false, message: "Invalid or expired password reset token", data: { code: "INVALID_RESET_TOKEN" } }`.
- Reset flow: the password is hashed with the existing Argon2id hasher before the transaction; a MongoDB replica-set transaction atomically consumes the matching unexpired token hash on an active, email-verified account, updates `passwordHash`, clears the reset hash and expiry, and revokes all not-yet-revoked refresh sessions with reason `password_changed`. Concurrent consumption succeeds at most once; losing attempts roll back and return `400 INVALID_RESET_TOKEN`. If session revocation or any transaction step fails, the transaction rolls back and no password change or revocation persists.
- On successful reset the existing authentication cookies are cleared and no new login cookies are issued; failed reset attempts do not clear cookies. Access tokens bound to revoked sessions and old refresh cookies are rejected afterward; the user logs in again with the new password.
- Repository/service additions: `findPasswordResetTargetByEmail`, `rotatePasswordResetTokenByEmail`, and `consumePasswordResetTokenAndUpdatePassword` in `user.repository.ts`; `revokeAllForUser` in `refresh-session.repository.ts`; `requestPasswordReset` and `resetPassword` in `auth.service.ts`; validation schemas in `validators/auth.schemas.ts`; routes in `auth.routes.ts`. No dependencies or database schema/index changes were introduced.

## 8.5 Pizza Catalog Backend (FR-03, FR-12, BR-01/02/09/11)

> **Approval status note:** Owner Approved on 2026-12-22; contract record is in `docs/api/api-contract.md` §6.6. Implemented on `development`; changes remain uncommitted until review and commit authorization.

- Module location: `apps/server/src/modules/catalog/` (`types/`, `models/`, `repositories/`, `services/`, `validators/`, `routes/`, `index.ts`), mounted in `app.ts` through an optional `catalogService` dependency.
- Public routes (no authentication): `GET /api/v1/catalog/categories`, `GET /api/v1/catalog/products` (filters `category` slug, `type`, `page`, `limit`; returns `{ items, pagination }`), and `GET /api/v1/catalog/products/:productId` (returns `{ product }` with category summary, flags, discount, backend-computed `effectivePrice`, and read-only recipe ingredients). Public reads exclude inactive categories; unavailable products (`isAvailable: false`) remain visible so customers can identify them.
- Admin routes: `GET/POST /api/v1/admin/catalog/categories`, `PATCH/DELETE /api/v1/admin/catalog/categories/:categoryId`, `GET/POST /api/v1/admin/catalog/products`, and `PATCH/DELETE /api/v1/admin/catalog/products/:productId`. All require `authenticate` and the authenticated-user rate limiter. Per the owner-approved contract, the two admin GET listings use `authorizeRoles('admin')` (admin-only), while mutations use centralized `authorize(permission)` with `Products.Create`/`Products.Update`/`Products.Delete`; product creation also requires `Recipe.Manage` for transactional Recipe bootstrap. Customers receive `403 FORBIDDEN` on every admin catalog route.
- Soft deactivation: `DELETE` sets a category's `isActive: false` or a product's `isAvailable: false`; catalog documents are never physically deleted.
- Pricing and discounts: `effectivePrice` is computed on the backend. A discount is active only when `isActive` is true and `now` is within the optional `[startsAt, endsAt]` window; percentage uses `Math.round(basePrice * (1 - value / 100))`; fixed subtracts integer minor units. Inputs validate percentage 1–100, fixed value less than `basePrice`, integer positive values, and `endsAt > startsAt`; `PATCH` re-validates against the resulting base price and `discount: null` clears it. Flags `{ new, discount, special, other }` are structured booleans that never change price.
- Transactional product bootstrap: product creation validates the product payload and pre-checks category (`404 CATEGORY_NOT_FOUND`) and discount (`400 INVALID_DISCOUNT_CONFIG`) before opening a transaction. `services/product-bootstrap.service.ts` then runs one MongoDB transaction that creates the product without `activeRecipeId`, calls the Recipe service one-way to create initial Recipe v1 with the same session, activates it with the same session, re-reads the product in-session, verifies `products.activeRecipeId` equals Recipe v1, and commits. Public and admin catalog reads, detail lookups, and update/deactivate paths filter/guard to completed products having `activeRecipeId`, so the product is not visible before commit. Any failure rolls back product, recipe, and pointer. Duplicate or concurrent same-slug attempts return `409 SLUG_CONFLICT`, leaving at most one product/recipe pair and no orphans. `activeRecipeId` remains schema-optional internally only for this uncommitted bootstrap state; every completed product has an active recipe pointer, and no new product status field was introduced. Recipe errors propagate (`400 RECIPE_INGREDIENT_NOT_FOUND` / `RECIPE_INGREDIENT_UNIT_MISMATCH`); the old `INVALID_ACTIVE_RECIPE` create path was removed. Direct `activeRecipeId` updates remain rejected by `PATCH`. Catalog reads ingredients read-only from raw `recipes`/`ingredients` collections using approved units (`piece`, `gram`, `milliliter`) and never writes them directly. No database schema/index redesign was made relative to the approved Group 2 design.
- Route input handling consumes the `req.validated` output produced by the shared `validate` middleware through a typed accessor without re-running schemas. Integration fixtures follow the approved recipe invariant (at most one active recipe per product) and approved ingredient units (`piece`, `gram`, `milliliter`). Tests: unit tests `services/pricing.test.ts`, `validators/catalog.schemas.test.ts`, `services/catalog.service.test.ts`, `services/product-bootstrap.service.test.ts`; real-MongoDB integration tests `catalog/catalog.integration.test.ts` and `catalog/product-bootstrap.integration.test.ts` (no Redis usage) covering public reads/filtering/detail/discount/ingredients, admin-only listing and mutation authz, category CRUD, duplicate slug, transactional product/recipe bootstrap visibility and rollback, concurrent same-slug no-orphan behavior, rejection of direct `activeRecipeId` updates, flags, soft deactivation, persistence, and customer denials on all admin catalog routes.
- Documentation updated: `docs/api/api-contract.md` §6.6 and inventory, `docs/security/authorization.md`, `docs/business/business-rules.md` §5.6, and `docs/requirements/requirement.md` FR-03/FR-12 implementation references.
- Public DTO boundary: public product summary/detail DTOs omit the internal `activeRecipeId`; admin product summary/detail DTOs retain it. Internal product persistence, recipe ownership bootstrap/validation, and read-only ingredient projections are unchanged; direct `activeRecipeId` updates remain rejected by `PATCH` validation.
- Deferred low-priority hardening from the closure review: generic HTTP error/status mapping for malformed/oversized JSON and rejected CORS origins (F-05, pending a project-wide API error contract decision). F-03 ingredient-unit validation is now owned by the Recipe module; F-04 duplicate-key mapping for concurrent product creation is addressed by the deployed unique slug index mapping to `409 SLUG_CONFLICT` in the bootstrap path. Owner-accepted FR-02 decisions remain unchanged.

## 8.6 Ingredients & Inventory (FR-13 HTTP implemented; FR-14 service/persistence layer implemented under §8.8, no HTTP routes)

> **Status note (2026-12-22):** The approved database schema (`docs/database/database-schema.md` §6 and §12) and the owner-approved HTTP contract (`docs/api/api-contract.md` §6.7) are implemented on `development`. All seven admin routes are mounted in `app.ts` at `/api/v1/admin/ingredients` with `authenticate`, `authenticatedRateLimiter`, centralized `authorize(permission)`, and strict Zod validation. Recipe management/activation is implemented separately under §8.7. FR-14 recipe-based deduction, order validation, reservations/releases, and payment integration are now implemented at the service/persistence layer under §8.8 (no HTTP routes); low-stock notifications, dashboard statistics, ingredient reactivation, and frontend screens remain out of scope.

- Module location: `apps/server/src/modules/inventory/` (`types/`, `models/`, `repositories/`, `services/`, `validators/`, `routes/`, `index.ts`). The admin router is mounted in `apps/server/src/app.ts`.
- Models follow the approved Group 2 schema: `ingredients` (`name {en, ar}`, `category`, `unit`, `stockQuantity`, `reservedQuantity`, `lowStockThreshold`, `pricing {unitQuantity, unit, price}`, `isAvailable`, timestamps) and append-only `inventoryTransactions` (`ingredientId`, `type`, `quantity`, `unit`, `stockBefore`, `stockAfter`, optional `orderId`, `reservationId`, `reason`, required `performedBy`, optional `idempotencyKey`, `createdAt` only). Units are `piece | gram | milliliter`; categories are `base | sauce | cheese | vegetable | meat`; price is integer EGP minor units. Model-level validation rejects negative/non-finite quantities and `reservedQuantity > stockQuantity`, and requires `pricing.unit === unit`. `performedBy` is required in the model, repository, and service for API-created transactions; no actor is invented from request input. `InventoryTransactionModel` pre-hooks reject model-level update/replace/delete operations to enforce the append-only rule.
- Indexes: `ingredients { category: 1, isAvailable: 1 }`; `inventoryTransactions { ingredientId: 1, createdAt: -1 }` for movement history; `inventoryTransactions { idempotencyKey: 1 }` unique partial (`idempotencyKey` type string) enforcing global key uniqueness across all transactions. No registry or composite idempotency index exists.
- Input validation: strict Zod schemas (`validators/inventory.schemas.ts`) reject unknown fields and forbidden client-controlled fields. Ingredient creation defaults `stockQuantity: 0`, `reservedQuantity: 0`, `isAvailable: true`, defaults `lowStockThreshold: 0`, and rejects client-supplied `stockQuantity`, `reservedQuantity`, or `isAvailable`. Update accepts metadata only, requires at least one field, and rejects stock/reserved/availability mutation. `pricing.unitQuantity` must be positive finite, `pricing.price` a non-negative integer, and `pricing.unit === unit`; pricing/unit relationship failures surface as standard `400` validation issues (including the effective persisted+patch pair on update), not `INVALID_INGREDIENT_PRICING`.
- Domain rules: `availableQuantity = stockQuantity - reservedQuantity` and `isLowStock = availableQuantity <= lowStockThreshold` are computed in responses only (`services/inventory.service.ts`, `services/stock-rules.ts`). Administrative stock adjustments accept only `stock_in` (positive), `manual_adjustment`, and `correction` (non-zero signed); `order_deduction` and `reservation_release` are history-only types rejected in admin requests. `reason` is trimmed 1–500 characters and `idempotencyKey` trimmed 1–200 characters (HTTP validation constraints, distinct from database schema constraints). A unit change is rejected with `409 INGREDIENT_UNIT_IN_USE` when any saved Recipe (active or inactive; no `isActive` filter) references the ingredient. `PATCH` metadata remains allowed on deactivated ingredients. `DELETE` soft-deactivates only (`isAvailable: false`), never deletes documents/transactions, never changes stock/reserved quantities, creates no ledger entry, and repeated `DELETE` returns `200` with the same inactive state.
- Transactional stock adjustment and idempotency: `repositories/stock-adjustment.repository.ts` runs validation/params/session checks, derives `performedBy` from `auth.userId`, builds a canonical payload, and starts a MongoDB replica-set transaction. It looks up the globally unique idempotency key and compares canonical fields (`ingredientId`, `type`, `quantity` with `-0` normalized to `0`, `reason`, `performedBy`; JSON property order/formatting ignored) before loading the ingredient. Matching replay returns the original transaction with current ingredient state, `replayed: true`, HTTP `200`, and no stock/ledger change, and remains valid after deactivation. Different payload returns `409 IDEMPOTENCY_KEY_CONFLICT`. For a new request it loads the ingredient (`404 INGREDIENT_NOT_FOUND`), rejects deactivated ingredients (`409 INGREDIENT_DEACTIVATED`), performs a conditional atomic `findOneAndUpdate` requiring `isAvailable: true` and resulting stock `>= reservedQuantity` and `>= 0` (`409 INSUFFICIENT_STOCK`), appends the immutable ledger record, and commits. Failed adjustments roll back stock and ledger writes. Concurrent same-key requests are serialized by the unique partial index; duplicate-key fallback (`11000`) reloads the committed transaction, replays only on canonical match, otherwise conflicts; concurrent different-key deductions serialize without dropping stock below bounds.
- Low-stock threshold and derived status are implemented in ingredient responses; **low-stock notifications and dashboard summaries remain out of scope and are not implemented**.
- Route/DTO boundary: `routes/inventory.routes.ts` exposes the seven endpoints; `services/inventory.service.ts` maps persistence documents to separate API DTOs and maps outcomes to the approved error codes (`INGREDIENT_NOT_FOUND`, `INGREDIENT_UNIT_IN_USE`, `INSUFFICIENT_STOCK`, `IDEMPOTENCY_KEY_CONFLICT`, `INGREDIENT_DEACTIVATED`). Rate-limit responses use HTTP `429` with `{ success: false, message, data: { code: "RATE_LIMITED" } }` (shared middleware change; see `docs/api/api-contract.md` §6.7 and the rate-limit unit tests). Existing `500` behavior is preserved: `data: null` outside development and `data: { detail }` in development. Transaction history exposes all approved types, optional history-only `orderId`/`reservationId`, and mandatory `performedBy`.
- Tests: unit tests `validators/inventory.schemas.test.ts`, `services/stock-rules.test.ts`, and `services/inventory.service.test.ts` (mocked repositories for unit isolation); real-MongoDB replica-set integration test `inventory.integration.test.ts` (no Redis usage) covering the seven HTTP routes, `401`/`403` on all routes, strict validation/forbidden fields, CRUD/defaults/filters/pagination/sorting, recipe unit guard for active and inactive recipes, metadata updates after deactivation, repeated `DELETE`, adjustment rules and rollback, audit/ledger immutability, history types, idempotent replay/conflict/after-deactivation/concurrent same-key and different-key cases, model/index checks, and catalog product detail reading a created ingredient through an active recipe.
- Local audit (2026-12-22): no existing `inventoryTransactions` records or `oibsip_pizza` database were present in the local MongoDB instance, so no existing transaction records with missing `performedBy` needed migration or correction.
- Deferred/out of scope for this inventory HTTP module: FR-14 recipe-based deduction, order validation, reservations/releases, and payment integration HTTP endpoints, low-stock notifications, dashboard statistics, ingredient reactivation, and frontend. FR-14 deduction/reservation/order/payment workflows are implemented at the service/persistence layer without HTTP routes under §8.8 (Cart, Orders, Payments, Outbox, Checkout, reservation primitives); no Cart/Orders/Payments HTTP routes or frontend pages are mounted. Recipe management/activation is implemented under §8.7; Pizza Builder, notifications, and dashboard remain not implemented.

## 8.7 Recipe Management & Activation (Owner Approved HTTP Contract Implemented)

> **Status note (2026-12-22):** The owner-approved Group 2 `recipes` schema/index invariants, the Recipe service, the four Route HTTP endpoints, and transactional Catalog product bootstrap are implemented on `development`. The contract in `docs/api/api-contract.md` §6.8 is Owner Approved and mounted; all four routes require authentication and the dedicated `Recipe.Read`/`Recipe.Manage` permissions (admin-only), not Inventory permissions.

- Module location: `apps/server/src/modules/recipe/` (`types/`, `models/`, `repositories/`, `services/`, `validators/`, `recipe.routes.ts`, unit tests, integration tests, `index.ts`).
- Mounting and authorization: `apps/server/src/app.ts` mounts `createProductRecipeRouter()` at `/api/v1/admin/catalog` before the admin Catalog router and `createRecipeRouter()` at `/api/v1/admin/recipes`. Product Recipe routes carry route-level `authenticate`, `authenticatedRateLimiter`, and `authorize('Recipe.Manage')`/`authorize('Recipe.Read')` so other `/api/v1/admin/catalog` requests fall through to Catalog unchanged. Routes: `POST /api/v1/admin/catalog/products/:productId/recipes` (`201`, next inactive version, `data.recipe`), `GET /api/v1/admin/catalog/products/:productId/recipes` (`200`, `data: { items, pagination }` version-descending, defaults page=1/limit=20/max=100), `GET /api/v1/admin/recipes/:recipeId` (`200`, `data.recipe`, active or historical), `POST /api/v1/admin/recipes/:recipeId/activate` (`200`, `data.recipe`, transactional activation). Messages: `Recipe version created`, `Recipes retrieved`, `Recipe retrieved`, `Recipe activated`. Internal `RECIPE_ACTOR_NOT_AUTHORIZED` maps at the HTTP boundary to standard `403 FORBIDDEN`. Responses use separate API DTOs `{ id, productId, version, ingredients: [{ ingredientId, quantity, unit }], isActive, createdBy, createdAt, updatedAt }`.
- Validation and mass-assignment boundary: route request schemas validate params, create body, list query, and by-id/activate params strictly. Create accepts only `{ ingredients: [{ ingredientId, quantity, unit }] }`; client-supplied `isActive`, `version`, `createdBy`, `productId`, and unknown fields are rejected with `400`. List accepts only `page`/`limit`; invalid ObjectIds/params/query/body return standard `400` validation envelopes. Missing product returns `404 PRODUCT_NOT_FOUND`; missing recipe returns `404 RECIPE_NOT_FOUND`; ingredient reference/unit failures return `400 RECIPE_INGREDIENT_NOT_FOUND`/`RECIPE_INGREDIENT_UNIT_MISMATCH`.
- Model and approved persistence invariants: `models/recipe.model.ts` implements immutable versioned `recipes` documents with `productId`, positive integer `version` unique per product (`{ productId: 1, version: 1 }` unique index), non-empty `ingredients[{ ingredientId, quantity, unit }]` with positive finite quantities and units `piece | gram | milliliter`, `isActive`, `createdBy`, `createdAt`, `updatedAt`, and the unique partial index on `{ productId: 1, isActive: 1 }` where `isActive: true`. Model middleware permits updates only through the controlled `isActive`/`updatedAt` activation path (update operations require `isActive` and only allow `isActive`/`updatedAt`; existing document `save()` allows only those fields when `isActive` changed), rejects deletes/deleteMany/findOneAndDelete, and restricts `bulkWrite` to inserts. No deletion operation is defined.
- Service API (`services/recipe.service.ts`): `createRecipeVersion(productId, input, createdBy, options?)` validates a persisted active verified admin actor (`403 RECIPE_ACTOR_NOT_AUTHORIZED`), existing product (`404 PRODUCT_NOT_FOUND`), existing ingredients and matching units (`400 RECIPE_INGREDIENT_NOT_FOUND` / `RECIPE_INGREDIENT_UNIT_MISMATCH`), validates/consolidates duplicate ingredient lines by summing quantities in first-seen order (`services/recipe-validation.ts`), computes `max(version)+1`, and creates an inactive version. Duplicate-key version races retry allocation up to `RECIPE_VERSION_MAX_ATTEMPTS = 3` and map exhaustion to `409 RECIPE_VERSION_CONFLICT`. Creating a version never activates it and performs no inventory writes. `listProductRecipes(productId, query?)` lists versions sorted `version: -1` with pagination defaults `page=1`, `limit=20`, max `100`; `getRecipe(recipeId)` reads any version; `activateRecipe(recipeId, options?)` transactionally activates; `resolveRecipeVersion(recipeId, version)` resolves active or historical inactive versions for cart compatibility. Optional `{ session }` options are forwarded to repositories when present; existing no-session call shapes are preserved by conditionally passing the session.
- Transactional activation (`repositories/recipe-activation.repository.ts`): runs in `session.withTransaction` for an external caller or reuses the caller's owning session without nesting when invoked by product bootstrap, loads the target recipe and product in-session, deactivates other product recipes, validates and activates the target via `save({ session })`, and updates `products.activeRecipeId` plus `updatedAt` atomically. Activating the already-active version with a matching product pointer is idempotent. Failures roll back all writes; an internal sentinel aborts if the product disappears; duplicate-key conflicts map to `409 RECIPE_ACTIVATION_CONFLICT`.
- Transactional product bootstrap: `apps/server/src/modules/catalog/services/product-bootstrap.service.ts` imports the Recipe service one-way and runs product create + initial Recipe v1 create + activation in one MongoDB transaction using the same session. Catalog/Recipe code never creates a circular import, and Recipe code never writes ingredient stock/reserved quantities or `inventoryTransactions`.
- Compatibility boundary: Catalog `PATCH` rejects direct `activeRecipeId` updates; public Catalog DTOs hide `activeRecipeId` while admin DTOs retain it; Catalog reads ingredients from the active recipe read-only and only completes products with an active recipe pointer are visible. Historical recipe versions remain stored and resolvable even when inactive.
- Tests: unit tests `validators/recipe.schemas.test.ts`, `services/recipe-validation.test.ts`, `services/recipe.service.test.ts`, and `catalog/services/product-bootstrap.service.test.ts` (mocked repositories for unit isolation); real-MongoDB integration tests `recipe.integration.test.ts` (service-level invariants), `recipe.http.integration.test.ts` (HTTP authz on all four routes, validation/mass assignment, ingredient refs, version/history/reactivation, public Catalog ingredient updates, concurrent activation), and `catalog/product-bootstrap.integration.test.ts` (pre/post-commit visibility, validation and activation-failure rollback after pointer mutation, concurrent same-slug no-orphan behavior). No Redis usage in these suites.
- Deferred scope: low-stock notifications, dashboard statistics, and frontend Recipe screens remain unimplemented; FR-14 deduction/reservation/order/payment workflows are implemented at the service/persistence layer under §8.8 (no HTTP routes).

## 8.8 Order Management & Checkout domain layer (FR-14 + FR-05/06/07/08/15) — service/persistence only

Status: **IMPLEMENTED AT SERVICE/PERSISTENCE LAYER; NO HTTP ROUTES MOUNTED; PENDING OWNER DECISIONS.** The Cart/Orders/Payments/Checkout HTTP contracts remain Pending Owner Approval (`docs/api/api-contract.md` §7); no routes, controllers, or DTO/status mappings were invented. Decision details and evidence are maintained in `docs/implementation/order-checkout-decision-register.md`.

- Implemented modules: `apps/server/src/modules/cart/`, `order/`, `payment/`, `outbox/`, `checkout/`, and inventory reservation primitives (`inventory/*reservation*`, additive exports in `inventory/index.ts` and `inventory/types/inventory.types.ts`).
- **Groups 4–6 database schema approval (owner-confirmed):** `docs/database/database-validation.txt` §9 records the owner-confirmed approval of Groups 4–6 as the implementation baseline and supersedes its historical final "not approved" statement (retained only as superseded evidence). The `database-schema.md` conventions for the differences listed in `docs/implementation/order-checkout-decision-register.md` are the approved baseline, not provisional.
- Webhook security is fail-closed: blank/missing `keySecret`/`webhookSecret` or key id are rejected (`PAYMENT_CONFIG_INVALID` / `PAYMENT_PROVIDER_NOT_CONFIGURED`); HMAC verification rejects empty secrets; `X-Razorpay-Event-Id` is sourced outside the body HMAC and used only for dedupe/routing with payload fallback.
- Payment invariants: unique partial index on `providerOrderId`; `attachProviderOrderId` only from `created` state and never resets terminal/failed/captured states to `pending`; authorized payments transactionally update order `paymentStatus` to `processing` only when allowed by the order state machine.
- Reservation expiry: explicit check available only via isolated `reservationExpiryPolicy: 'isolated' | 'reject_expired'` (default `'isolated'`); no scheduler/worker wired. Recommendation and late-capture implications are recorded in the decision register; owner decision pending.
- Tests: real-MongoDB-replica-set integration suites (`payment.integration.test.ts`, `order.integration.test.ts`, `cart.integration.test.ts`, `inventory-reservation.integration.test.ts`, plus existing `checkout.integration.test.ts`) assert persisted state and rollback; only the Razorpay HTTP provider client is stubbed at the network boundary.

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

### Catalog corrections verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after the owner-approved catalog corrections:

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/api`, `@oibsip/customer-web`, and `@oibsip/admin-web` |
| `npm run lint` | 0 | Passed with no errors or warnings |
| `npm test` | 0 | Passed: 23 test files, 109 tests |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |
| `npx vitest run --config vitest.integration.config.ts src/modules/catalog/catalog.integration.test.ts` (from `apps/server`) | 0 | Passed: 1 file, 4 tests against the real local MongoDB replica set; no Redis usage |

The full `npm run test:integration` suite was **not rerun** for this correction pass; only the catalog integration suite was executed. The catalog integration suite uses real MongoDB and no service mocks. Pre-existing Mongoose `new` option deprecation warnings from identity repository code still appear during the integration run.

> **Historical note:** The earlier foundation-phase validation ran when local MongoDB and Redis were unavailable. See [Phase 3.1 — Infrastructure Readiness](infrastructure-readiness.md) for that phase's results and remaining limitations. Historical IAM Step 5 evidence (typecheck/lint/build exit 0; 17 unit test files / 80 tests; 7 integration test files / 79 tests; `npm audit` `found 0 vulnerabilities`) is superseded by the current table above; the Step 5 scope and review findings remain in §8.3.

### Final IAM and Pizza Catalog closure verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after correcting the stale status documentation and removing `activeRecipeId` from public Catalog DTOs, against the real local MongoDB replica set `rs0` and Redis (Redis used only by the infrastructure/lifecycle suites):

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed with no errors |
| `npm test` | 0 | Passed: 23 test files, 109 tests |
| `npm run test:integration` | 0 | Passed: 9 test files, 94 tests |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |

The closure audit also independently executed this full command set with the same passing result (9 integration files / 94 tests); this finalization pass reran all five commands after the final code and test edits. Pre-existing Mongoose deprecation warnings for the `new` option still appear during integration tests and did not affect results. This finalization pass does not implement deferred items F-03 (ingredient-unit read validation), F-04 (precise duplicate-key mapping), or F-05 (generic HTTP error/status mapping); owner-accepted FR-02 decisions remain unchanged.

### Ingredients & Inventory core verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after implementing the unblocked Ingredients & Inventory domain/persistence core (no HTTP routes). MongoDB replica set `rs0` and Redis were available; the inventory integration suite uses MongoDB only and no service mocks.

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed with no errors or warnings |
| `npm test` | 0 | Passed: 26 test files, 126 tests (includes 17 new inventory unit tests: 3 files) |
| `npm run test:integration` (from `apps/server`) | 0 | Passed: 10 test files, 99 tests against real local MongoDB replica set `rs0`; Redis used only by infrastructure/lifecycle suites (includes 5 new inventory integration tests) |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |

Also executed targeted runs: `npx vitest run --config vitest.config.ts src/modules/inventory` → 3 files / 17 tests passed; `npx vitest run --config vitest.integration.config.ts src/modules/inventory/inventory.integration.test.ts` → 1 file / 5 tests passed. Pre-existing Mongoose deprecation warnings for the `new` option still appear during integration runs and did not affect results. This core-only evidence is historical and superseded by the HTTP module verification below.

### Ingredients & Inventory HTTP module verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after implementing the owner-approved FR-13 HTTP contract (`docs/api/api-contract.md` §6.7). MongoDB replica set `rs0` was used for integration tests; Redis was used only by the infrastructure/lifecycle suites. No service mocks were used for integration tests.

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed (`eslint .`) with no errors or warnings |
| `npm test` | 0 | Passed: 26 test files, 130 tests |
| `npm run test:integration` (from `apps/server`) | 0 | Passed: 10 test files, 111 tests against the real local MongoDB replica set `rs0`; Redis used only by infrastructure/lifecycle suites |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |
| `npx vitest run --config vitest.integration.config.ts src/modules/inventory/inventory.integration.test.ts` (from `apps/server`) | 0 | Passed: 1 file, 17 tests against real MongoDB; no Redis usage |

Pre-existing Mongoose deprecation warnings for the `new` option in `apps/server/src/modules/identity/repositories/user.repository.ts` still appear during integration runs and did not affect results. Rate-limit unit tests and identity rate-limit suites were updated to verify the unified `429` body `{ success: false, message, data: { code: "RATE_LIMITED" } }`. Existing `500` behavior remains unchanged (`data: null` outside development, `data: { detail }` in development). Documentation updated: `docs/api/api-contract.md` §6.7 and §7 inventory rows, `docs/security/authorization.md`, `docs/business/business-rules.md` §5.7, `docs/requirements/requirement.md` FR-13, and `docs/security/security-requirements.md` §10.

### Recipe Management & Activation internal domain verification (historical milestone — 2026-12-22; superseded below)

Executed on `development` from `WebDev-L3-PizzaDelivery/` at the earlier internal-domain milestone before the external Recipe HTTP contract and transactional product bootstrap were approved and implemented. At that milestone, the external Recipe HTTP contract remained proposed and no Recipe routes were mounted. That milestone's full integration run used the real local MongoDB replica set `rs0`; Redis was used only by the infrastructure/lifecycle suites, and no service mocks were used for integration tests. Current HTTP/bootstrap verification is recorded in the following section.

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed (`eslint .`) with no errors or warnings |
| `npm test` | 0 | Passed: 29 test files, 145 tests (includes 3 new Recipe unit test files / 15 tests) |
| `npm run test:integration` | 0 | Passed: 11 test files, 118 tests against the real local MongoDB replica set `rs0`; includes 6 new Recipe integration tests; Redis used only by infrastructure/lifecycle suites |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |
| `npx vitest run --config vitest.integration.config.ts src/modules/recipe/recipe.integration.test.ts` (from `apps/server`) | 0 | Targeted run passed earlier: 1 file, 6 tests against real MongoDB; no Redis usage; included in the full integration run above |

Pre-existing Mongoose deprecation warnings for the `new` option still appear during integration runs and did not affect results. Documentation updated at that milestone: `docs/api/api-contract.md` §6.8, `docs/security/authorization.md`, `docs/business/business-rules.md` §5.8, `docs/requirements/requirement.md` FR-13/FR-14 references, and `docs/security/security-requirements.md`.

### Recipe Management & Activation HTTP and transactional Catalog bootstrap verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after implementing the four Recipe HTTP routes, dedicated `Recipe.Read`/`Recipe.Manage` permissions, transactional Catalog product bootstrap, tests, and documentation updates. The API integration suites used the real local MongoDB replica set `rs0`; Redis was used only by the infrastructure/lifecycle suites. No service mocks were used for integration tests.

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck:api` (from `apps/server`; targeted check on API) | 0 | Passed with `tsc --noEmit -p tsconfig.json` |
| `npx vitest run src/modules/catalog/services/catalog.service.test.ts src/modules/catalog/services/product-bootstrap.service.test.ts src/modules/catalog/validators/catalog.schemas.test.ts src/modules/recipe/services/recipe.service.test.ts src/modules/recipe/validators/recipe.schemas.test.ts` (from `apps/server`; targeted unit check) | 0 | Passed: 5 files, 34 tests |
| `npx vitest run --config vitest.integration.config.ts src/modules/catalog/catalog.integration.test.ts src/modules/catalog/product-bootstrap.integration.test.ts src/modules/recipe/recipe.integration.test.ts src/modules/recipe/recipe.http.integration.test.ts src/modules/inventory/inventory.integration.test.ts` (from `apps/server`; targeted integration check) | 0 | Passed: 5 files, 36 tests against real MongoDB; no Redis usage |
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed (`eslint .`) with no errors or warnings |
| `npm test` | 0 | Passed: 30 test files, 150 tests |
| `npm run test:integration` | 0 | Passed: 13 test files, 126 tests against the real local MongoDB replica set `rs0`; Redis used only by infrastructure/lifecycle suites |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |
| `git diff --check` | 0 | Passed: no whitespace errors |

Pre-existing Mongoose deprecation warnings for the `new` option in `findOneAndUpdate`/`findOneAndReplace` still appear during integration runs and did not affect results. The Recipe HTTP integration suite verifies anonymous `401` and customer `403` on all four routes, strict validation and mass-assignment rejection, ingredient reference/unit errors, version history/reactivation, public Catalog ingredient visibility, and concurrent activation. The product bootstrap integration suite verifies pre/post-commit public and admin visibility, ingredient-validation rollback, activation-failure rollback after pointer mutation, and concurrent same-slug no-orphan behavior. Documentation updated: `docs/api/api-contract.md` §6.6/§6.7/§6.8/§7, `docs/security/authorization.md`, `docs/business/business-rules.md` §5.6/§5.8, `docs/requirements/requirement.md` §6.3 and FR-12/FR-13/FR-14 references, `docs/architecture/system-architecture.txt` §7.3, `docs/security/security-requirements.md` §4.3/§15, and `docs/database/` bootstrap persistence notes.

### Order Management & Checkout domain corrections verification (2026-12-22)

Executed on `development` from `WebDev-L3-PizzaDelivery/` after correcting supervisor review items (fail-closed webhook/config verification, `providerOrderId` uniqueness/state-safe attachment, isolated expiry policy, authorized-payment order consistency, documentation conflict language, new real-MongoDB integration suites), against the real local MongoDB replica set `rs0` and Redis (Redis used only by infrastructure/lifecycle suites).

| Command | Exit code | Result |
|---|---|---|
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, and `@oibsip/api` |
| `npm run lint` | 0 | Passed (`eslint .`) with no errors or warnings (after removing unused test imports) |
| `npm test` | 0 | Passed: 32 test files, 157 tests |
| `npm run test:integration --workspace=@oibsip/api` | 0 | Passed: 18 test files, 159 tests against the real local MongoDB replica set `rs0` |
| `npm run build` | 0 | Passed: API `tsc` build plus Vite production builds for Admin and Customer |
| `git diff --check` | 0 | Passed: no whitespace errors |

Targeted run of the new/related integration suites (`payment`, `order`, `cart`, `inventory-reservation`, `checkout`) passed: 5 files, 33 tests. New suites use real repositories/models/services and a real MongoDB replica set; only the Razorpay HTTP provider client is stubbed at the network boundary (no persistence mocks). Follow-up LOW corrections: `attachProviderOrderId` maps duplicate `providerOrderId` keys to 409 `PAYMENT_PROVIDER_ORDER_CONFLICT` (integration assertion added); `expirePaymentReservation` no-op outcomes report persisted state (`captured`/`failed`/`cancelled`/`ignored`) instead of `expired`; concurrent `initiateProviderOrder` orphan-provider-order limitation documented; webhook-secret construction rationale documented; stale FR-14 headings and Cart test wording corrected. Full command set rerun after these corrections with the same counts above (32 unit files / 157 tests; 18 integration files / 159 tests). Pre-existing Mongoose `new`-option deprecation warnings still appear during integration runs and did not affect results. **This milestone is not marked PASS:** Cart/Orders/Payments/Checkout HTTP contracts, reservation expiry worker/late-capture policy, and cancellation/refund policy remain pending owner approval.

## 9. Known Limitations and Unresolved Issues

- The full integration run requires a local MongoDB replica set and Redis (Redis is used only by the infrastructure and lifecycle suites; identity integration suites require the MongoDB replica set only); it cannot be reported as passing when required services are unavailable.
- Socket.IO initialization is deferred until the real JWT authentication and socket authorization boundary exists; do not expose unauthenticated order events.
- Worker processors and retry/backoff/dead-letter policies are deferred until event contracts are finalized.
- Request correlation IDs are not yet implemented. Authentication rate limits and request-validation schemas exist for the implemented identity endpoints; other sensitive endpoints will add their own as introduced.
- `npm audit` reports 0 vulnerabilities as of the 2026-12-22 verification run.
- npm warns that install scripts for `esbuild` and `msgpackr-extract` are not covered by allowScripts; builds and tests succeeded regardless.
- No HTTP routes or frontend pages exist for Cart, Orders, Payments, Checkout, pizza builder, or dashboard. Cart/Orders/Payments/Outbox/Checkout and inventory reservation primitives are implemented at the service/persistence layer only (§8.8); their HTTP API contracts are pending owner approval. Low-stock notifications, ingredient reactivation, and frontend screens remain out of scope. Recipe HTTP routes are mounted under `docs/api/api-contract.md` §6.8, and transactional Catalog product bootstrap is implemented in §6.6/§8.7.
- **Groups 4–6 database schema approval (owner-confirmed):** `docs/database/database-validation.txt` §9 confirms Groups 4–6 are approved as the baseline and supersedes the historical final "not approved" statement; the `database-schema.md` conventions used by the §8.8 implementation are approved baseline, not provisional.
- Reservation expiry workers/BullMQ scheduling, late-captured-payment/refund reconciliation, cancellation/refund transitions, delivery fee/TTL env validation, non-owner 404-vs-403 policy, Socket.IO subscriptions, and outbox workers are not implemented pending owner decisions. Authorization policies for future modules exist centrally but their endpoints and ownership enforcement must be implemented and verified when each module is introduced; see `docs/security/authorization.md` §9 for pending owner decisions.
- Password recovery/reset (FR-02) is implemented under §8.4 and `docs/api/api-contract.md` §6.5. Profile editing, authenticated password change, email change, account deletion, and session-management endpoints are not implemented because no approved API contracts define them; see §8.3 for the required owner decisions (decision 7).
- Malformed/oversized JSON and unapproved-origin CORS requests currently use the generic `500` envelope pending approved status-code mappings; see §8.3 observations.

## 10. Next Implementation Sequence

1. Review and commit the validated foundation on `development`.
2. Implement Identity & Access models and services from the approved database contract (separate task; not started here).
3. Add JWT access-token verification and refresh-session rotation/reuse detection.
4. Initialize Socket.IO with authenticated connection middleware after the identity boundary exists.
5. Add feature-specific rate limits and centralized request schemas as endpoints are introduced.
6. Recipe Management & Activation HTTP and transactional Catalog product bootstrap are implemented; the Order Management & Checkout domain layer (cart/orders/payments/outbox/checkout/reservations) is implemented at the service/persistence layer (§8.8) without HTTP routes. Next: obtain owner decisions on the Cart/Orders/Payments/Checkout HTTP API contracts, reservation expiry worker/late-capture policy, and cancellation/refund policy before mounting routes or wiring workers.
