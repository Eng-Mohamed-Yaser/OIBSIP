# Notifications & Email Integration (C1-C12)

Date: 2026-12-23. Branch: `development`. Backend-only implementation of the owner-approved C1-C12 decisions. Everything remains uncommitted/unpushed.

## Approved behavior implemented

| ID | Implementation |
| --- | --- |
| C1 | Order confirmation email is driven only by the transactional `payment.captured` outbox event created by the existing captured-payment transaction. |
| C2 | `order.status_changed` is written in the same transaction as the order status mutation (`order.service.ts`) only for `order_received -> in_kitchen` and `in_kitchen -> sent_to_delivery`. `delivered` and all other transitions emit nothing. |
| C3 | Order owners are resolved from the persisted order (`order.userId` → persisted user), never checkout input, and must have persisted `status: 'active'` and `emailVerified: true`. Ineligible/missing owners are suppressed with safe reasons (`ORDER_OWNER_NOT_FOUND`, `ORDER_OWNER_INACTIVE`, `ORDER_OWNER_EMAIL_UNVERIFIED`, `ORDER_OWNER_EMAIL_MISSING`). Low-stock alerts target persisted active + verified admins. |
| C4 | Email only. No in-app notifications, notification collections, endpoints, APIs, or UI were added. |
| C5 | Delivery is asynchronous and best-effort; handler failures never undo payment/order/inventory transactions. Transport failures are classified transient, permanent, or ambiguous; terminal failures are persisted and observable. |
| C6 | Five total attempts including the initial claim. Delays before attempts 2-5 are 1m / 5m / 15m / 60m with up to +20% jitter, honoring a longer `Retry-After`. Permanent errors fail immediately. Ambiguous outcomes fail for manual review without retry. Claims increment `attempts` exactly once; retry scheduling never increments it again. Recovery of expired non-ambiguous claims calculates/persists the approved next delay without resetting attempts; expired `delivering`/ambiguous claims are always manual-review `AMBIGUOUS_OUTCOME`, even at `maxAttempts`; accepted-phase recovery completes only with complete recipient acceptance evidence, otherwise safely becomes ambiguous; persisted `suppressed` phases complete as `processed` without resending; persisted `failed` phases stay terminal `failed` preserving permanent-failure metadata (never converted to ordinary `RETRY_EXHAUSTED`). All recovery/retry delays receive the worker's injected `random`; claim-loss on failure-state update logs `claim_lost_on_failure_update` instead of a success outcome. |
| C7 | Deterministic SHA-256 idempotency keys derive from event identity/type, aggregate type/id, recipient identity, and template id/version. Keys are sent as `Idempotency-Key`. MongoDB duplicates are coordinated by terminal conflict priority plus canonical `{ createdAt, _id }` active-row ordering, matching both key and order-event identity so concurrent/reversed-order workers elect exactly one sender. Duplicate rows persist explicit classifications (`DUPLICATE_PRIOR_ACCEPTED`, `DUPLICATE_PRIOR_PERMANENT_FAILURE`, `DUPLICATE_PRIOR_AMBIGUOUS`, `DUPLICATE_IN_PROGRESS`, `DUPLICATE_EARLIER_PENDING`), remain `suppressed`, and never record top-level provider acceptance; a prior message id is retained only as `historicalProviderMessageId`. For multi-recipient events, per-recipient conflict history remains in `recipientConflicts`; if another recipient succeeds, the accepted outcome clears stale top-level `suppressionReason`/`duplicateConflict` while keeping accurate recipient outcomes and provider message ids, and when all recipients conflict the outcome remains `suppressed` with the first conflict at top level and all conflicts retained. Exactly-once external delivery is not claimed; provider idempotency is an additional protection. |
| C8 | Low-stock alerts fire only on Normal -> Low (`availableQuantity > threshold` before, `<= threshold` after) for active ingredients. Creation with zero stock, deactivation, stayed-low, recovery, commit (available unchanged), and release (availability increases) emit none. Adjustments, reservations, and threshold updates write `inventory.low_stock` in the same transaction as the mutation. Each new transition is a distinct episode. |
| C9 | Resend is accessed through the shared `EmailTransport` adapter (`modules/email/resend.client.ts`) using native `fetch`; no SDK dependency. Credentials come only from validated environment configuration, are never logged, and unconfigured environments keep the previous `EMAIL_DELIVERY_NOT_CONFIGURED` behavior. Tests inject fake transports and never send externally. |
| C10 | Four bilingual templates (order confirmation, order preparation started, out for delivery, low-stock alert) with HTML + plain text, EN LTR and AR RTL, escaped HTML dynamic values, explicit template IDs/versions, persisted `preferredLanguage` with English fallback, and rendering separate from payload storage. No marketing or delivery estimates. |
| C11 | Retention: processed events 90 days; failed events only after manual resolution (`payload.delivery.resolved`) plus 90 days; unresolved failures/ambiguous events and active claims are never deleted. Operational logs contain only counts/ages/safe codes; email bodies, full recipient addresses, secrets, and tokens are never logged or persisted in delivery metadata. The 30-day log-retention target requires external logging infrastructure; application code alone cannot enforce it. |
| C12 | Existing synchronous auth `EmailSender` (verification/password reset) uses the shared Resend transport when configured, preserving its interface, 503 error contracts, neutral forgot-password behavior, and rate limits. The approved password-reset token TTL default is **10 minutes** (`PASSWORD_RESET_TOKEN_TTL_MINUTES`); implementation, tests, and current contract docs were reconciled to 10. Auth remains synchronous and is not migrated to the Outbox. |

## Event catalog

| Event type | Producer / transaction | Handler outcome |
| --- | --- | --- |
| `payment.captured` | Existing payment capture transaction | Order confirmation email to persisted eligible order owner. |
| `payment.failed` | Existing payment failure event | No email; completed as suppressed `PAYMENT_FAILED_NO_NOTIFICATION`. |
| `order.status_changed` | Order status update transaction | In-kitchen or out-for-delivery email only for the two approved transitions; unsupported status payloads suppressed. |
| `inventory.low_stock` | Stock adjustment, reservation, or ingredient threshold-update transaction | Low-stock email to active + verified admins. |
| Unknown types | - | Permanently failed with `PERMANENT_ERROR: UNSUPPORTED_EVENT_TYPE`. |

## Architecture and schema compatibility

The approved architecture is implemented as: `Business operation → MongoDB transaction with Outbox insert → Outbox Worker → BullMQ outbox-processing job → Background Processor → Email/notifications → Outbox state update`. MongoDB remains durable truth; Redis/BullMQ is execution/scheduling only. The worker publishes only `eventId`; failed Redis enqueues leave events `pending` for reconstruction, and BullMQ retries/backoff are disabled (`attempts: 1`) so C6 remains the sole retry policy.

Decision traceability, including the owner-approved 10-minute password-reset TTL and the C1-C12 approvals, is reconciled in [phase-2-user-experience-decision-register.md](phase-2-user-experience-decision-register.md) Section 7.

The approved Group 6 `outboxEvents` schema has no dedicated delivery columns. Implementation reuses:

- `payload.delivery` for idempotency key, template id/version, recipient kind, provider message IDs, per-recipient checkpoints, suppression/conflict classification, phase (`preparing`/`delivering`/`accepted`/`suppressed`/`ambiguous`/`failed`), ambiguity flag, and resolution fields.
- `lastError` prefixes: `PERMANENT_ERROR:`, `AMBIGUOUS_OUTCOME:`, `RETRY_EXHAUSTED:`, `TRANSIENT_ERROR:`.
- Existing `status: 'failed'` for terminal failures; `attempts` as fencing token and `updatedAt` as lease anchor.

No fields, indexes, statuses, event-type rules, or collections were changed. Delivery metadata stores identifiers only, never bodies or addresses.

## Operations, manual resolution, and limitations

Worker configuration is documented in `apps/server/.env.example` and validated by `env.ts`. The provider-neutral `EMAIL_HTTP_TIMEOUT_MS` setting (default 10,000 ms) is shared by synchronous auth email delivery and asynchronous notification delivery; there is no duplicate worker-specific HTTP timeout setting. The worker is a separate process (`npm run worker --workspace=@oibsip/api`), not auto-started by the API. It polls in bounded batches, renews leases, recovers expired claims, runs retention cleanup, logs safe stats, consumes `outbox-processing` jobs, and shuts down gracefully.

The BullMQ wrapper (`BullMqOutboxJobQueue`) is covered by direct unit tests that import and instantiate the real class while mocking only the BullMQ/Redis boundary: payload shape, malformed event ids/job data, job id and options (`attempts: 1`, removal on complete/fail), Redis unavailability, enqueue timeout, queue/worker error propagation, duplicate enqueue handoff, consumer startup/handler invocation, concurrent-start coalescing, startup-failure cleanup/retry, and shutdown/resource cleanup. Real BullMQ end-to-end handoff against live Redis is not covered by a dedicated integration test; real MongoDB claim/recovery behavior is covered by the integration suite. Redis/Memurai is required for actual BullMQ worker operation, but live Redis outbox handoff is not claimed as integration-verified.

**Manual resolution is internal only** via `markFailedOutboxEventResolved(eventId, resolvedAt)` in `outbox.repository.ts`; there is no admin API/UI. It supports only `status: 'failed'`, sets `payload.delivery.resolved/resolvedAt`, never retries, and makes the event eligible for retention deletion 90 days after resolution. Operators must verify provider evidence before marking ambiguous events resolved; unsupported states return `null`.

Outstanding operational prerequisites (not code blockers): Resend domain/DNS verification and production credentials remain unconfigured; real 30-day application log retention requires external infrastructure; C4 in-app notifications remain intentionally out of scope. Exactly-once external delivery is not claimed.

## Verification

See the final A-H closure report for exact commands and outcomes from this pass. Integration tests require a real MongoDB replica set, and the existing infrastructure/lifecycle integration tests require real Redis/Memurai; unavailable required services are reported as blocked rather than replaced with mocks. The outbox claim/recovery integration tests use real MongoDB, while `BullMqOutboxJobQueue` behavior is unit-tested with a mocked BullMQ/Redis boundary. Redis/Memurai is required for actual BullMQ worker operation, but there is no dedicated live-Redis BullMQ outbox end-to-end integration test, so live Redis handoff verification is not claimed.
