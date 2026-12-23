# Business Rules Registry — OIBSIB

**Status:** Draft — Existing Rules Referenced, Additional Details Require Approval

## 1. Purpose

This document provides a central index of the business rules governing OIBSIB.

Its purpose is to make business behavior explicit, traceable, testable, and consistent across the backend, customer application, admin application, database, and real-time communication.

The primary source of approved business rules remains:

`docs/requirements/requirement.md`

The database-related constraints remain defined in:

- `docs/database/database-design.md`
- `docs/database/database-schema.md`
- `docs/database/database-validation.txt`

This registry must not silently redefine those documents.

## 2. Rule Authority

Every business rule must have:

- A unique identifier.
- A clear description.
- A source requirement or approved decision.
- An implementation location.
- An expected system behavior.
- Acceptance tests.
- An approval status.

A rule is not approved merely because an AI agent adds it to this document.

If a rule is missing or ambiguous, mark it as `Pending Approval`.

## 3. Rule Status

Use the following statuses:

| Status      | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| Proposed    | Suggested but not approved                                 |
| Approved    | Explicitly approved by the project owner                   |
| Implemented | Present in the implementation                              |
| Verified    | Implemented and supported by passing verification evidence |
| Blocked     | Cannot proceed due to an unresolved issue                  |
| Deprecated  | Explicitly replaced by an approved decision                |

`Implemented` and `Verified` are implementation states, not substitutes for approval.

## 4. Existing Approved Business Rule References

The requirements document contains business rules identified as `BR-01` through `BR-11`.

Preserve these identifiers when linking tests, implementation, and future documentation.

The following register summarizes their documented subjects. Refer to the original requirement text for the complete approved wording.

| Rule ID | Subject                    | Authoritative source               |
| ------- | -------------------------- | ---------------------------------- |
| BR-01   | Backend-controlled pricing | `docs/requirements/requirement.md` |
| BR-02   | Product availability       | `docs/requirements/requirement.md` |
| BR-03   | Pizza customization        | `docs/requirements/requirement.md` |
| BR-04   | Payment behavior           | `docs/requirements/requirement.md` |
| BR-05   | Inventory deduction        | `docs/requirements/requirement.md` |
| BR-06   | Idempotency                | `docs/requirements/requirement.md` |
| BR-07   | Order ownership            | `docs/requirements/requirement.md` |
| BR-08   | Admin authentication       | `docs/requirements/requirement.md` |
| BR-09   | Discount validity          | `docs/requirements/requirement.md` |
| BR-10   | Order status               | `docs/requirements/requirement.md` |
| BR-11   | Product flags              | `docs/requirements/requirement.md` |

Do not replace these rules with a paraphrase when an exact interpretation is required. Read the original rule before implementation.

## 5. Additional Documented Business Constraints

The following constraints are documented in the existing requirements, architecture, or database documents and must be preserved.

### 5.1 Customer Accounts

- Public customer registration must not create administrative accounts.
- Customer registration must follow the approved account verification workflow.
- Unverified accounts must be restricted from operations requiring verified email.
- Account status restrictions must be enforced by the backend.
- Client input must not determine protected account fields.

### 5.2 Authentication and Authorization

- Backend authorization is mandatory.
- Authorization must be centralized.
- Resource ownership must be checked by the backend.
- Frontend visibility and route guards do not replace backend authorization.
- Administrative operations must require the approved administrative authority.

### 5.3 Product and Pricing Integrity

- The backend is authoritative for prices and totals.
- Client-provided prices and totals must not be trusted.
- Product availability must be validated by the backend.
- Customization must follow the approved catalog and customization rules.
- Product flags must follow the approved business rules.

### 5.4 Cart and Order Integrity

- Cart items must preserve their own product customizations.
- The system must support the approved multi-item cart behavior.
- Order creation must follow the approved checkout workflow.
- Order ownership must be enforced.
- Repeated operations must respect approved idempotency behavior.
- Order state transitions must be validated by the backend.

### 5.5 Payment Integrity

- Payment status must not be trusted from client input.
- Payment verification must follow the approved backend workflow.
- Payment and order state must remain consistent.
- Repeated payment processing must respect approved idempotency behavior.

### 5.6 Catalog Rules — Owner Approved Contract, Implementation Evidence (FR-03, FR-12, 2026-12-22)

**Approval:** Owner Approved on 2026-12-22 (`docs/api/api-contract.md` §6.6).

- **BR-01 (Backend-controlled pricing):** Product DTOs return server-computed `effectivePrice`; `currency` is fixed to `EGP`; clients cannot supply authoritative prices, currency, or flags that alter price. Discounts are percentage or fixed integer minor units and are validated against `basePrice`.
- **BR-02 (Product availability):** Public product lists include unavailable products with `isAvailable: false` so customers can identify them; product creation defaults `isAvailable: true`; `DELETE` soft-deactivates to `isAvailable: false` without deleting history.
- **BR-09 (Discount validity):** A discount is effective only when `isActive` is true and the current time is within optional `startsAt`/`endsAt`; date order and value limits are validated at both request and service/model layers; `PATCH` re-validates the resulting discount against the resulting base price.
- **BR-11 (Product classification flags):** Flags `{ new, discount, special, other }` are structured booleans defaulting to `false`, support partial merge on `PATCH`, and never influence `effectivePrice` or discount calculation.
- Enforcement: `apps/server/src/modules/catalog/services/pricing.ts`, `services/catalog.service.ts`, `services/product-bootstrap.service.ts`, `validators/catalog.schemas.ts`, and `models/product.model.ts`. Acceptance evidence: `services/pricing.test.ts`, `validators/catalog.schemas.test.ts`, `services/catalog.service.test.ts`, `services/product-bootstrap.service.test.ts`, `catalog.integration.test.ts`, and `product-bootstrap.integration.test.ts` (real MongoDB replica set). Product `PATCH` does not accept or update `activeRecipeId`; product creation transactionally creates the product, initial Recipe v1, and activation, exposing the product publicly only after commit. Recipe activation is implemented in `docs/api/api-contract.md` §6.8.

### 5.7 Inventory Integrity

- Inventory deduction must follow the approved ingredient and recipe model.
- Inventory operations must preserve data consistency.
- Duplicate inventory deduction must be prevented.
- Reservation, deduction, and release behavior must follow the approved workflow.

> **Implementation status (2026-12-22):** BR-05 (deduction only after successful payment) is now implemented at the service/persistence layer (no HTTP routes yet): checkout atomically validates/requotes and reserves ingredients with order/payment creation; verified captured payment commits the reservation with immutable `order_deduction` ledger exactly once; failed/expired payment releases reserved quantities at most once. See `docs/implementation/order-checkout-decision-register.md`; HTTP contracts, cancellation/refund policy, expiry worker, and late-payment policy remain pending owner approval. Real-MongoDB integration suites cover payment, order, cart, and inventory-reservation workflows (`payment.integration.test.ts`, `order.integration.test.ts`, `cart.integration.test.ts`, `inventory-reservation.integration.test.ts`). The Ingredients & Inventory module (`apps/server/src/modules/inventory/`) implements the owner-approved FR-13 HTTP contract (`docs/api/api-contract.md` §6.7): admin ingredient CRUD/soft deactivation, replica-set transactional signed stock adjustments guarded against dropping below zero or `reservedQuantity`, immutable ledger entries, required `reason` and `idempotencyKey`, global unique idempotency-key index with canonical replay/conflict semantics (`201` new / `200` replay), rollback on failure, and actor-derived `performedBy`. Low-stock status is computed as `availableQuantity <= lowStockThreshold` in ingredient responses; low-stock notifications remain out of scope. Evidence: `inventory.integration.test.ts` (HTTP auth/CRUD/validation, concurrency, rollback, idempotency/replay/conflict, append-only ledger, history types) and inventory unit tests. The rules above are unchanged.

### 5.8 Recipe Versioning & Activation - Owner Approved Contract and Implementation Evidence (FR-12 implemented; FR-14 recipe management implemented and deduction/reservation/payment implemented at the service/persistence layer, no HTTP routes)

- **Approved invariants (Group 2 database decisions):** `recipes` are immutable versioned documents (`productId`, positive integer `version` unique per product, non-empty `ingredients[{ ingredientId, quantity, unit }]` with positive quantities and units matching the referenced ingredient, `isActive`, `createdBy`, timestamps). At most one active recipe per product is enforced by the unique partial index on `{ productId, isActive }` where `isActive: true`. Activation and `products.activeRecipeId` update occur in one MongoDB transaction. Historical versions are preserved; no deletion operation is defined. Duplicate ingredient lines are consolidated before persistence. No inventory stock, reserved-quantity, or ledger writes occur in Recipe CRUD or activation.
- **Implementation status (2026-12-22):** The Recipe module (`apps/server/src/modules/recipe/`) implements the approved invariants and the Owner Approved HTTP contract in `docs/api/api-contract.md` §6.8: four mounted admin routes using dedicated `Recipe.Read`/`Recipe.Manage` permissions for creating inactive next versions, listing product versions, reading active/historical versions, and transactionally activating a version (including idempotency and rollback/concurrent-conflict handling); historical version resolution remains available for future carts. Catalog product creation transactionally bootstraps the product, initial Recipe v1, and activation in one transaction via a one-way Catalog → Recipe service dependency, so the product is publicly visible only after commit and any failure rolls back product, recipe, and pointer.
- **Enforcement and evidence:** `apps/server/src/modules/recipe/models/recipe.model.ts` (schema, indexes, immutability/delete/bulkWrite guards), `recipe.routes.ts` (route-level auth/rate-limit/authorization/validation/error mapping), `services/recipe-validation.ts` (ingredient consolidation/validation), `services/recipe.service.ts` (service contract/error mapping/version retries/session propagation), `repositories/recipe-activation.repository.ts` (transactional activation and conflict mapping), and `apps/server/src/modules/catalog/services/product-bootstrap.service.ts` (transactional product bootstrap). Unit tests: `validators/recipe.schemas.test.ts`, `services/recipe-validation.test.ts`, `services/recipe.service.test.ts`, `catalog/services/product-bootstrap.service.test.ts`. Real-MongoDB integration tests: `recipe.integration.test.ts` (versioning/consolidation, activation/idempotency/history, auth/validation failures without writes, immutability/indexes, rollback, concurrent activation, Catalog/Inventory read compatibility), `recipe.http.integration.test.ts` (HTTP authz/validation/lifecycle/concurrent activation), and `catalog/product-bootstrap.integration.test.ts` (visibility, rollback, concurrency). FR-14 deduction/reservation/order-payment workflows are implemented at the service/persistence layer in `payment.integration.test.ts`, `order.integration.test.ts`, `cart.integration.test.ts`, `inventory-reservation.integration.test.ts`, and `checkout.integration.test.ts`; HTTP contracts and owner decisions remain pending (see `docs/implementation/order-checkout-decision-register.md`).

## 6. Business Rule Implementation Requirements

For every rule:

1. Identify the authoritative source.
2. Identify the responsible backend module.
3. Identify the relevant database constraints.
4. Identify the relevant API endpoints.
5. Identify the frontend behavior, if applicable.
6. Identify the authorization requirements.
7. Define positive test cases.
8. Define negative test cases.
9. Define relevant concurrency and idempotency tests.
10. Record verification evidence.

Business rules must be enforced by the backend and, where appropriate, protected by database constraints.

Frontend validation may improve usability but must not be treated as authoritative enforcement.

## 7. Business Rule Traceability Template

Use this template when documenting a new or existing rule.

### Rule: BR-XX — [Title]

**Status:** Proposed / Approved / Implemented / Verified / Blocked / Deprecated

**Description:**

Write the exact business behavior.

**Source:**

Identify the approved requirement, architecture decision, or database rule.

**Actors:**

Identify the users or system components affected.

**Preconditions:**

List the conditions required before the rule applies.

**Expected behavior:**

Describe the required result.

**Rejected behavior:**

Describe prohibited actions or invalid states.

**Backend enforcement:**

Identify the responsible module and enforcement point.

**Database constraints:**

Identify relevant persistence constraints.

**API impact:**

Reference the affected endpoint contracts.

**Security impact:**

Identify authentication, authorization, ownership, validation, or abuse-prevention requirements.

**Acceptance tests:**

List positive and negative tests.

**Approval:**

- Approved by:
- Approval date:
- Related decision:
- Related tests:

## 8. Unresolved Business Decisions

Do not let an implementation agent invent answers to the following when the approved documents do not define them:

- Exact pricing calculation details not specified by the requirements.
- Rounding and monetary precision behavior not explicitly approved.
- Discount stacking and precedence behavior not specified by the requirements.
- Boundary conditions for product availability not explicitly defined.
- Exact customization limits not explicitly defined.
- Order cancellation and refund behavior not explicitly defined.
- Inventory restoration behavior for every cancellation or failure scenario.
- Exact behavior for conflicting concurrent operations.
- Any exception to the approved ownership or authorization model.
- Any additional order or payment state transition.

For each unresolved item, create a decision proposal with options, impact, and a recommendation. Wait for approval before implementing it.

## 9. Business Rule Test Matrix

| Area          | Required test categories                                              |
| ------------- | --------------------------------------------------------------------- |
| Registration  | Valid registration, duplicate registration, prohibited account fields |
| Verification  | Valid, expired, invalid, reused, and ineligible verification attempts |
| Pricing       | Server-calculated price, manipulated client price, invalid totals     |
| Availability  | Available and unavailable products                                    |
| Customization | Valid and invalid customization combinations                         |
| Cart          | Multiple items and independent item customization                     |
| Checkout      | Valid and invalid checkout conditions                                 |
| Payment       | Valid verification, invalid verification, repeated processing         |
| Inventory     | Deduction, duplicate deduction prevention, consistency                |
| Ownership     | Own resource access and unauthorized resource access                  |
| Discounts     | Validity checks and prohibited combinations defined by approved rules |
| Order status  | Allowed and prohibited transitions                                    |
| Product flags | Backend enforcement of approved flags                                 |

This matrix is a test-planning index. Exact expected outcomes must come from approved requirements and endpoint contracts.

## 10. Change Control

A business rule change requires explicit project-owner approval.

The change proposal must include:

- Existing rule and source.
- Proposed behavior.
- Business justification.
- Affected users.
- Affected modules.
- API impact.
- Database impact.
- Security and authorization impact.
- Migration impact.
- Acceptance test changes.

After approval, update the authoritative requirement and this registry.

## 11. Core Principle

Business behavior must be explicit and traceable.

An AI agent may implement an approved business rule, but it must not create a new rule or reinterpret an existing one without approval.
