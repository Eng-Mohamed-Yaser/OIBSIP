# Outbox Processing Foundation

Date: 2026-12-23. Branch: `development`. Status: **Implemented; superseded the earlier policy-neutral foundation.** The approved C1-C12 notification implementation and operational behavior are documented in [notifications-email-integration.md](notifications-email-integration.md). Historical discovery/traceability is preserved in [phase-2-user-experience-decision-register.md](phase-2-user-experience-decision-register.md).

The approved Group 6 `outboxEvents` schema (`docs/database/database-schema.md` §15) is unchanged: no fields, indexes, statuses, event types, validation rules, or collections were added or altered. Delivery metadata is stored under the existing `payload` field (`payload.delivery`) and terminal failure classes use `lastError` prefixes, so no schema change was required.

## Durable flow

`Business operation → MongoDB transaction with Outbox insert → Outbox Worker discovers due pending events → BullMQ outbox-processing job (event id only) → Background Processor claims atomically in MongoDB → Email/notifications → outbox state update`

- MongoDB `outboxEvents` remains the durable source of truth. A Redis/BullMQ outage only prevents enqueue; due events stay `pending` and are reconstructed on later polls.
- BullMQ jobs carry only `eventId`, use `attempts: 1`, and are removed on completion/failure so C6 remains the single retry/backoff policy.
- The processor consolidates all notification work across workers via MongoDB claim/renew/fencing and duplicate conflict checks.

## Repository primitives (`outbox.repository.ts`)

| Operation | Behavior |
| --- | --- |
| `findDuePendingEvents(now?, limit?, session?)` | Read-only retrieval of due `pending` events using `{ status: 1, nextAttemptAt: 1, createdAt: 1 }`. |
| `claimOutboxEvent(eventId, now?, session?)` | Atomic conditional update: due pending event only; sets `processing`, increments `attempts` (fencing token), sets lease anchor `updatedAt`. |
| `renewOutboxClaim(claim, now?, session?)` | Extends only the current `processing` claim when `attempts` matches. |
| `updateOutboxDeliveryMetadata(claim, delivery, now?, session?)` | Persists `payload.delivery` only for the current claim. |
| `completeOutboxEvent(claim, processedAt?, session?)` | `processing -> processed` only for the current claim; terminal states cannot reopen. |
| `scheduleOutboxRetry(claim, input, session?)` | Returns the current claim to `pending` with `nextAttemptAt`/safe error without incrementing `attempts` again. |
| `failOutboxEvent(claim, input, session?)` | Terminally fails the current claim. |
| `recoverExpiredClaims({ now, leaseDurationMs, limit?, random? }, session?)` | Recovers expired claims with precedence: persisted suppressed -> processed bookkeeping; persisted failed -> terminal failed preserving permanent metadata; delivering/ambiguous -> accepted evidence check -> final-attempt exhaustion -> retryable pending with C6 delay (1m/5m/15m/60m + up to 20% jitter). Fencing observations prevent overwriting renewed claims. |
| `findConflictingDeliveryEvent(eventId, idempotencyKey)` | Durable duplicate coordination: terminal/processed/failed rows suppress duplicates first; among active rows, canonical `{ createdAt, _id }` order elects the earlier row as sender, including when the later row is processed first. |
| `deleteExpiredOutboxEvents(now, options?)` | Deletes processed events after 90 days, and failed events only after manual resolution plus 90 days. Unresolved/ambiguous failures and active claims are never deleted. |
| `getOutboxOperationalStats(now?)` | Returns safe status counts, total, unresolved ambiguous failed count, and oldest pending age. |
| `markFailedOutboxEventResolved(eventId, resolvedAt?, session?)` | Internal operator-only resolution marker (`status: 'failed'` only); sets `payload.delivery.resolved/resolvedAt`. It never retries or changes terminal state. |

## Recovery and ambiguity guarantees

- A persisted `phase: 'suppressed'` claim completes as `processed` bookkeeping, preserving suppression reason/duplicate-conflict/recipient metadata; it is never resent and respects claim fencing and idempotent repeated recovery.
- A persisted `phase: 'failed'` claim is terminalized as `failed`, preserving permanent-failure classification/error metadata (or adding a `PERMANENT_ERROR:` marker when absent); it is never converted to ordinary `RETRY_EXHAUSTED`, retried, or overwritten by a stale worker.
- A provider-delivery (`phase: 'delivering'`) or already ambiguous claim is always recovered to distinguishable `failed` / `AMBIGUOUS_OUTCOME` manual review, including at `maxAttempts`; it is never auto-resent.
- `phase: 'accepted'` recovery completes only with complete durable evidence (`providerMessageId` plus non-empty `recipientDeliveries` whose entries contain recipient id, idempotency key, and provider message id); incomplete accepted metadata becomes manual-review `AMBIGUOUS_OUTCOME`.
- Ordinary expired claims schedule the next approved retry delay without resetting `attempts` and without immediate retry loops. Every recovery/retry path receives the worker's injected `random` function so deterministic tests do not rely on uncontrolled randomness.
- Multi-recipient sends remain `delivering` until the final accepted checkpoint, so a crash between recipients recovers as ambiguous manual review rather than partial acceptance.
- Worker failure-state updates check repository return values; a rejected/null fencing result logs `claim_lost_on_failure_update` and never reports a success outcome or overwrites another worker's state.

## Manual resolution (internal only)

`markFailedOutboxEventResolved` is an internal repository function; there is **no admin API, UI, or HTTP endpoint** for resolution.

Exact invocation (from trusted operator tooling using the repository module):

```ts
await markFailedOutboxEventResolved(eventId, resolvedAt)
```

Supported state: only an event with `status: 'failed'`. The operator determines the resolution from provider evidence and external delivery records; the call records `payload.delivery.resolved = true` and `resolvedAt` and makes the event eligible for 90-day retention deletion. It is not an automatic retry and must not be invoked for an ambiguous event until the operator has verified whether delivery occurred. Recording a resolution requires operator confirmation and must never be exposed to untrusted callers.

## Explicit limitations / remaining operational work

- C4 in-app notification persistence/APIs remain intentionally out of scope (email only).
- Resend domain/DNS verification and production credentials are operational prerequisites and remain outstanding; tests inject fake transports and never send external email.
- The 30-day application log retention requirement cannot be enforced by application code alone; it requires external log infrastructure/retention configuration. Current logging stores only counts/ages/safe codes and excludes bodies, full recipients, secrets, and tokens.
- Integration tests require a real MongoDB replica set, and the existing infrastructure/lifecycle integration tests require real Redis/Memurai. The outbox claim/recovery integration tests exercise real MongoDB only. The BullMQ wrapper is covered by direct unit tests that mock the BullMQ/Redis boundary; Redis/Memurai is required for actual BullMQ worker operation, but no dedicated live-Redis BullMQ outbox end-to-end integration test exists, so live Redis handoff is not claimed as integration-verified. Unavailable required services are reported as blocked, never mock-passed.

## Verification

See the final verification table in [notifications-email-integration.md](notifications-email-integration.md) for executed commands and actual outcomes from the current pass.
