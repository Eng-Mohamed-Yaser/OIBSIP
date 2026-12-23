# Phase 2 — Complete User Experience (Backend) — Discovery & Decision Register

Date: 2026-12-23. Branch: `development`. Status: **Discovery complete; subsequent owner approvals implemented for Notifications & Email Integration (C1-C12); the remaining Orders/dashboard/timeline/global-history decisions are still pending owner approval.**

This register follows the pattern of `docs/implementation/order-checkout-decision-register.md`. Sections 1-6 preserve the original discovery record and the decisions that were pending at that time. Section 7 records the later dated status reconciliation after owner approval of C1-C12, including the owner decision setting the password-reset token TTL default to **10 minutes**. No unapproved document, contract, schema, status code, role, or permission was changed.

## 1. Authoritative inputs used

- `docs/requirements/requirement.md`: FR-08 (order history/details/status/confirmation), FR-10 (order confirmation emails), FR-11 (admin dashboard), FR-13 (stock adjustment history), BR-07 (order ownership), BR-10 (order status).
- `docs/security/authorization.md`: permission matrix (`Orders.ReadOwn`, `Orders.ReadAll`, `Orders.Manage`, `Dashboard.Access`, `Inventory.Read`) and §9 unresolved decisions.
- `docs/api/api-contract.md`: §6.7 (Ingredients & Inventory, implemented), §7 (Orders and Admin dashboard rows remain `Pending`).
- `docs/database/database-schema.md`: Group 4 (`orders` with `statusHistory`), Group 6 (`notifications`, `outboxEvents`).
- `docs/implementation/order-checkout-decision-register.md`: previously recorded pending decisions.
- Current source under `apps/server/src/modules/`.

## 2. Existing functionality discovered

| Phase 2 item | Existing implementation | Evidence | Gap |
| --- | --- | --- | --- |
| Customer Order History | `OrderService.listCustomerOrders(userId, query)` scopes persistence queries by trusted `userId` (`findOrderByIdForUser`/`listOrders`), paginates (default 20, max 100), returns separate `OrderResponse` DTOs. | `order/services/order.service.ts`, `order/repositories/order.repository.ts`, `order/validators/order.schemas.ts`, `order/order.integration.test.ts` | No HTTP route/is mounted route; HTTP method, path, status codes, DTO envelope, and error mapping are not approved (`api-contract.md` §7 Orders = Pending). |
| Customer Order Details | `OrderService.getCustomerOrder(userId, orderId)` enforces ownership in the query and returns `404 ORDER_NOT_FOUND` for missing/non-owned orders. | `order/service`, `order.repository.findOrderByIdForUser`, `order.integration.test.ts` | Same HTTP contract gap. Non-owner `404` vs `403` was recorded as pending in `authorization.md` §9 and `order-checkout-decision-register.md`. |
| Order Confirmation Emails | `EmailSender` adapter exists with `sendVerificationEmail` and `sendPasswordResetEmail`; provider is unconfigured and fails explicitly. Transactional outbox exists and payment workflows write `payment.captured`/`payment.failed` events in the same transaction as payment state changes. | `identity/email/email-sender.ts`, `outbox/*`, `payment/services/payment.service.ts` | No `sendOrderConfirmationEmail` capability, no order-confirmation outbox event, no approved trigger point, content/localization, provider, or worker/retry policy. FR-10 order confirmation remains unimplemented. |
| Admin Dashboard Statistics | Only the `Dashboard.Access` permission (admin) exists in the centralized policy. No dashboard module, repository, aggregation, or route exists. | `shared/security/authorization.ts`, `authorization.md` §5 (`No endpoint implemented`) | Entire capability missing. FR-11 lists statistic categories but defines no endpoint path, response schema, metric definitions (e.g. revenue basis, refund handling), date-range/timezone semantics, or status codes. |
| Inventory Adjustment History | Owner-approved `GET /api/v1/admin/ingredients/:ingredientId/transactions` (`Inventory.Read`), paginated `{ createdAt: -1, _id: -1 }`, returns immutable ledger entries including `performedBy`, `reason`, `idempotencyKey`, order/reservation references. | `inventory/routes/inventory.routes.ts`, `inventory/services/inventory.service.ts`, `inventory/repositories/inventory-transaction.repository.ts`, `inventory/inventory.integration.test.ts` | No functional gap for FR-13. Out of scope: cross-ingredient global history view (no approved contract) and low-stock notifications. |
| Improved Order Status Timeline | `orders.statusHistory` persists `{ status, changedAt, changedBy?, note? }`; initial entry written at checkout; admin transitions append atomically; `toOrderResponse` returns the ordered timeline. Approved sequential lifecycle enforced by `order-status.ts`. | `order/models/order.model.ts`, `order/services/order.service.ts`, `order/services/order-status.ts`, `order/order.integration.test.ts` | No specification exists for what "improved" adds (e.g. derived ETA, localization, display labels, new response shape). Existing timeline already exposes full persisted history; no new statuses may be invented (BR-10, FR-08). |

## 3. Decision classification

### A. Approved and fixed

- Order lifecycle: `order_received -> in_kitchen -> sent_to_delivery -> delivered`; `cancelled` defined in schema but unreachable (FR-08, BR-10, `order-checkout-decision-register.md`).
- Customer order ownership scoping and `Orders.ReadOwn` / `Orders.ReadAll` / `Orders.Manage` permissions.
- Inventory transaction ledger contract and the existing history endpoint (§6.7).
- Transactional outbox requirement: event writes occur in the same MongoDB transaction as the business change; handlers must be idempotent; `attempts <= maxAttempts`.
- Email delivery failures must not reverse completed payments/orders (FR-10).
- Dashboard data must come from trusted backend data (FR-11), admin-only access via `Dashboard.Access`.

### B. Implementation choices (not implemented because blocked by C)

- Internal aggregation pipeline structure, index usage, and repository/service method names for dashboard statistics.
- Internal timeline DTO formatting or derived fields for rendering, once the owner defines the desired contract.
- Outbox event payload shape for a future order-confirmation event (subject to contract approval).

### C. Pending owner approval (blocking)

1. **Orders HTTP contract (blocks Customer Order History and Customer Order Details).**
   Missing: method/path for list and detail, query/params schemas, response DTO and success messages, pagination envelope, status/error mappings (including non-owner `404` vs `403` and invalid ObjectId handling), whether reads require `Orders.ReadOwn` and how admin reads (`Orders.ReadAll`/`Orders.ReadAll` + `Orders.Manage`) are exposed.
   Recommendation: customer list `GET /api/v1/orders` (`Orders.ReadOwn`), detail `GET /api/v1/orders/:orderId` (`Orders.ReadOwn`, ownership-scoped query returning `404 ORDER_NOT_FOUND`), admin list/detail/status routes separately documented under `Orders.ReadAll`/`Orders.Manage`; reuse existing `OrderResponse` DTO and Zod schemas.

2. **Order confirmation email policy (blocks Order Confirmation Emails).**
   Missing: trigger point (order creation vs payment capture; note `payment.captured` outbox events already exist), recipient source (account email), email content/language (bilingual requirement from FR-16), whether to also create an in-app `notifications` document, email provider adapter selection/configuration, and worker/retry/backoff policy for outbox processing.
   Recommendation: enqueue an `order.confirmation` outbox event once per order in the same transaction as the order creation or first verified capture (owner to choose), process through the existing BullMQ `outbox-processing` queue when provider/worker policy is approved; keep delivery failure non-transactional so payment/order state is never reversed.

3. **Admin dashboard statistics contract and metric definitions (blocks Admin Dashboard Statistics).**
   Missing: endpoint path(s), response schema, which FR-11 metrics are required in the first deliverable (orders count by status, revenue, product stats, inventory summary, low-stock count, recent orders), revenue definition (paid orders total, excluding refunded, gross vs net of delivery fee), time period/date-range parameters and timezone, recent-orders count, and status/error mappings. `Dashboard.Access` permission is approved.
   Recommendation: single `GET /api/v1/admin/dashboard` (`Dashboard.Access`) returning aggregated order counts by status, paid-order revenue total (integer EGP minor units), product/inventory summaries with low-stock counts, and recent orders (limit e.g. 10), implemented with MongoDB aggregation pipelines (`$match`, `$group`, `$facet`) and approved indexes.

4. **Improved Order Status Timeline definition (blocks timeline "improvement").**
   Missing: what improvement is required beyond the existing persisted `statusHistory` in `OrderResponse` (e.g. localized status labels, estimated completion times, derived progress steps, inclusion of payment events). Any new response field or event source affects the order DTO contract.
   Recommendation: keep the approved lifecycle statuses unchanged and expose the existing chronological `statusHistory`; if derived UI metadata is wanted, define it as a frontend derivation from the existing timeline unless the owner approves an explicit extended DTO.

5. **Global inventory adjustment history (optional, not required by FR-13 as currently implemented).**
   FR-13 "View stock adjustment history" is satisfied per ingredient by §6.7. A cross-ingredient audit view requires a new endpoint contract and query/index design; not implemented.

## 4. Actual implementation completed in this phase pass (historical discovery baseline)

- At the time of original discovery, none in application source; all six items were either already implemented (inventory history; order history/details/status timeline at service/persistence level) or required owner approval of Category C decisions. This section is retained as history and is superseded by Section 7 for the owner-approved Notifications & Email Integration work.
- This decision register was added to record discovery, traceability, and required decisions.

## 5. Required owner decisions (summary)

| # | Decision | Blocking item | Recommendation |
| --- | --- | --- | --- |
| 1 | Approve Orders HTTP contract (paths, DTOs, status codes, non-owner response) | Customer Order History, Customer Order Details | Approve `GET /api/v1/orders` and `GET /api/v1/orders/:orderId`, ownership-scoped `404`, reuse existing DTO |
| 2 | Approve confirmation-email trigger/content/provider/worker policy | Order Confirmation Emails | Transactional outbox event + existing email adapter/queue policy; choose trigger |
| 3 | Approve dashboard endpoint, metric definitions, range semantics | Admin Dashboard Statistics | Single admin dashboard endpoint with defined aggregation metrics |
| 4 | Define "improved" status timeline requirements | Improved Order Status Timeline | Preserve existing lifecycle and `statusHistory`; specify any additional DTO fields |

## 6. Verification (historical discovery baseline)

This section records the baseline verification from the original discovery pass before owner approval of C1-C12. It is not the current verification for the implemented notification work; see Section 7 and [notifications-email-integration.md](notifications-email-integration.md). Commands were run from `WebDev-L3-PizzaDelivery/` (git checks from the repository root), on `development`, in that discovery session.

| Command | Exit | Actual result |
| --- | --- | --- |
| `npm run typecheck` | 0 | Passed for `@oibsip/admin-web`, `@oibsip/customer-web`, `@oibsip/api`. |
| `npm run lint` | 0 | Passed (`eslint .`). |
| `npm test` | 0 | Passed: 32 test files, 157 tests passed (unit/smoke suite). |
| `npm run test:integration --workspace=@oibsip/api` | 1 | **Failed due to unavailable local services**, not code: 18 integration files failed/aborted because the local MongoDB replica set was unreachable (`ECONNREFUSED 127.0.0.1:27017`); Redis was also unavailable (`Connection is closed`). Reported outcome: 1 failed test (`lifecycle.integration.test.ts` — starts, reports ready, and releases resources on graceful shutdown), 5 passed, 153 skipped. Not reported as passing. |
| `npm run build` | 0 | Passed for `@oibsip/admin-web` (Vite build), `@oibsip/customer-web` (Vite build), and `@oibsip/api` (`tsc` build). |
| `git diff --check` (repo root) | 0 | No whitespace/conflict-marker issues. |
| `git branch --show-current` / `git status --short` | 0 | On `development`; only `?? WebDev-L3-PizzaDelivery/docs/implementation/phase-2-user-experience-decision-register.md`. |

Integration verification requires a running MongoDB replica set and Redis; in the discovery pass those services were unavailable. Later passes ran the integration suite against the available local MongoDB replica set and Redis/Memurai.

## 7. Status reconciliation (2026-12-23, Pass 2)

The project owner approved and implementation completed the Notifications & Email Integration decisions C1-C12. Traceability:

- **Approved and implemented:** C1 (order confirmation from transactional `payment.captured`), C2 (approved `order.status_changed` transitions), C3 (persisted active + verified order-owner/admin eligibility and safe suppression reasons), C4 (email only; no in-app notifications - intentional scope limit), C5 (asynchronous best-effort delivery never reverses business transactions), C6 (five attempts, 1m/5m/15m/60m delays with up to 20% jitter, Retry-After, fencing, recovery precedence), C7 (deterministic keys, durable duplicate conflict coordination, explicit classifications, no exactly-once external-delivery claim), C8 (transactional Normal -> Low low-stock alerts), C9 (Resend via shared provider-neutral HTTP adapter with validated credentials), C10 (bilingual EN/AR templates with escaping and language fallback), C11 (90-day retention and safe operational logging; 30-day log retention remains an external infrastructure prerequisite), C12 (synchronous auth email preserved through the shared transport).
- **Owner decision - password reset TTL:** The password-reset token TTL default is **10 minutes** (`PASSWORD_RESET_TOKEN_TTL_MINUTES`). Earlier 20-minute wording in this repository's docs was superseded and current implementation, tests, and current contract/security documentation now state 10 minutes. Token hashing, single-use consumption, expiration enforcement, session revocation, auth cookies, rate limits, neutral forgot-password response, and synchronous auth email behavior are unchanged.
- **Recovery and conflict metadata:** Persisted `suppressed` phases complete as `processed` without resending; persisted `failed` phases stay terminally `failed` with permanent-failure metadata preserved and are not converted to ordinary `RETRY_EXHAUSTED`; expired `delivering`/ambiguous claims become manual-review `AMBIGUOUS_OUTCOME`; accepted recovery requires complete durable recipient evidence. Partial multi-recipient conflicts keep per-recipient history without a stale top-level `suppressionReason` when another recipient succeeds.
- **Shared email timeout:** `EMAIL_HTTP_TIMEOUT_MS` (provider-neutral, default 10,000 ms) configures both synchronous auth email delivery and asynchronous notification delivery; no duplicate timeout setting exists.
- **Still pending owner approval (unchanged by C1-C12):** Orders HTTP contract (list/detail/status routes and DTO mapping), admin dashboard statistics contract/metric definitions, improved order status timeline definition, and optional cross-ingredient global inventory history.
- **Current implementation documentation and verification:** see [notifications-email-integration.md](notifications-email-integration.md) and [outbox-foundation.md](outbox-foundation.md). All notification-related changes remain uncommitted on `development`; the final A-H report records the executed verification commands and outcomes.
