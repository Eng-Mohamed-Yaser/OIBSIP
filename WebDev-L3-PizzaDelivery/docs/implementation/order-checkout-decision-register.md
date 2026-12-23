# Order Management & Checkout (FR-14 + FR-05/06/07/08/15) — Decision Register

Date: 2026-12-22. Status labels: **Approved** (owner-approved source), **Implemented** (code + tests in this phase), **Proposed** (needs owner approval), **Deferred**.

## Approved inputs used

- Requirements FR-05 (cart), FR-06 (checkout/delivery), FR-07 (Razorpay), FR-08 (sequential order lifecycle), FR-14 (recipe-based inventory deduction only after successful payment), FR-15 (admin orders).
- Approved database contracts: `docs/database/database-schema.md` Groups 3–6 (`carts`, `orders`, `payments`, `webhookEvents`, `inventoryReservations`, `inventoryTransactions`, `outboxEvents`) and transaction workflows `database-design.md` §8.1–8.3, §9.
- Approved authorization: `Orders.Create`, `Orders.ReadOwn`, `Orders.ReadAll`, `Orders.Manage` (`docs/security/authorization.md`).

## Implemented domain modules (no HTTP routes mounted)

HTTP API contracts for Cart, Orders, Payments, and Checkout remain **Pending Owner Approval** (`docs/api/api-contract.md` §7). Following the existing Ingredients/Recipe milestone pattern, this phase implements domain models, validators, repositories, services, transactional workflows, and tests without inventing routes, DTO status codes, or controller contracts.

| Area | Location | Evidence |
|---|---|---|
| Cart (Group 3) | `apps/server/src/modules/cart/` | canonical merge, optimistic versioning, rerun pricing/validation, real-MongoDB integration tests (`cart.integration.test.ts`; no separate cart unit test file) |
| Inventory reservation primitives (Group 5) | `apps/server/src/modules/inventory/*reservation*` + additive exports | atomic reserve/commit/release, `order_deduction` and `reservation_release` ledger entries, idempotent outcomes |
| Orders (Group 4) | `apps/server/src/modules/order/` | immutable snapshots, ownership-scoped customer queries, persisted-admin checks, sequential status state machine, unit + integration tests |
| Payments & webhooks (Group 4) | `apps/server/src/modules/payment/` | Razorpay signature/amount/currency verification, webhook idempotency, capture/fail workflows, outbox writes, unit + real-Mongo integration tests |
| Outbox (Group 6) | `apps/server/src/modules/outbox/` | transactional event writes, attempts/maxAttempts schema guard |
| Checkout orchestration | `apps/server/src/modules/checkout/` | authoritative quote + fingerprint confirmation, transactional order/reservation/payment creation, provider initiation after commit with reservation release on failure, idempotency key, real-Mongo integration tests |

## Groups 4–6 document authority — owner-confirmed approval (resolved)

**Status: RESOLVED — owner-confirmed approval.** The project owner explicitly confirmed that Database Schema Groups 4–6 are **approved as the project's baseline**. `docs/database/database-validation.txt` §9 (`OWNER APPROVAL RESOLUTION (CURRENT AUTHORITY STATUS)`) records this as the single current authority status and supersedes the historical final "not approved" statement, which is preserved only as superseded evidence of the original review gate.

- `docs/database/database-validation.txt` header and §1/§8 state that all six database groups are approved as the implementation baseline, and §9 confirms Groups 4–6 (Group 4 orders/payments/webhook events, Group 5 inventory reservations/transactions, Group 6 notifications/outbox) are approved as the baseline.
- `docs/database/database-schema.md` conventions for the differences below are the **approved baseline**, not provisional. `database-design.md` examples that differ are superseded by the approved schema conventions for implementation:

- Payments use `signatureVerifiedAt: Date` (not `signatureVerified: Boolean` from `database-design.md` §6.9).
- Webhook `processingStatus` enum is `received | processing | processed | failed` (no `ignored`; unsupported/refunded events are marked `processed` with no business mutation).
- Order delivery address uses `additionalDetails` (schema §9) rather than `additionalInstructions` in design examples.
- Inventory reservation uses embedded array field `ingredients` (schema §11).
- Inventory transaction types follow schema §12 enum (`stock_in | manual_adjustment | order_deduction | reservation_release | correction`), not design §6.11 (`reservation`, `sale`). `order_deduction` records positive deducted quantity with `stockAfter = stockBefore - quantity`; `reservation_release` records positive released quantity with `stockBefore === stockAfter` and only decrements `reservedQuantity`.
- Transactional inventory dedupe keys: `order-deduction:<orderId>:<ingredientId>` and `reservation-release:<reservationId>:<ingredientId>`.

- Payments use `signatureVerifiedAt: Date` (not `signatureVerified: Boolean` from `database-design.md` §6.9).
- Webhook `processingStatus` enum is `received | processing | processed | failed` (no `ignored`; unsupported/refunded events are marked `processed` with no business mutation).
- Order delivery address uses `additionalDetails` (schema §9) rather than `additionalInstructions` in design examples.
- Inventory reservation uses embedded array field `ingredients` (schema §11).
- Inventory transaction types follow schema §12 enum (`stock_in | manual_adjustment | order_deduction | reservation_release | correction`), not design §6.11 (`reservation`, `sale`). `order_deduction` records positive deducted quantity with `stockAfter = stockBefore - quantity`; `reservation_release` records positive released quantity with `stockBefore === stockAfter` and only decrements `reservedQuantity`.
- Transactional inventory dedupe keys: `order-deduction:<orderId>:<ingredientId>` and `reservation-release:<reservationId>:<ingredientId>`.

## Technical decisions implemented (not owner policy)

- **Order number format:** `ORD-YYYYMMDD-<12 uppercase hex>` (unique index; collision mapped to `ORDER_NUMBER_CONFLICT`).
- **Checkout quote confirmation:** SHA-256 fingerprint over authoritative recalculated items, customization/removals, prices, and pricing breakdown; mismatch returns 409 `CHECKOUT_QUOTE_CHANGED` before any write.
- **Checkout idempotency:** payment `idempotencyKey = checkout:<userId>:<client idempotencyKey>`; unique index + replay returns the existing order/payment.
- **Order item customization snapshot `unitPrice`:** because the approved schema has no per-customization `lineTotal` or pricing-unit quantity field, the computed add-on charge for the selected quantity (`additionalPrice`) is stored in `customization[].unitPrice`. **Proposed owner clarification:** confirm or replace with per-unit pricing representation.
- **Removed recipe ingredients in order snapshot:** approved `orders.items[].customization[]` has no action/removal field, so removed base ingredients are reflected through `recipeId`/`recipeVersion` reference and ingredient requirements, not stored explicitly in the order snapshot. **Proposed owner clarification:** add explicit removed-ingredient snapshot or confirm recipe-version reference is sufficient.
- **Ingredient add-on rounding:** `Math.round((quantity * price) / unitQuantity)` to integer EGP minor units (already recorded in business-rules §8; needs owner approval).
- **Defaults pending owner configuration:** `deliveryFeeMinorUnits = 0`, `reservationTtlMinutes = 15` injected into `CheckoutService` (not yet validated env configuration).
- **Non-owner order reads:** ownership-scoped query returns 404 (`ORDER_NOT_FOUND`) rather than 403 (recorded recommendation in authorization.md §9 pending owner approval).
- **Razorpay server verification (fail-closed):** webhook signature verifies raw-body HMAC-SHA256 using `X-Razorpay-Signature`; missing/empty webhook secret or key secret cause rejection (`PAYMENT_PROVIDER_NOT_CONFIGURED` / `PAYMENT_CONFIG_INVALID`), never an insecure fallback; `verifyRazorpayWebhookSignature` and `verifyRazorpayPaymentSignature` reject empty secrets. Razorpay `keyId`, `keySecret`, and `webhookSecret` are validated at the config boundary via `razorpayConfigSchema` / `parseRazorpayConfig` / `createRazorpayClient`. Payment success/failure uses server-side `fetchPayment` as the authoritative status, verifies payment id, provider order id, amount, and currency match the internal payment and immutable order total; webhook payload is sanitized before persistence and never directly mutates state. Provider order initiation rejects blank ids and blank secrets; provider order is created after commit and provider mismatch/failure releases reservation.
- **Webhook event ID sourcing:** The HMAC signature covers only the raw request body. The `X-Razorpay-Event-Id` header is sourced outside the signed body and is therefore not covered by HMAC integrity; it is used only for deduplication/routing and the service falls back to payload `id`/`event_id` when the outer event ID is absent. Webhook payload is verified against the signed body and server-side `fetchPayment` before any state change.
- **`providerOrderId` uniqueness and attachment:** `payments.providerOrderId` has a unique partial index `{ providerOrderId: { $type: 'string' } }`; duplicate keys from creation map to `PAYMENT_IDEMPOTENCY_CONFLICT`. `attachProviderOrderId` only transitions from `created` and never resets `captured`/`failed`/`cancelled`/terminal states to `pending`; blank ids are rejected (`INVALID_PROVIDER_ORDER_ID`); attaching a provider order id already used by another payment maps the duplicate-key error to 409 `PAYMENT_PROVIDER_ORDER_CONFLICT` (verified by integration test). **Known limitation / deferred:** concurrent `initiateProviderOrder` calls can both create a provider order before either attaches; the losing attachment is not reconciled and leaves an orphan provider order at Razorpay. Automatic provider-order cancellation/reconciliation requires an owner-approved provider API contract/policy and is not implemented.
- **`expirePaymentReservation` no-op outcomes:** when the payment is already `captured`/`failed`/`cancelled` or the reservation is already released/committed/expired, the method returns `replayed: true` with the persisted outcome (`captured` / `failed` / `cancelled` / `ignored`) instead of reporting a new `expired` action; it never writes ledger/outbox entries on no-op calls.
- **Webhook secret construction behavior:** `PaymentService` construction does not throw for a blank `webhookSecret` so non-webhook workflows remain constructible; `processWebhook` fails closed with 503 `PAYMENT_PROVIDER_NOT_CONFIGURED`, and the Razorpay config boundary rejects blank key/secret values up front (`PAYMENT_CONFIG_INVALID`). This is intentional and tested.
- **Authorized-payment order consistency:** When a payment is authorized, a transactional `markPaymentAuthorized` updates the payment to `authorized` and, if allowed by the order payment state machine (`canTransitionOrderPaymentStatus`), updates the order `paymentStatus` to `processing`; invalid/terminal order states are not forced back.
- **Reservation expiry check at payment confirmation (isolated, not scheduled):** `PaymentService` accepts an isolated `reservationExpiryPolicy?: 'isolated' | 'reject_expired'` option. Default `'isolated'` preserves prior behavior (expiry is only reflected when a reservation is explicitly expired/released). `'reject_expired'` performs an explicit expired-at-capture check returning `RESERVATION_EXPIRED`. No scheduler/worker is wired. **Recommendation (pending owner approval):** enable an explicit payment-window check plus a scheduled expiry worker so expired active reservations are released; **late-capture implication:** a payment captured after its reservation was released/expired cannot deduct inventory and currently returns `RESERVATION_NOT_ACTIVE`, leaving a captured payment requiring a refund/reconciliation policy that is not yet approved.
- **Payment failed/cancelled mapping:** payment attempt `failed`/`cancelled` maps to order paymentStatus `failed`; order lifecycle status remains `order_received` (cancellation transition is not approved).
- **Refunds and late success after expiry:** automatic refund transitions are deferred; payment captured after reservation release/expiry returns `RESERVATION_NOT_ACTIVE` and records the webhook event as failed rather than deducting inventory. **Proposed owner decision required.**

## Pending owner decisions / deferred scope

- **Pending:** Cart/Orders/Payments/Checkout HTTP API contract (methods, paths, DTOs, HTTP status codes, error envelope mapping), including webhook route raw-body handling and `X-Razorpay-Event-Id` header mapping.
- **Pending:** order cancellation/refund transitions and policies; inventory restoration rules for cancellations/refunds.
- **Resolved (owner-confirmed):** Groups 4–6 document authority — the owner confirmed Groups 4–6 are approved as the baseline per `docs/database/database-validation.txt` §9, which supersedes the historical final "not approved" statement; `database-schema.md` conventions for the differences listed above are the approved baseline, not provisional.
- **Pending:** reservation expiry worker/BullMQ scheduling and exact payment window; `expirePaymentReservation` method exists and `reservationExpiryPolicy` defaults to `'isolated'`; no scheduler runs it and no policy has been chosen for late-captured payments (refund/reconciliation).
- **Pending:** webhook event-ID header trust and HTTP-layer raw-body handling (`X-Razorpay-Event-Id` is outside body HMAC).
- **Pending:** customization quantity limits, category/ingredient compatibility rules beyond active recipe/replacement checks.
- **Pending:** delivery fee value and validated environment variables (`DELIVERY_FEE_MINOR_UNITS`, `ORDER_RESERVATION_TTL_MINUTES`, Razorpay key/secret/webhook secret) — currently injected via service dependencies / Razorpay config.
- **Pending:** non-owner 404 vs 403 response policy; Socket.IO tracking/subscription contract; email/outbox worker policy (outbox events are persisted, no worker in this phase).
- **Deferred:** FR-09 real-time tracking, FR-10 order/payment emails, frontend checkout/admin order UI, refunds, coupons, multi-currency, split payments, driver management.

## Integration test evidence (real MongoDB replica set; real repositories/models/services)

The following suites run against a real MongoDB replica set (only the Razorpay HTTP provider client is stubbed at the network boundary; no persistence mocks) and assert persisted state and rollback:

- `apps/server/src/modules/payment/payment.integration.test.ts` (11 tests): failed payment release + ledger + idempotent replay; expiration + `RESERVATION_NOT_EXPIRED`; provider-initiation failure releases reservation; captured-after-release `RESERVATION_NOT_ACTIVE`; invalid signature + empty-secret `PAYMENT_PROVIDER_NOT_CONFIGURED`; amount/currency/provider-ref/order mismatch; isolated vs `reject_expired` expiry policy; failed-event retry + duplicate; concurrent webhook events; `providerOrderId` uniqueness + state-safe `attachProviderOrderId`/`initiateProviderOrder` conflicts; authorized payment order `processing` consistency.
- `apps/server/src/modules/order/order.integration.test.ts` (7 tests): persisted-admin authorization (role, status, emailVerified, missing) across admin operations; non-owner 404 and scoped queries; customer pagination/history; admin filters; valid/invalid transitions + `deliveredAt`/history; concurrent status conflict (repository + service); runtime validation errors.
- `apps/server/src/modules/cart/cart.integration.test.ts` (7 tests): optimistic version conflicts + `expectedVersion 0`; canonical merge/dedup + concurrent adds; ready-made customization rejection + `productType` mismatch; unit mismatches (`INVALID_CUSTOMIZATION`, `RECIPE_INGREDIENT_UNIT_MISMATCH`); unavailable/stale catalog references; invalid customization invariants; payload/item validation + missing cart/item errors.
- `apps/server/src/modules/inventory/inventory-reservation.integration.test.ts` (6 tests): concurrent atomic reserve without oversell + boundary; duplicate `orderId` rejection + rollback (unique index, unit mismatch, missing ingredient, empty); idempotent commit + deduction ledger + append-only enforcement (update/delete/save/bulkWrite); concurrent commit race; concurrent release-at-most-once + commit-after-release rejected; release-after-commit rejected + commit/release race invariants.
- `apps/server/src/modules/checkout/checkout.integration.test.ts` (existing real-Mongo suite).

Cart `addItem` accepts an optional client-declared `productType` validated against the catalog product (`PRODUCT_TYPE_MISMATCH`), making ready-made customization rejection unambiguous.

## Note on `database-validation.txt`

`database-validation.txt` §9 records the owner-confirmed approval of Groups 4–6 as the baseline and supersedes the historical final "not approved" statement (preserved in that file as superseded evidence). The "Groups 4–6 document authority — owner-confirmed approval (resolved)" section above reflects that resolution; the `database-schema.md` conventions listed there are the approved baseline, not provisional.
