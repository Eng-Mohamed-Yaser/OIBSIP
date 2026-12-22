# Phase 3.1 - Infrastructure Readiness and Foundation Finalization

**Date:** 2026-12-22  
**Branch:** `development`  
**Status:** Development infrastructure verified against local MongoDB 8.3.4 replica set (`rs0`) and Redis-compatible Memurai 8.1.241; Docker Compose configuration validated statically only (Docker daemon unavailable); no business modules implemented. Phase 3.2 dependency remediation completed: all 9 audit findings resolved, `npm audit` reports 0 vulnerabilities (Section 9).

## 1. Architecture Reconciliation

### 1.1 Actual repository layout

```text
WebDev-L3-PizzaDelivery/
├── apps/
│   ├── client/
│   │   ├── admin/       # Client/Admin (logical name)
│   │   └── customer/    # Client/Customer (logical name)
│   └── server/          # Server (logical name)
├── packages/            # Packages (shared-types, api-contracts, shared-config)
├── docs/                # Documentation
├── compose.yaml
├── package.json
├── package-lock.json
└── tsconfig.base.json
```

### 1.2 Discrepancy

The Phase 3.1 brief refers to an approved structure of `Client/Admin`, `Client/Customer`, `Server`, `Packages`, `Docs` and notes that the previous validation report references an `apps/` structure.

Findings:

- The repository on disk, `AGENTS.md`, `docs/architecture/system-architecture.txt`, and `docs/backend-fundations/backend-foundation.md` all use the `apps/` layout (`apps/client/admin`, `apps/client/customer`, `apps/server`) and lowercase `packages/` and `docs/`.
- `AGENTS.md` maps the logical names `Client/Admin`, `Client/Customer`, and `Server` onto `apps/client/admin`, `apps/client/customer`, and `apps/server`.
- Therefore the actual repository matches the architecture documented in the repository (`apps/` layout). It does **not** match a literal top-level `Client/`, `Server/`, `Packages/`, `Docs/` layout, and the casing of `packages/` and `docs/` is lowercase.
- No restructuring was performed. A migration requires approval because it changes every workspace path and the lockfile.

### 1.3 Affected paths if migrated to literal top-level layout

| Area | Current | Affected references |
|---|---|---|
| Workspace roots | `apps/client/admin`, `apps/client/customer`, `apps/server`, `packages/*` | Root `package.json` `workspaces` array |
| TypeScript base path | `apps/server/tsconfig.json` extends `../../tsconfig.base.json`; both clients extend `../../../tsconfig.base.json` | Relative `extends` paths after moving one or two levels up |
| ESLint globs | `apps/server/**/*.ts`, `apps/client/*/vite.config.ts`, `apps/client/{customer,admin}/src/**/*.{ts,tsx}` | `eslint.config.mjs` |
| Lockfile | Workspace entries for `apps/server`, `apps/client/*`, `packages/*` | `package-lock.json` (must be regenerated with `npm install`) |
| Docs and README | `apps/server/README.md`, root `README.md`, `docs/**`, `AGENTS.md` | Path examples and links |
| Tooling commands | `npm run ... --workspace=@oibsip/api` etc. | Workspace names stay unchanged; no script edits required beyond workspace roots |
| Case-only renames | `packages` → `Packages`, `docs` → `Docs` | Needs a case-sensitive filesystem or two-step rename; verify on Linux CI |

### 1.4 Proposed safe migration plan (not executed)

1. Confirm the target naming with the project owner (logical names mapped to `apps/` vs. literal top-level `Client/Admin`, `Client/Customer`, `Server`, `Packages`, `Docs`).
2. Stop running dev processes. Create a dedicated branch from `development`.
3. Move directories with `git mv` in small steps so history follows: `apps/client/admin` → `Client/Admin`, `apps/client/customer` → `Client/Customer`, `apps/server` → `Server`, then case-only renames for `Packages` and `Docs` on Windows.
4. Update root `package.json` `workspaces`, relative `extends` paths in all three `tsconfig.json` files, and ESLint globs.
5. Regenerate `package-lock.json` with `npm install` (no dependency version changes) and inspect the diff for workspace link updates.
6. Update documentation and scripts that mention `apps/`.
7. Run `npm ls --workspaces --depth=0`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:integration`, and `npm run build`.
8. Verify on a case-sensitive environment before merging.

Until this is approved, continue using the existing `apps/` layout.

## 2. Local Infrastructure Architecture

```text
Host machine (development)
├── API process (Node.js, port 4000)
│   ├── MongoDB driver / Mongoose ──► mongodb://127.0.0.1:27017 (replica set rs0)
│   └── ioredis / BullMQ ───────────► redis://127.0.0.1:6379
├── MongoDB (installed 8.3.4; single-node replica set required)
└── Redis-compatible server (installed Memurai 8.1.241, Redis API 8.2.7)
```

- Docker Compose is **optional** and is not required when local MongoDB and Redis-compatible services are available.
- Both services bind to `127.0.0.1` only and use no credentials for local development. Never expose these ports publicly and do not reuse this configuration in production.
- The application refuses to start if MongoDB is not a replica set (`connectDatabase` checks `hello.setName`).

### 2.1 Verification environment constraint

On this machine the installed Windows services `MongoDB` and `Memurai` are `Manual` and were stopped, and the current user is not an administrator. Starting or reconfiguring them requires elevation (`Cannot open 'MongoDB' service` / `Cannot open 'Memurai' service`), and their installation/data directories are not writable by the current user.

To avoid touching existing data or configuration:

- The existing service configurations, logs, and data directories were left unchanged.
- Verification ran user-mode instances of the **same installed binaries** with separate writable data directories under the user temp folder:
  - `mongod.exe --replSet rs0 --bind_ip 127.0.0.1 --port 27017 --dbpath <writable-dir> --logpath <writable-log>`
  - `memurai.exe <copied-config-with-writable-dir-and-logfile>`
- The `rs0` replica set was initiated with member `127.0.0.1:27017` and verified as `PRIMARY`.

**Remaining action for the existing Windows services:** before relying on the installed Windows service for development, an administrator must enable replication on it using the commands in Section 4.1 (the existing data will be preserved) and start Memurai. Until then, either use the elevated setup or run the same binaries with user-writable data directories / use Docker Compose.

## 3. Docker Compose (Optional Team Environment)

`compose.yaml` at the project root defines:

| Service | Image | Port (host, loopback) | Persistence | Health check |
|---|---|---|---|---|
| `mongodb` | `mongo:8.0` (official) | `${MONGO_PORT:-27017}` → 27017 | named volumes `mongodb-data`, `mongodb-config` | `mongosh` `db.adminCommand('ping').ok` |
| `mongodb-init` | `mongo:8.0` | none | none (one-shot) | exits after `rs.initiate` (idempotent) |
| `redis` | `redis:8-alpine` (official) | `${REDIS_PORT:-6379}` → 6379 | named volume `redis-data` | `redis-cli ping` |

- Replica set member host is `127.0.0.1:27017`, matching host-side connections (`mongodb://127.0.0.1:27017/...?replicaSet=rs0`). This Compose file is intended for API/frontend processes running on the host, not inside the Compose network.
- MongoDB and Redis use `restart: unless-stopped`; `mongodb-init` uses `restart: "no"`.
- No credentials or production secrets are hardcoded. Optional port overrides are read from the root `.env` (template: `.env.example`).
- The Compose CLI is installed (`docker compose` v2.40.0) and `docker compose -f compose.yaml config -q` passed. The Docker daemon was **not running**, so containers could not be started or health-checked.

Commands (once Docker is available):

```bash
# Start everything (MongoDB replica set, init, Redis)
docker compose up -d

# Start/stop services independently
docker compose up -d mongodb mongodb-init
docker compose up -d redis
docker compose stop redis
docker compose stop mongodb mongodb-init

# Status and logs
docker compose ps
docker compose logs -f mongodb redis

# Stop and remove containers (named volumes are preserved)
docker compose down

# Explicit destructive reset only when you intend to delete local container data
# docker compose down -v
```

If port 27017 or 6379 is already used by the local Windows services, stop those services first or set `MONGO_PORT` / `REDIS_PORT` in the root `.env` and use the same port in `MONGODB_URI` / `REDIS_URL`.

## 4. MongoDB Replica Set Setup

### 4.1 Existing Windows service (requires Administrator)

Current configuration reviewed at `C:\Program Files\MongoDB\Server\8.3\bin\mongod.cfg`: standalone, `dbPath: C:\Program Files\MongoDB\Server\8.3\data`, port `27017`, `bindIp: 127.0.0.1`, no `replication` section. Existing data is in that `dbPath`; conversion preserves it.

```powershell
# Elevated PowerShell
Copy-Item 'C:\Program Files\MongoDB\Server\8.3\bin\mongod.cfg' 'C:\Program Files\MongoDB\Server\8.3\bin\mongod.cfg.bak'

# Add the following to mongod.cfg, then restart the service:
# replication:
#   replSetName: rs0

Start-Service MongoDB          # or: Restart-Service MongoDB if already running

# One-time replica set initiation (requires MongoDB Shell / mongosh):
mongosh "mongodb://127.0.0.1:27017/?directConnection=true" --eval "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27017' }] })"
```

Do not run `rs.initiate` again if the set is already initialized. If `mongosh` is not installed locally, the same `replSetInitiate` admin command can be sent with the MongoDB Node.js driver or from `docker compose exec mongodb mongosh`.

### 4.2 User-mode verification instance (what was executed)

Using the installed `mongod.exe` 8.3.4 and a separate writable `--dbpath`, with `--replSet rs0 --bind_ip 127.0.0.1 --port 27017`. The replica set was initiated with member `127.0.0.1:27017`.

Verified results:

- `replSetGetStatus`: one member `127.0.0.1:27017`, `PRIMARY`, `health: 1`.
- `hello`: `setName: rs0`, writable primary.
- `buildInfo.version`: `8.3.4`.
- Multi-document transaction commit and rollback verified through Mongoose sessions in the integration suite.

### 4.3 Connection string

```text
mongodb://127.0.0.1:27017/oibsip_pizza?replicaSet=rs0
```

The API default and `apps/server/.env.example` use this value. Transactions require the replica set; the API fails startup against a standalone server.

## 5. Redis Setup

### 5.1 Existing local installation

- Installed component: **Memurai 8.1.241** (Redis-compatible; server reports `redis_version: 8.2.7`, `memurai_version: 8.1.241`). No standalone `redis-server`/`redis-cli` binaries are installed on Windows.
- Service `Memurai` is `Manual` and was stopped. Config reviewed at `C:\Program Files\Memurai\memurai.conf`: `bind 127.0.0.1`, `protected-mode yes`, `port 6379`, RDB persistence (`dbfilename dump.rdb`, `dir ./`), append-only disabled. Existing `dump.rdb` in the installation directory was not modified.
- No configuration change was made to the installed service.

### 5.2 Verification performed

A user-mode Memurai instance was started with a copied configuration pointing `dir` and `logfile` at a writable temp directory on `127.0.0.1:6379`. Verified with `memurai-cli` and ioredis:

- `PING` → `PONG`
- `SET` with expiry, `GET`, `TTL`, `DEL`, `EXISTS` → expected values
- ioredis connectivity, ping, read/write/delete, and disconnect behavior verified via integration tests
- Reconnect/quit and failed-startup retry cancellation covered by tests

### 5.3 Connection string

```text
redis://127.0.0.1:6379
```

## 6. Environment Variables

### API (`apps/server/.env.example`)

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4000` | API port |
| `API_PREFIX` | `/api/v1` | Route prefix |
| `CLIENT_ORIGINS` | `http://localhost:5173,http://localhost:5174` | Comma-separated CORS allow-list |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/oibsip_pizza?replicaSet=rs0` | Must point to a replica set |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis connection URL |
| `LOG_LEVEL` | `debug` | Pino log level |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Rate-limit window (15 minutes) |
| `RATE_LIMIT_MAX` | `300` | Requests allowed per window per client |

Copy `apps/server/.env.example` to `apps/server/.env` for local development. Never commit `.env` files or secrets.

### Integration tests (optional overrides)

| Variable | Default | Notes |
|---|---|---|
| `MONGODB_TEST_BASE_URI` | `mongodb://127.0.0.1:27017` | Test creates a unique database `oibsip_pizza_it_<pid>_<timestamp>` with `?replicaSet=rs0` and drops it afterwards |
| `REDIS_TEST_URL` | `redis://127.0.0.1:6379/15` | Use a dedicated Redis database; tests only create/delete keys prefixed `oibsip:it:<run-id>:` |

### Docker Compose (root `.env`, optional)

| Variable | Default | Notes |
|---|---|---|
| `MONGO_PORT` | `27017` | Host port bound on `127.0.0.1` |
| `REDIS_PORT` | `6379` | Host port bound on `127.0.0.1` |

## 7. Development Commands

From `WebDev-L3-PizzaDelivery/`:

```bash
npm install
npm run dev:api
npm run dev:customer
npm run dev:admin

npm run lint
npm run typecheck
npm test                 # unit/API tests; no database required
npm run test:integration # requires replica-set MongoDB and Redis
npm run build
```

Start infrastructure first with Docker Compose (Section 3) or the local services (Sections 4 and 5).

## 8. Backend Lifecycle Behavior

- `connectDatabase()` connects with `serverSelectionTimeoutMS: 10000`, verifies `hello.setName`, and throws if MongoDB is standalone. Startup fails fast and exits with code 1.
- `connectRedis()` uses `lazyConnect` with `connectTimeout: 5000`, pings after connecting, and rejects startup if Redis is unreachable.
- Queue instances are created lazily (`getQueues()`) so importing infrastructure modules no longer opens Redis connections before startup.
- `startServer(port)` connects MongoDB then Redis, starts the HTTP server, and cleans up MongoDB, Redis, and queues if any startup step fails.
- `stopServer(server)` stops accepting connections, closes idle connections, waits for the HTTP server to close, closes BullMQ queues, then closes Redis and MongoDB. `server.ts` handles `SIGINT`/`SIGTERM` idempotently and exits 0 on clean shutdown or 1 on failure.
- `disconnectRedis()` waits for the connection's `end` event (with a 1s unref'd timeout) after `quit()`, so an immediate reconnect cannot race a closing socket (a race exposed by the BullMQ integration test during Phase 3.2).
- `/api/v1/health/live` does not touch dependencies. `/api/v1/health/ready` and `/api/v1/health` return HTTP 503 unless both MongoDB and Redis report connected.

## 9. Dependency Security Remediation (Phase 3.2)

### 9.1 Baseline findings

`npm audit` (2026-12-22, before remediation): **9 vulnerabilities — 4 moderate, 1 high, 4 critical**. No force flags, overrides, or forced downgrades were used.

| Package | Severity | Type | Installed before | Advisory | Fixed version |
|---|---|---|---|---|---|
| `@vitest/mocker` / `vitest` | moderate / critical | direct (dev) + transitive | 3.2.7 | GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8, GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr | Vitest 4.1.12 (with `@vitest/mocker` 4.1.12) |
| `tinypool` | critical | transitive (dev) | 1.1.1 | via vulnerable Vitest | removed by Vitest 4 (no longer a dependency) |
| `zod` | high (CVSS 7.5) | direct | 3.25.76 | GHSA-mrhx-c7xc-m3w5 | 4.6.7 |
| `mongoose` / `mongodb` | critical | direct + transitive | 8.24.15 / 6.20.0 | GHSA-qmhq-mh7j-xr7c, GHSA-77w5-j825-v4qm, GHSA-c5cf-gf4q-92vj | Mongoose 9.13.6 (driver `mongodb` 7.9.1) |
| `bullmq` / `cron-parser` / `semver` | moderate | direct + transitive | 5.81.6 / 4.9.0 / 7.8.5 | GHSA-r9w7-75q6-r884, GHSA-rfgr-cjwv-66j6 | BullMQ 6.9.0 (`cron-parser` 5.10.7, `semver` 7.8.6) |

### 9.2 Applied upgrades and migration notes

| Package | Final version | Reason selected | Code changes required | Breaking changes reviewed |
|---|---|---|---|---|
| `zod` | 4.6.7 | Only fixed line (v3 has no fixed release); smallest supported v4 release | `parsed.error.flatten()` → `z.flattenError(parsed.error)` in `apps/server/src/config/env.ts` | `.flatten()`/`.format()` deprecated; `z.coerce` and error customization changes. Existing schema (`z.enum`, `z.coerce.number().int().positive()`, `z.string().default()`) behaves as before; invalid-env smoke test still exits 1. |
| `mongoose` | 9.13.6 (`mongodb` 7.9.1) | Latest 8.x is affected; 9.13.6 fixes all driver advisories | None in `connect.ts` / tests | Mongoose 9 migration guide reviewed: pre-hooks no longer use `next()`, `background` index option removed, removed legacy query/callback APIs, Node `>=20.19.0`. No models or hooks exist yet; to be observed when Identity & Access models are added. |
| `bullmq` | 6.9.0 (`cron-parser` 5.10.7, `semver` 7.8.6) | Only fixed line; 5.x pins vulnerable parser/semver | None (`getQueues()`/`closeQueues()` remain compatible) | BullMQ 6 guide reviewed: repeatable jobs replaced by Job Schedulers, `Queue.resume()` async, flow job ids UUID. No jobs/schedulers/workers are implemented yet. |
| `vitest` | 4.1.12 (`@vitest/mocker` 4.1.12) | Fixed 4.x supports the project's `engines.node >=22.0.0`; Vitest 5.x requires Node `^22.12.0 || ^24 || >=26` | None in configs/tests | Vitest 4 guide reviewed: `workspace` → `projects`, `coverage.all` removed, mock construction changes (`vi.spyOn`/`vi.fn` with `new`). Project uses only `node` environment and simple `describe/it/expect/vi.fn`; all configs and tests pass unchanged. |

`package.json` (root) was not changed; only `apps/server/package.json` dependencies moved to the versions above and `package-lock.json` was regenerated by targeted `npm install --workspace=@oibsip/api` commands.

### 9.3 Final audit state

`npm audit` and `npm audit --json` (2026-12-22, after remediation): **0 vulnerabilities (0 info, 0 low, 0 moderate, 0 high, 0 critical)**.

Remaining dependency risks to keep in mind:

- `engines.node` remains `>=22.0.0`; Vitest is intentionally kept on 4.1.12 to preserve that declared baseline instead of taking Vitest 5.x (which requires Node 22.12+).
- Mongoose 9 and BullMQ 6 have behavioral breaking changes that do not affect current foundation code but must be honored when models, hooks, workers, or schedulers are implemented (see table above).
- `npm install` still prints `allow-scripts` warnings for `esbuild` and `msgpackr-extract`; those are install-script policy notices, not security vulnerabilities.

## 10. Integration Tests

Command: `npm run test:integration` (workspace `@oibsip/api`, `vitest.integration.config.ts`). These tests are excluded from `npm test`, which remains infrastructure-free.

Isolation and cleanup:

- Unique MongoDB database per run (`oibsip_pizza_it_<pid>_<timestamp>`), dropped in `afterAll`.
- Redis operations use keys prefixed `oibsip:it:<run-id>:` in database 15 and are removed by `SCAN`/`DEL` in `afterAll` (no `FLUSHDB`). Test cleanup also removes `bull:<queueName>:*` keys created for the configured queues.
- No production database or uncontrolled data is used; tests fail clearly if local services are unavailable.

Coverage (14 tests, all passed on 2026-12-22 against user-mode replica-set MongoDB 8.3.4 and Memurai 8.1.241):

- MongoDB connectivity, replica set identity (`rs0`, writable primary), transaction commit, and aborted-transaction rollback
- Redis connectivity, ping, set/get/TTL/delete
- BullMQ centralized queues connect through the shared Redis client (`getQueues()` identity, `getJobCounts`), `closeQueues()` closes them while Redis stays connected
- Readiness 200 with both dependencies; 503 when Redis is disconnected; 503 when MongoDB is disconnected
- Connection failure handling for unreachable MongoDB and Redis, including cancelling Redis retries after disconnect
- Server lifecycle: real start on an ephemeral port, ready 200, graceful stop, port closed, resources disconnected
- Startup failure: child process exits 1 when Redis is unavailable, and exits 1 when MongoDB is unavailable

## 11. Verification Summary

| Check | Result |
|---|---|
| `npm ls --workspaces --depth=0` | Passed (6 workspaces linked) |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed for all workspaces |
| `npm test` | Passed: 2 files, 4 tests |
| `npm run test:integration` | Passed: 2 files, 14 tests |
| `npm run build` | Passed (API `tsc` + Admin/Customer Vite builds) |
| `npm audit` / `npm audit --json` | Passed: 0 vulnerabilities (0/0/0/0/0) |
| Invalid environment fail-fast (`NODE_ENV=invalid`) | Passed: exits non-zero with Zod 4 error output |
| MongoDB 8.3.4 replica set `rs0` verified | Passed (single-node PRIMARY; transaction commit/rollback verified) |
| Redis-compatible Memurai 8.1.241 verified | Passed (PING, SET/GET/TTL/DEL, ioredis integration) |
| Backend startup failure / graceful shutdown | Passed (integration tests) |
| `docker compose -f compose.yaml config -q` | Passed (static validation) |
| `docker compose up` / container health checks | **Not executed** — Docker daemon not running |
| Elevated conversion of installed `MongoDB` Windows service to replica set | **Not executed** — current shell is not Administrator; existing config/data untouched |
| Elevated start of installed `Memurai` Windows service | **Not executed** — current shell is not Administrator; existing config/data untouched |

## 12. Known Limitations

- The installed Windows `MongoDB` service remains standalone/stopped until an administrator applies Section 4.1; the installed `Memurai` service remains stopped until started by an administrator. Local verification used user-mode instances of the same binaries with separate temp data and did not alter existing databases.
- Docker Compose startup, named-volume persistence, and container health checks could not be executed because the Docker daemon is unavailable; re-run `docker compose up -d`, `docker compose ps`, and `npm run test:integration` once Docker is running.
- `mongosh` is not installed in the existing MongoDB 8.3 installation; only database tools are present.
- Dependency audit is clean (0 vulnerabilities). Future model/queue work must follow the Mongoose 9 and BullMQ 6 migration notes in Section 9.2; no business modules or models exist yet, so those code paths are not exercised beyond connection/lifecycle tests.
- Local services have no authentication and are loopback-only for development; this is not a production configuration.
