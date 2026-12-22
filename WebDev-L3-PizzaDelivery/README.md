# OIBSIP — Online Pizza Ordering System

A full-stack pizza ordering platform developed as part of the **Oasis Infobyte Web Development & Designing Internship (Level 3)**.

The platform is planned around a MERN stack with TypeScript across the frontend and backend. Customers can browse ready-made pizzas, build customized pizzas, manage persistent carts, place orders, pay online, and track order progress. Administrators manage the catalog, recipes, ingredient inventory, orders, and operational statistics.

## Core Capabilities

- Customer registration, email verification, authentication, session management, and password recovery/reset.
- Ready-made pizza catalog and custom pizza builder.
- Persistent authenticated-user shopping carts.
- Backend-authoritative pricing and checkout validation.
- Razorpay test-mode payment integration.
- Order history and real-time order tracking.
- Recipe-based ingredient inventory and stock reservations.
- Admin catalog, inventory, and order management.
- Arabic/English localization and RTL/LTR support.
- Light and dark themes.
- Security-focused implementation and testing.

## Technology Direction

- **Frontend:** React 19, React Compiler, TypeScript, Vite, React Router, Tailwind CSS.
- **Backend:** Node.js, Express.js, TypeScript.
- **Database:** MongoDB with Mongoose.
- **Real-time:** Socket.IO.
- **Background processing:** Redis and BullMQ.
- **Payments:** Razorpay (test mode).

## Local Development

Requirements: Node.js 22+ and npm 10+. Run all commands from this directory (`WebDev-L3-PizzaDelivery/`), which is the project root, and install workspace dependencies with `npm install`.

Infrastructure: the API requires a MongoDB replica set (single-node `rs0` is sufficient locally) and Redis. Local Windows MongoDB and Memurai/Redis services can be used, or the optional `compose.yaml` (official `mongo:8.0` replica set and `redis:8-alpine`, loopback ports, named volumes, health checks). Docker Compose is not mandatory. See [Infrastructure Readiness](docs/backend-fundations/infrastructure-readiness.md) for setup, elevated Windows service steps, and troubleshooting.

- `npm run dev:api` — start the Backend API on port 4000 (requires MongoDB replica set and Redis).
- `npm run dev:customer` — start the Customer application on http://localhost:5173.
- `npm run dev:admin` — start the Admin application on http://localhost:5174.
- `npm run lint` — lint all workspaces with ESLint.
- `npm run typecheck` — type-check all configured workspaces.
- `npm run build` — build all configured workspaces.
- `npm run test` — run the API unit/API tests (no database required).
- `npm run test:integration` — run MongoDB/Redis integration tests (requires local MongoDB replica set and Redis; uses isolated test data and cleans up).

Environment templates: `apps/server/.env.example`, `apps/client/customer/.env.example`, and `apps/client/admin/.env.example`. Copy each to `.env` beside it for local development; never commit secrets. The root `.env.example` only holds optional Compose port overrides. Both frontend applications use the React Compiler through their Vite configuration.

## Documentation

Project documentation is maintained under `Docs/`:

- [Project Requirements](Docs/requirements/requirement.md)
- [System Architecture](Docs/architecture/system-architecture.txt)
- [Database Design](Docs/database/database-design.md)
- [Database Schema Design](Docs/database/database-schema.md)
- [Database Validation](Docs/database/database-validation.txt)
- [Phase 3 — Backend Foundation](docs/backend-fundations/backend-foundation.md)
- [Phase 3.1 — Infrastructure Readiness](docs/backend-fundations/infrastructure-readiness.md)

**Database approval status:** All six database groups are approved for implementation.

## Development Workflow

- All active development must take place on the `development` branch.
- `main` is reserved for stable releases.
- Do not commit secrets, credentials, or environment files.
- Backend validation and authorization are authoritative; client-side checks are for user experience only.

## Project Status

Requirements, system architecture, and all six database groups are approved. Phase 3 — Backend Foundation & Project Setup is validated, and Phase 3.1 — Infrastructure Readiness is complete for local development infrastructure (MongoDB replica set + Redis, integration tests, lifecycle checks). IAM Steps 2–4 are implemented and verified on `development`: customer registration and email verification, authentication and refresh-session management, and centralized authorization (see `docs/backend-fundations/backend-foundation.md` §8–8.2). IAM Step 5 confirmed that account management is limited to the existing authenticated profile read (`/api/v1/auth/me`) and persisted preferences. FR-02 password recovery/reset is now implemented and verified on `development` under the project-owner-approved contract (`POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password`; see `docs/api/api-contract.md` §6.5 and `docs/backend-fundations/backend-foundation.md` §8.4). Remaining account-management contracts (profile/preferences update, authenticated password change, email change, account deletion, session management) are still pending owner approval. No business modules are implemented yet.
