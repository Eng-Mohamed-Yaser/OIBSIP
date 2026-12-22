# API Application

Express + TypeScript modular-monolith API. See `../../docs/backend-fundations/backend-foundation.md` for setup and current implementation scope, and `../../docs/backend-fundations/infrastructure-readiness.md` for MongoDB replica set and Redis setup.

## Endpoints

- `GET /api/v1/health/live` - process liveness; does not require external dependencies.
- `GET /api/v1/health/ready` - readiness based on MongoDB and Redis connectivity (HTTP 503 when either is unavailable).
- `GET /api/v1/health` - aggregate dependency health.

## Environment

Copy `.env.example` to `.env` and adjust local values. Never commit `.env` files or secrets.

Required services for full startup: MongoDB as a replica set (transactions require it; the API refuses standalone MongoDB) and Redis. Defaults connect to `mongodb://127.0.0.1:27017/oibsip_pizza?replicaSet=rs0` and `redis://127.0.0.1:6379`. Optional Docker Compose definitions live in the repository root `compose.yaml`.

## Local Commands

```bash
npm run dev:api
npm run start:api
npm run build:api
npm run typecheck:api
npm run test --workspace=@oibsip/api
npm run test:integration --workspace=@oibsip/api
```

From `apps/server/` directly, the workspace equivalents are `npm run dev`, `npm run build`, `npm run start`, `npm run typecheck`, `npm test`, and `npm run test:integration`.

Integration tests require a reachable replica-set MongoDB and Redis. They use an isolated, uniquely named test database and prefixed Redis test keys, and clean up afterwards. Optional overrides: `MONGODB_TEST_BASE_URI` and `REDIS_TEST_URL`.
