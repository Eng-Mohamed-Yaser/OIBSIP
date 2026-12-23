# Authorization and Access Control Register — OIBSIB

**Status:** Implemented and verified for the currently implemented server surface (IAM Step 4, 2026-12-22; catalog Owner Approved and updated 2026-12-22; Recipe Management & Activation HTTP baseline Owner Approved and implemented 2026-12-22). Future modules are documented as policy boundaries, not as implemented controls.\
**Primary references:** `docs/requirements/requirement.md` §3 and §6, `docs/architecture/system-architecture.txt` §7 and §6.2, `docs/database/database-schema.md` `users` collection, `docs/database/database-validation.txt` §8, `docs/business/business-rules.md` BR-07/BR-08, `docs/security/security-requirements.md` §4 and §11.

This register complements the approved sources above. It does not redefine roles, permissions, ownership rules, endpoint contracts, or status codes. Where a decision is unresolved it is recorded in §9 rather than implemented.

## 1. Implementation location and responsibilities

| Concern | Location | Responsibility |
| --- | --- | --- |
| Central permission and policy definitions | `apps/server/src/shared/security/authorization.ts` | Approved permission identifiers, exact role-to-permission matrix, deny-by-default permission lookup, ownership identifier comparison. No Express dependency. |
| Authentication | `apps/server/src/middleware/authenticate.ts` | Verifies the access cookie, loads the persisted account and bound refresh session, rejects suspended/unverified accounts and consumed/revoked/expired/mismatched sessions, and exposes the trusted `AuthContext` (`userId`, `role`, `sessionId`, `familyId`). |
| Permission and role authorization | `apps/server/src/middleware/authorize.ts` | `authorize(permission)` and `authorizeRoles(...roles)` evaluate the trusted `AuthContext` role. Missing authentication returns `401 UNAUTHENTICATED`; insufficient role/permission returns `403 FORBIDDEN` with the standard envelope. |
| Identity module exports | `apps/server/src/modules/identity/index.ts` | Re-exports the middleware and centralized policy helpers for other modules. |

Design properties:

- Authentication and authorization are separate middleware. Authentication establishes identity; authorization evaluates permission.
- Role and permission decisions use `Account.Role` from the persisted user document resolved by `authenticate` on every request. Token role claims, request bodies, query parameters, headers, and client state are never trusted for authorization.
- Unknown roles, unknown permissions, and malformed values fail closed (`false` / `403`). A token carrying an unapproved role claim is already rejected during authentication (`401`).
- Roles are not hierarchical. The admin permissions are exactly those approved in the requirement matrix; admin does not inherit customer-only permissions such as `Orders.Create` or `Orders.ReadOwn`.
- Ownership checks compare the trusted authenticated account id with the persisted owner id. Client-supplied user/owner identifiers are never accepted as proof of ownership.

## 2. Approved roles and permission definitions

Approved roles: `customer`, `admin` (`docs/requirements/requirement.md` §3, `docs/database/database-schema.md` `UserRole`). Public registration always creates a verified-only-later `customer`; there is no public path to `admin`.

The following matrix is transcribed from `docs/requirements/requirement.md` §6.3 and matches `docs/architecture/system-architecture.txt` §7.3. It is implemented in `ROLE_PERMISSIONS`. The Recipe HTTP baseline (Owner Approved 2026-12-22, `docs/api/api-contract.md` §6.8) introduced the dedicated `Recipe.Read` and `Recipe.Manage` admin permissions; they are not shared with Inventory.

| Permission | Customer | Admin | Implementation status |
| --- | ---: | ---: | --- |
| `Products.Read` | Yes | Yes | Enforced on public catalog read routes (no auth required publicly); admin catalog GET listings are restricted to `admin` via `authorizeRoles('admin')` per owner approval |
| `Products.Create` | No | Yes | Enforced on admin category create and product create routes; product create also requires `Recipe.Manage` for transactional bootstrap; integration-tested |
| `Products.Update` | No | Yes | Enforced on admin category/product update routes; integration-tested |
| `Products.Delete` | No | Yes | Enforced on admin category/product deactivate routes; integration-tested |
| `Orders.Create` | Yes | No | Policy implemented and unit-tested; no order endpoints exist yet |
| `Orders.ReadOwn` | Yes | No | Policy implemented and unit-tested; no order endpoints exist yet |
| `Orders.ReadAll` | No | Yes | Policy implemented and unit-tested; no order endpoints exist yet |
| `Orders.Manage` | No | Yes | Policy implemented and unit-tested; no order endpoints exist yet |
| `Inventory.Read` | No | Yes | Enforced on admin ingredient list/detail and transaction history routes via `authorize('Inventory.Read')`; integration-tested (`401`/`403`/`200`) |
| `Inventory.Manage` | No | Yes | Enforced on admin ingredient create/update/deactivate and stock-adjustment routes via `authorize('Inventory.Manage')`; integration-tested (`401`/`403`/success) |
| `Recipe.Read` | No | Yes | Enforced on the product recipe list and recipe detail routes via `authorize('Recipe.Read')`; integration-tested (`401`/`403`/`200`) |
| `Recipe.Manage` | No | Yes | Enforced on recipe version create/activation routes and on catalog product creation (transactional bootstrap) via `authorize('Recipe.Manage')`; integration-tested (`401`/`403`/success) |
| `Dashboard.Access` | No | Yes | Policy implemented and unit-tested; no dashboard endpoints exist yet |

Documentation observation: the illustrative example in `docs/requirements/requirement.md` §6.4 mentions `authorize("Orders.Read")` and `authorizeResource("Order.OwnerOrAdmin")`. `Orders.Read` is not in the approved permission lists in §6.3 or architecture §7.3, so it was not introduced. The approved §6.3/§7.3 lists are the implemented definitions. If `Orders.Read` or `Order.OwnerOrAdmin` is intended as an additional approved permission or policy name, that requires explicit owner approval and a documentation update (see §9).

## 3. Endpoint authorization matrix

This matrix covers every route currently registered by the API (`apps/server/src/app.ts`, `auth.routes.ts`, `health.routes.ts`, `catalog.routes.ts`, `recipe.routes.ts`, `inventory.routes.ts`). The Ingredients & Inventory admin routes are registered under `/api/v1/admin/ingredients` under the owner-approved contract in `docs/api/api-contract.md` §6.7. The Recipe routes are registered under `/api/v1/admin/catalog/products/:productId/recipes` (mounted before the admin Catalog router at the shared prefix) and `/api/v1/admin/recipes` under the owner-approved contract in `docs/api/api-contract.md` §6.8. Endpoints for cart, orders, payments, dashboard, and other administration areas do not exist in the implementation and are not invented here.

| HTTP | Endpoint | Resource | Authentication | Required role / permission | Ownership | Authorization rule | Source | Test coverage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/` | Service information | Public | None | None | Intentionally public; returns only API name and version | `app.ts`; `backend-foundation.md` §3.4 | Public route inspection; no authorization logic |
| `GET` | `/api/v1/health/live` | Process liveness | Public | None | None | Intentionally public; no external dependencies | `health.routes.ts`; `backend-foundation.md` §7 | `health.routes.test.ts` |
| `GET` | `/api/v1/health/ready` | Dependency readiness | Public | None | None | Intentionally public; reports only MongoDB/Redis connectivity | `health.routes.ts`; `backend-foundation.md` §7 | `health.routes.test.ts` |
| `GET` | `/api/v1/health` | Aggregate health | Public | None | None | Intentionally public; readiness aggregate | `health.routes.ts`; `backend-foundation.md` §7 | Health route behavior; public classification |
| `POST` | `/api/v1/auth/register` | User account creation | Public | None (role fixed to `customer` internally) | Not applicable | Strict schema rejects `role`, `status`, `emailVerified`, and unknown fields; repository only supports customer creation | `requirement.md` §3.2, §6.3; `api-contract.md` §6.1; `database-schema.md` | `auth.routes.integration.test.ts` (caller-supplied role/state rejected; stored role `customer`) |
| `POST` | `/api/v1/auth/verify-email` | Verification token | Public token flow | None | Token bound to the target account by stored hash | Single-use token hash; only pending unverified accounts activate | `api-contract.md` §6.2; `backend-foundation.md` §8 | `auth.routes.integration.test.ts` |
| `POST` | `/api/v1/auth/login` | Session creation | Public (rate-limited) | None | Not applicable | Only `active` + `emailVerified` accounts obtain sessions; generic `401 INVALID_CREDENTIALS` | `api-contract.md` §6.3 | `auth.session.integration.test.ts` |
| `POST` | `/api/v1/auth/refresh` | Refresh session rotation | Refresh cookie | None | Session matched by token hash; family/account checks | Rotation in transaction; replay revokes family; only active verified accounts | `api-contract.md` §6.3 | `auth.session.integration.test.ts` |
| `POST` | `/api/v1/auth/logout` | Bound session revocation | Public, optional refresh cookie; valid access cookie fallback | None | Revokes only the session matching the presented cookie/token | Idempotent; clears auth cookies | `api-contract.md` §6.3 | `auth.session.integration.test.ts`; `auth.authorization.integration.test.ts` |
| `GET` | `/api/v1/auth/me` | Authenticated user's profile | Access cookie (`authenticate`) | Any active authenticated account; no specific permission | Self only | Uses `auth.userId` from the verified session; no identifier parameter; ignores client-supplied identifiers and role hints | `requirement.md` §6.5; `api-contract.md` §6.3 | `authenticate.test.ts`; `auth.session.integration.test.ts`; `auth.authorization.integration.test.ts` |
| `GET` | `/api/v1/catalog/categories` | Active categories | Public | None | None | Intentionally public; excludes inactive categories | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `GET` | `/api/v1/catalog/products` | Active-category products | Public | None | None | Intentionally public; excludes products in inactive categories; includes `isAvailable: false` products | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `GET` | `/api/v1/catalog/products/:productId` | Product detail | Public | None | None | Public DTO only; missing or inactive-category product returns `404 PRODUCT_NOT_FOUND`; ingredients are read-only | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `GET` | `/api/v1/admin/catalog/categories` | All categories | Access cookie (`authenticate` + authenticated limiter) | `admin` role only | None | Central `authorizeRoles('admin')`; all categories including inactive; owner-approved admin-only listing | `api-contract.md` §6.6 | `catalog.integration.test.ts` (anonymous `401`, customer `403`, admin `200`) |
| `POST` | `/api/v1/admin/catalog/categories` | Category creation | Access cookie | `Products.Create` (admin) | None | Central `authorize('Products.Create')`; strict body validation | `api-contract.md` §6.6 | `catalog.integration.test.ts` (anonymous `401`, customer `403`, admin `201`) |
| `PATCH` | `/api/v1/admin/catalog/categories/:categoryId` | Category update | Access cookie | `Products.Update` (admin) | None | Central `authorize('Products.Update')`; `404 CATEGORY_NOT_FOUND` for unknown id; duplicate slug `409` | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `DELETE` | `/api/v1/admin/catalog/categories/:categoryId` | Category deactivation | Access cookie | `Products.Delete` (admin) | None | Central `authorize('Products.Delete')`; soft-deactivates (`isActive: false`), never deletes | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `GET` | `/api/v1/admin/catalog/products` | All products | Access cookie | `admin` role only | None | Central `authorizeRoles('admin')`; includes unavailable and inactive-category products; optional `isAvailable` filter; owner-approved admin-only listing | `api-contract.md` §6.6 | `catalog.integration.test.ts` (anonymous `401`, customer `403`, admin `200`) |
| `POST` | `/api/v1/admin/catalog/products` | Product creation | Access cookie | `Products.Create` + `Recipe.Manage` (admin) | None | Central `authorize` requires both permissions; strict body with required nested `recipe`; transactionally creates product, initial Recipe v1, and activation; server-generated `product._id` | `api-contract.md` §6.6 | `catalog.integration.test.ts`; `product-bootstrap.integration.test.ts` |
| `PATCH` | `/api/v1/admin/catalog/products/:productId` | Product update | Access cookie | `Products.Update` (admin) | None | Central `authorize('Products.Update')`; validates category, flags merge, discount/basePrice; rejects direct `activeRecipeId` updates (activation uses Recipe route) | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `DELETE` | `/api/v1/admin/catalog/products/:productId` | Product deactivation | Access cookie | `Products.Delete` (admin) | None | Central `authorize('Products.Delete')`; soft-deactivates (`isAvailable: false`), never deletes | `api-contract.md` §6.6 | `catalog.integration.test.ts` |
| `POST` | `/api/v1/admin/catalog/products/:productId/recipes` | Recipe version creation | Access cookie (`authenticate` + authenticated limiter) | `Recipe.Manage` (admin) | None | Route-level central `authorize('Recipe.Manage')` mounted before admin Catalog router; strict body; inactive next version; persisted active verified admin actor check maps to `403 FORBIDDEN` | `api-contract.md` §6.8 | `recipe.http.integration.test.ts` (anonymous `401`, customer `403`, admin `201`) |
| `GET` | `/api/v1/admin/catalog/products/:productId/recipes` | Recipe version list | Access cookie (`authenticate` + authenticated limiter) | `Recipe.Read` (admin) | None | Route-level central `authorize('Recipe.Read')`; strict query/params; paginated version-descending list | `api-contract.md` §6.8 | `recipe.http.integration.test.ts` (anonymous `401`, customer `403`, admin `200`) |
| `GET` | `/api/v1/admin/recipes/:recipeId` | Recipe detail (active or historical) | Access cookie (`authenticate` + authenticated limiter) | `Recipe.Read` (admin) | None | Central `authorize('Recipe.Read')`; strict ObjectId params; `404 RECIPE_NOT_FOUND` | `api-contract.md` §6.8 | `recipe.http.integration.test.ts` (anonymous `401`, customer `403`, admin `200`) |
| `POST` | `/api/v1/admin/recipes/:recipeId/activate` | Recipe activation | Access cookie (`authenticate` + authenticated limiter) | `Recipe.Manage` (admin) | None | Central `authorize('Recipe.Manage')`; strict ObjectId params; transactionally activates recipe and updates `products.activeRecipeId`; conflicts `409 RECIPE_ACTIVATION_CONFLICT` | `api-contract.md` §6.8 | `recipe.http.integration.test.ts` (anonymous `401`, customer `403`, admin `200`, concurrent activation) |
| `GET` | `/api/v1/admin/ingredients` | Ingredient list | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Read` (admin) | None | Central `authorize('Inventory.Read')`; strict query validation; fixed sort and pagination | `api-contract.md` §6.7 | `inventory.integration.test.ts` (anonymous `401`, customer `403`, admin `200`) |
| `POST` | `/api/v1/admin/ingredients` | Ingredient creation | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Manage` (admin) | None | Central `authorize('Inventory.Manage')`; strict body rejects stock/reserved/availability and unknown fields | `api-contract.md` §6.7 | `inventory.integration.test.ts` |
| `GET` | `/api/v1/admin/ingredients/:ingredientId` | Ingredient detail | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Read` (admin) | None | Central `authorize('Inventory.Read')`; ObjectId params validation; `404 INGREDIENT_NOT_FOUND` | `api-contract.md` §6.7 | `inventory.integration.test.ts` |
| `PATCH` | `/api/v1/admin/ingredients/:ingredientId` | Ingredient metadata update | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Manage` (admin) | None | Central `authorize('Inventory.Manage')`; strict metadata body; unit-in-use `409 INGREDIENT_UNIT_IN_USE` | `api-contract.md` §6.7 | `inventory.integration.test.ts` |
| `DELETE` | `/api/v1/admin/ingredients/:ingredientId` | Ingredient deactivation | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Manage` (admin) | None | Central `authorize('Inventory.Manage')`; soft-deactivates only, repeated calls return `200` | `api-contract.md` §6.7 | `inventory.integration.test.ts` |
| `POST` | `/api/v1/admin/ingredients/:ingredientId/stock-adjustments` | Stock adjustment | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Manage` (admin) | None | Central `authorize('Inventory.Manage')`; strict body; `performedBy` derived from `auth.userId`; global idempotency key; transactional stock/ledger updates | `api-contract.md` §6.7 | `inventory.integration.test.ts` |
| `GET` | `/api/v1/admin/ingredients/:ingredientId/transactions` | Inventory transaction history | Access cookie (`authenticate` + authenticated limiter) | `Inventory.Read` (admin) | None | Central `authorize('Inventory.Read')`; strict pagination query; history fields include mandatory `performedBy` | `api-contract.md` §6.7 | `inventory.integration.test.ts` |

Authorization middleware behavior verified by `apps/server/src/middleware/authorize.test.ts` (representative permission-protected routes) and `auth.authorization.integration.test.ts` (real sessions and database): anonymous → `401 UNAUTHENTICATED`; authenticated without required permission → `403 FORBIDDEN`; approved permission → allowed; persisted role drives the decision; client role hints in query/header/body are ignored; unknown role/permission denied.

No protected endpoint exists without an explicit classification above. Every route intentionally public is identified; every future protected route must declare its permission (or explicitly use an approved role gate) and ownership rule before implementation.

## 4. Resource ownership matrix

| Resource | Owner | Permitted operations | Administrative exception | Enforcement mechanism | Business-rule source | Status |
| --- | --- | --- | --- | --- | --- | --- |
| User profile exposed through `/api/v1/auth/me` | The authenticated account | Read own profile only | None (no admin profile-viewing endpoint exists) | `authenticate` resolves `auth.userId` from the database-backed session; handler calls `authService.getCurrentUser(auth.userId)`. No ID parameter exists, so the identifier cannot be swapped. | `requirement.md` §6.2, §6.5; `api-contract.md` §6.3 | Implemented, integration-tested with two customers |
| Refresh session | The account bound to the session | Rotation, logout of the bound session | None exposed | Refresh token hash lookup; access tokens validated against `sub`/`sid`/`fam` and persisted account/session state on every request | `requirement.md` §6.1; `api-contract.md` §6.3 | Implemented, session integration-tested |
| Orders (no HTTP endpoint; service/persistence implemented) | Customer who placed the order | Read own orders (`Orders.ReadOwn`); create (`Orders.Create`) | Admin access only with explicit `Orders.ReadAll` / `Orders.Manage` permission | Required on implementation: repository queries scoped by the trusted authenticated owner id or resource-id lookup followed by server-side `isResourceOwner` check; never accept client `userId`/owner fields | BR-07 in `requirement.md` §10; `requirement.md` §6.5; `database-schema.md` | No HTTP endpoint mounted; ownership-scoped reads/history and persisted-admin authorization implemented at the service/persistence layer (`order.integration.test.ts`). HTTP contract pending owner approval |
| Cart (no HTTP endpoint; service/persistence implemented) | Authenticated user (one cart per user) | Read/modify own cart | No approved admin cart access documented | Required on implementation: derive cart owner from `auth.userId`; unauthenticated cart access rejected | `database-validation.txt` §7; `requirement.md` §6.5 | No HTTP endpoint mounted; user-scoped cart service/persistence implemented (`cart.integration.test.ts`). HTTP contract pending owner approval |

Ownership primitive: `isResourceOwner(authenticatedUserId, resourceOwnerId)` in `shared/security/authorization.ts` rejects empty, missing, or mismatched identifiers and is unit-tested. It is not a substitute for repository-level scoping; future resource repositories must still constrain persistence queries to the trusted owner (or authorized admin filter) rather than fetch-then-check only.

## 5. Administrative capability matrix

Approved administrative capabilities from `requirement.md` §3.2 and FR-11–FR-15, mapped to the approved permission list. Catalog endpoints are implemented under `api-contract.md` §6.6; other administrative modules remain unimplemented boundaries.

| Capability | Approved permission | Required role | Implementation status |
| --- | --- | --- | --- |
| View products (catalog read) | `Products.Read` | Customer/Admin (public routes unauthenticated; administrative listings admin only) | Public catalog reads implemented; admin catalog GET listings use `authorizeRoles('admin')` per owner approval |
| Create / update / delete products (FR-12) | `Products.Create`, `Products.Update`, `Products.Delete` | Admin | Implemented for catalog category/product endpoints; mutations are admin-only and integration-tested |
| View all orders and order details (FR-15) | `Orders.ReadAll` | Admin | No endpoint implemented |
| Update/manage orders (FR-15, BR-10) | `Orders.Manage` | Admin | No endpoint implemented |
| View inventory (FR-13) | `Inventory.Read` | Admin | Implemented for ingredient list/detail and transaction history under `api-contract.md` §6.7; admin-only and integration-tested |
| Manage inventory, stock thresholds, recipes (FR-13, FR-14) | `Inventory.Manage` | Admin | Ingredient create/update/deactivation and transactional stock adjustments implemented under `api-contract.md` §6.7; admin-only and integration-tested |
| View recipes (FR-14 recipe management) | `Recipe.Read` | Admin | Implemented for product recipe list and recipe detail under `api-contract.md` §6.8; admin-only and integration-tested |
| Manage/activate recipes (FR-14 recipe management) | `Recipe.Manage` | Admin | Implemented for recipe version creation/activation and transactional catalog product bootstrap under `api-contract.md` §6.6 and §6.8; admin-only and integration-tested. FR-14 deduction/reservation/order-payment workflows are implemented at the service/persistence layer without HTTP routes (no route permission wiring yet; HTTP contracts and owner decisions pending) |
| Access administration dashboard statistics (FR-11) | `Dashboard.Access` | Admin | No endpoint implemented |
| Access administrative audit records (§3.2) | No permission approved yet | Admin only | Not implemented; permission mapping pending approval if/when audit endpoints are introduced |

Additional verified controls for the current surface:

- Public registration cannot create an administrative account: strict schema rejection and fixed `role: 'customer'` in `userRepository.createCustomer`; integration-tested in `auth.routes.integration.test.ts`.
- Administrative provisioning is not implemented; it requires a separately approved protected process (`database-schema.md`: admin accounts must be provisioned through a protected process).
- Suspended/unverified accounts are rejected at authentication before any authorization decision.

## 6. Real-time authorization assessment

Socket.IO is a declared dependency but is **not initialized** and no socket event handlers, rooms, or connection middleware exist in the implementation. No real-time tests were fabricated.

Boundary requirements for the real-time implementation phase (from `requirement.md` FR-09 and §6.5, `security-requirements.md` §11, `architecture` §7.5):

- Authenticate every connection using the same approved session validation as HTTP (`authenticate`-equivalent checks of account status, bound session, and revocation).
- Bind identity and role server-side to the socket; never trust client-supplied user id, order id, role, or room name.
- Authorize room subscriptions after database lookup: a customer may subscribe only to their own order (`Orders.ReadOwn` / ownership); administrators only with their approved permission.
- Authorize every sensitive client-triggered event and every administrative event server-side.
- Revalidate or terminate access after logout, session revocation, or account suspension.
- Do not expose unauthenticated order data (`backend-foundation.md` §9).

## 7. Security threat assessment (current implemented surface)

| Threat | Assessment | Evidence / boundary |
| --- | --- | --- |
| Missing authorization / deny by default | Mitigated for implemented routes | All non-public routes use `authenticate`; permission helper denies unknown roles/permissions; `/auth/me` protected |
| Client-controlled role escalation | Mitigated | Registration strict schema rejects role/status/emailVerified; authorization uses persisted `Account.Role`; query/header/body role hints ignored (unit + integration tests) |
| Vertical privilege escalation | Mitigated for implemented routes | Admin catalog listings and mutations are admin-only and return `403` for customers (listings via `authorizeRoles('admin')`; mutations via `Products.Create/Update/Delete`, with product creation also requiring `Recipe.Manage`); public catalog reads expose active-category data only; all seven admin inventory routes are admin-only via `Inventory.Read`/`Inventory.Manage`; all four Recipe routes are admin-only via `Recipe.Read`/`Recipe.Manage`; anonymous `401` and customer `403` are integration-tested for inventory and Recipe routes; permission/role middleware tested against exact matrix; unknown role tokens rejected; registration cannot create admin |
| Horizontal privilege escalation / IDOR | Not applicable to user-owned resources yet | Catalog routes accept `productId`/`categoryId` identifiers: the public detail read (`GET /api/v1/catalog/products/:productId`) exposes public data only, and admin routes accepting identifiers are admin-gated via `authorizeRoles('admin')` or `authorize(permission)`. IDOR remains not applicable because no user-owned resources are keyed by identifier yet; profile read is bound to session identity | `/auth/me` returns only the session account; tested with two customers and manipulated query/header identifiers |
| Mass assignment | Mitigated for implemented routes | Strict schemas on registration/auth, catalog, inventory, and recipe bodies reject unknown fields including `currency`, `isCustomizable`, role, ownership, `stockQuantity`, `reservedQuantity`, `isAvailable`, `performedBy`, `ingredientId`, `orderId`, `reservationId`, `isActive`, `version`, `createdBy`, `productId`, and `activeRecipeId`; stock adjustment actor is derived solely from `auth.userId`; client prices are not accepted as authoritative (pricing is computed backend-side); no profile/cart/order update endpoints exist yet |
| Alternate-route / method bypass | Mitigated for implemented routes | Only registered routes exist; unregistered admin paths and alternate `/auth/me` methods return standard `404`; integration-tested |
| Authorization after revocation/suspension | Mitigated | `authenticate` re-checks persisted account and session every request; logout and suspension tests cover permission-protected routes |
| Nested-resource / bulk / list-filter bypass | Mitigated for catalog lists | Catalog list filters are validated against an allow-list; public lists exclude inactive categories; admin `isAvailable` filter is admin-role-gated |
| Sensitive data leakage in unauthorized responses/logs | Mitigated | Standard error envelope returns only `code`; no resource data in `401`/`403`; logger redaction preserved from Step 3 |
| Socket.IO bypass | Not applicable yet | Socket.IO not initialized; requirements recorded in §6 |

## 8. Test evidence (2026-12-22)

| Suite / file | Focus |
| --- | --- |
| `src/shared/security/authorization.test.ts` | Exact approved permission list and role matrix (including `Recipe.Read`/`Recipe.Manage` admin-only); deny-by-default for unknown roles/permissions; ownership comparison |
| `src/middleware/authorize.test.ts` | All 13 permissions against customer and admin; anonymous `401`; `403 FORBIDDEN` envelope; persisted-role enforcement; query/header/body role hints ignored; unknown role/permission denied; suspended/unverified/revoked sessions rejected |
| `src/middleware/authenticate.test.ts` | Preserved authentication-to-authorization handoff and existing role gate behavior (import path updated only) |
| `src/modules/identity/auth.authorization.integration.test.ts` | Real MongoDB replica set only (no Redis usage): two-customer `/auth/me` isolation with manipulated identifiers/role hints; real login sessions for customer vs admin permission matrix; unapproved persisted role; logout/suspension revocation on protected routes; alternate methods and unregistered admin paths `404` |
| `src/modules/catalog/catalog.integration.test.ts`, `src/modules/catalog/product-bootstrap.integration.test.ts` | Real MongoDB replica set only (no Redis usage): public catalog reads without auth; anonymous `401` and customer `403` on all admin catalog reads and mutations; admin listings `200`; `404`/`409`/`400` error envelopes; transactional creation of product + initial Recipe v1 + activation, pre/post-commit visibility, rollback and concurrent same-slug no-orphan behavior, rejection of direct `activeRecipeId` updates, soft deactivation, and read-only recipe/ingredient boundary |
| `src/modules/inventory/services/inventory.service.test.ts`, `validators/inventory.schemas.test.ts`, `services/stock-rules.test.ts` | Unit tests for ingredient validation/defaults, available-quantity/bounds rules, service authorization-independent domain behavior (not-found, unit-change guard, stock adjustment outcome mapping) using mocked repositories for unit isolation |
| `src/modules/inventory/inventory.integration.test.ts` | Real MongoDB replica set only (no Redis usage): anonymous `401` and customer `403` on all seven admin inventory routes; admin CRUD/defaults/strict validation/forbidden fields/filters/pagination/sorting; recipe unit guard for active and inactive recipes; metadata updates after deactivation; repeated `DELETE`; adjustment rules, actor-derived `performedBy`, rollback, reserved floor, history future-only types, append-only ledger; idempotent replay/conflict/concurrency and replay after deactivation; model/index checks; catalog read of inventory-created ingredient |
| `src/modules/recipe/recipe.http.integration.test.ts` | Real MongoDB replica set only (no Redis usage): anonymous `401` and customer `403` on all four Recipe HTTP routes; admin list/detail/create/activation success envelopes; strict validation/mass-assignment rejection; ingredient reference/unit errors; versioning/history/reactivation; public Catalog ingredient visibility after activation; concurrent activation consistency |
| `src/modules/recipe/recipe.integration.test.ts`, `services/recipe.service.test.ts`, `services/recipe-validation.test.ts`, `validators/recipe.schemas.test.ts` | Real MongoDB replica set only (no Redis usage) for integration; unit tests with mocked repositories for isolation. Service-level Recipe domain: persisted active verified admin actor check rejects customers, unverified admins, and suspended admins with `403 RECIPE_ACTOR_NOT_AUTHORIZED`; invalid references/inputs rejected without writes; approved schema indexes, immutability/delete/bulkWrite rejection, version consolidation, activation transaction rollback, concurrent activation consistency, historical resolution, session propagation, and Catalog/Inventory compatibility |

Verification commands and results are recorded in §9 of `docs/backend-fundations/backend-foundation.md` and in the IAM Step 4 handoff report. This authorization integration suite ran against the real local MongoDB replica set (`rs0`) only, with no Redis usage and no service mocks. Redis is exercised only by the infrastructure and lifecycle integration suites (`src/infrastructure/infrastructure.integration.test.ts` and `src/lifecycle.integration.test.ts`).

## 9. Unresolved decisions and owner actions

1. **Not-found vs forbidden for non-owner resource access by identifier.** No implemented endpoint currently accepts a user-owned resource identifier. Before orders/cart/profile-by-id endpoints are implemented, the project owner must approve the response mapping (recommendation: `404` for resources the requester is not allowed to know exist, `403` where existence is already disclosed, recorded per endpoint in `api-contract.md`).
2. **Administrative provisioning workflow.** The database contract requires admin accounts to be created through a protected process, but no such process/endpoint is approved. Not implemented in Step 4.
3. **Real-time authorization contract.** Socket.IO is deferred; handshake credential transport, room naming, subscription acknowledgement, and live revocation behavior require approval when FR-09 is implemented.
4. **Permission naming consistency in the requirement example.** `requirement.md` §6.4 illustrates `Orders.Read`, which is not part of the approved permission lists in §6.3/architecture §7.3. The approved lists were implemented unchanged. If an additional permission or `authorizeResource` policy name is intended, the owner must approve the updated permission definition first.
5. **Audit-record access permission.** Requirements mention administrative audit record access, but no permission identifier is approved for it. Deferred until the audit feature is scoped.
6. **Ingredients & Inventory API contract and authorization wiring - resolved (2026-12-22).** The owner-approved contract in `docs/api/api-contract.md` §6.7 is implemented for all seven admin routes, with `authenticate`, `authenticatedRateLimiter`, `authorize('Inventory.Read')` or `authorize('Inventory.Manage')`, strict validation, and integration-tested `401`/`403` behavior (see `docs/backend-fundations/backend-foundation.md` §8.6). FR-14 recipe-based deduction/reservations are implemented at the service/persistence layer without HTTP routes under §8.8; route-level authorization and HTTP contracts remain pending owner approval.
7. **Recipe Management & Activation external contract and authorization - resolved (2026-12-22).** The owner-approved contract in `docs/api/api-contract.md` §6.8 is implemented with four mounted routes using the dedicated `Recipe.Read`/`Recipe.Manage` permissions (not Inventory permissions), centralized authorization, strict validation, and integration-tested `401`/`403` behavior. Transactional Catalog product bootstrap resolves the Catalog/Recipe cycle under §6.6 and requires both `Products.Create` and `Recipe.Manage`. FR-14 deduction/reservations/order-payment workflows are implemented at the service/persistence layer without HTTP routes under §8.8; route-level authorization and HTTP contracts remain pending owner approval (see `docs/implementation/order-checkout-decision-register.md`).

None of these decisions blocks the currently implemented authorization surface; each blocks its respective future module.
