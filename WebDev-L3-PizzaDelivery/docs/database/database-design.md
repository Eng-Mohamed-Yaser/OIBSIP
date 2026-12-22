# Database Design
## Online Pizza Ordering System

| Document Property | Value |
|---|---|
| Project | Online Pizza Ordering System |
| Phase | Phase 2 — Database Design |
| Database | MongoDB |
| ODM | Mongoose |
| Backend | Node.js + Express + TypeScript |
| Status | All Groups 1–6 Approved |
| Version | 1.0 |

---

## 1. Overview

This document defines the database architecture and data modeling strategy for the Online Pizza Ordering System.

The system uses MongoDB as its primary database, with Mongoose as the Object Data Modeling (ODM) layer.

The database design supports:

- Customer and Admin account management.
- Product catalog and categories.
- Ready-made pizzas and custom pizza configurations.
- Versioned recipes and ingredient management.
- Persistent shopping carts.
- Order processing and payment attempts.
- Ingredient-level inventory management.
- Temporary inventory reservations.
- Real-time order tracking.
- Notifications and background processing.
- Payment webhook processing and reliable event delivery.

The design prioritizes data integrity, historical accuracy, concurrency safety, security, and maintainability.

## 2. Database Architecture Decisions

The following architectural decisions have been approved.

| Decision | Approved Approach |
|---|---|
| Database | MongoDB |
| ODM | Mongoose |
| Data modeling | Document-oriented |
| Recipe versioning | Versioned |
| Cart persistence | Persistent in MongoDB |
| Admin account model | Single Admin role for MVP |
| Inventory management | Recipe-based |
| Inventory reservation | Required before payment completion |
| Critical operations | MongoDB transactions |
| Background jobs | Redis + BullMQ |
| Event reliability | Transactional Outbox Pattern |

### 2.1 Recipe Versioning

Recipes use immutable versioned documents.

Whenever an administrator modifies a product recipe:

1. Create a new recipe document.
2. Increment the recipe version.
3. Preserve the previous version.
4. Update the product's `activeRecipeId`.
5. Continue using the previous version for historical orders.

Existing recipe documents must never be modified after activation.

### 2.2 Persistent Shopping Cart

Each authenticated customer has one active persistent cart.

Cart data is stored in MongoDB and remains available across sessions and devices.

Cart prices are not authoritative. The Backend recalculates all prices during checkout.

### 2.3 Admin Account Model

The MVP uses a single `admin` role.

Authorization is implemented through centralized permission policies rather than hardcoded role checks throughout the application.

The authorization design must allow additional roles to be introduced later without redesigning the database.

### 2.4 Approved Schema Decisions — All Groups

The following decisions are approved and are authoritative when resolving older wording elsewhere in this document.

**Group 1 — Identity & Access**
- User names are stored as `firstName` and `lastName`.
- Account status is `pending | active | suspended`; email verification is represented by `emailVerified`.
- Refresh sessions include `consumedAt`, `revocationReason`, and `cleanupAt`.
- Refresh-session TTL cleanup uses `cleanupAt`, not `expiresAt`, so expired/revoked session records remain available for the configured retention period.
- Refresh-token rotation and reuse detection are family-aware and transaction-safe.

**Group 2 — Catalog & Recipes**
- Products use `type: "ready_made" | "customizable"`; do not maintain a duplicate `type` (`ready_made` or `customizable`) field.
- Ingredient measurement units are `piece | gram | milliliter`.
- Ingredient add-on pricing is quantity-based through `pricing.unitQuantity`, `pricing.unit`, and `pricing.price`.
- Monetary values use integer EGP minor units consistently.
- Recipes are immutable versioned documents; each sellable product has one active recipe, and recipe activation updates `products.activeRecipeId` transactionally.

**Group 3 — Cart**
- Carts are persistent and authenticated-user-only, with one cart per user; guest carts are not supported.
- Each cart item preserves its own recipe version and customization.
- Customization supports removing base-recipe ingredients, adding ingredients, and replacing an ingredient by pairing a removed ingredient with an added selection.
- Customers select ingredient quantities within Backend-enforced bounds and pricing increments.
- Identical items are merged using canonical comparison of product, recipe version, customization, selected quantities/units, and replacement mapping. Any meaningful difference keeps items separate.
- Cart prices are Backend-calculated cache values only; checkout always recalculates authoritative prices.
- A cart `version` supports optimistic concurrency control.

**Approval status:** All six groups are approved as the implementation baseline. Their behavior must still be verified through automated and integration tests.

---

## 3. Collection Overview

The database consists of 14 primary collections.

| # | Collection | Responsibility |
|---:|---|---|
| 1 | `users` | Customer and Admin accounts |
| 2 | `refreshSessions` | Refresh token sessions and rotation |
| 3 | `categories` | Product categories |
| 4 | `products` | Ready-made and customizable pizzas |
| 5 | `ingredients` | Ingredient catalog and inventory balances |
| 6 | `recipes` | Versioned product recipes |
| 7 | `carts` | Persistent customer shopping carts |
| 8 | `orders` | Order records and historical snapshots |
| 9 | `payments` | Payment attempts and provider information |
| 10 | `inventoryReservations` | Temporary ingredient reservations |
| 11 | `inventoryTransactions` | Immutable inventory movement records |
| 12 | `webhookEvents` | External payment webhook records |
| 13 | `notifications` | Customer and Admin notifications |
| 14 | `outboxEvents` | Reliable asynchronous event processing |

## 4. Entity Relationships

The following diagram represents the logical relationships between the main collections.

```mermaid
erDiagram
    USERS ||--o{ REFRESH_SESSIONS : owns
    USERS ||--o| CARTS : has
    USERS ||--o{ ORDERS : places
    USERS ||--o{ NOTIFICATIONS : receives

    CATEGORIES ||--o{ PRODUCTS : classifies
    PRODUCTS ||--o{ RECIPES : has_versions
    INGREDIENTS ||--o{ RECIPES : used_in

    ORDERS ||--o{ PAYMENTS : has_attempts
    ORDERS ||--o{ INVENTORY_RESERVATIONS : reserves
    ORDERS ||--o{ INVENTORY_TRANSACTIONS : generates

    INVENTORY_RESERVATIONS ||--o{ INVENTORY_TRANSACTIONS : produces

    PAYMENTS ||--o{ WEBHOOK_EVENTS : receives
    ORDERS ||--o{ OUTBOX_EVENTS : generates
```

MongoDB does not enforce traditional foreign-key constraints.

All referenced document IDs must be validated by the Backend. Critical relationships must also be maintained through appropriate transactions.

## 5. Embedding and Referencing Strategy

The database follows a hybrid modeling strategy.

### 5.1 Embedding

Embed data when:

- It belongs to one parent document.
- It is commonly retrieved with its parent.
- It has a predictable size.
- It does not require an independent lifecycle.

Examples:

- User profile and preferences.
- Recipe ingredient requirements.
- Cart items and customization.
- Order items and historical snapshots.
- Reservation ingredient allocations.

### 5.2 Referencing

Use references when:

- The referenced entity is independently managed.
- It has its own lifecycle.
- It is shared across multiple documents.
- It requires independent indexing or querying.
- Embedding it would create duplication or unbounded document growth.

Examples:

- Users and refresh sessions.
- Products and categories.
- Products and recipes.
- Recipes and ingredients.
- Orders and payments.
- Ingredients and inventory transactions.

### 5.3 Collection Strategy

| Collection | Embedded Data | References |
|---|---|---|
| `users` | Profile, preferences, verification data | None |
| `refreshSessions` | Device/session metadata | `userId` |
| `categories` | Localized content | None |
| `products` | Localized content, flags, discount configuration | `categoryId`, `activeRecipeId` |
| `ingredients` | Inventory balances and metadata | None |
| `recipes` | Ingredient requirement lines | `productId`, ingredient IDs |
| `carts` | Cart items and customization | `userId`, product/recipe/ingredient IDs |
| `orders` | Items, pricing, address, status history, snapshots | `userId`, product/recipe IDs |
| `payments` | Payment provider metadata | `orderId`, `userId` |
| `inventoryReservations` | Ingredient allocation lines | `orderId`, `userId`, ingredient IDs |
| `inventoryTransactions` | Movement metadata | Ingredient, order, reservation IDs |
| `webhookEvents` | Provider payload and processing metadata | Payment/order IDs |
| `notifications` | Notification content and metadata | `userId` |
| `outboxEvents` | Event payload and processing metadata | Aggregate reference |

---

# 6. Collection Specifications

The following sections define the approved implementation baseline for all six groups. Runtime behavior and cross-collection invariants remain subject to automated validation.

All timestamps use BSON Date values in MongoDB. Examples use ISO 8601 strings for readability.

## 6.1 Users

**Collection:** `users`

**Purpose:** Store Customer and Admin account information.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Account identifier |
| `firstName` | String | Yes | First name |
| `lastName` | String | Yes | Last name |
| `email` | String | Yes | Normalized unique email |
| `passwordHash` | String | Yes | Secure password hash |
| `role` | String | Yes | `customer` or `admin` |
| `status` | String | Yes | `pending`, `active`, or `suspended` |
| `emailVerified` | Boolean | Yes | Email verification status |
| `emailVerificationTokenHash` | String | No | Hashed verification token |
| `emailVerificationExpiresAt` | Date | No | Verification expiration |
| `passwordResetTokenHash` | String | No | Hashed password reset token |
| `passwordResetExpiresAt` | Date | No | Reset expiration |
| `preferredLanguage` | String | Yes | `en` or `ar` |
| `preferredTheme` | String | Yes | `light` or `dark` |
| `lastLoginAt` | Date | No | Last successful login |
| `createdAt`, `updatedAt` | Date | Yes | Timestamps |

### Constraints

- Email must be unique and normalized to lowercase.
- Passwords must never be stored in plaintext.
- Public registration must always create a Customer account.
- Admin accounts must be provisioned through a protected administrative process.
- Email verification and password-reset tokens are stored only as hashes, expire, and are single-use.
- Suspended users cannot authenticate or refresh sessions.
- Password changes revoke all active refresh sessions for the user.

## 6.2 Refresh Sessions

**Collection:** `refreshSessions`

**Purpose:** Maintain refresh token sessions and support secure rotation and reuse detection.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Session identifier |
| `userId` | ObjectId | Yes | Account reference |
| `tokenHash` | String | Yes | Unique hashed refresh token |
| `familyId` | String | Yes | Rotation family identifier |
| `expiresAt` | Date | Yes | Token expiration; checked by application logic |
| `consumedAt` | Date | No | Token consumption timestamp |
| `revokedAt` | Date | No | Revocation timestamp |
| `revocationReason` | String | No | `rotated`, `logout`, `password_changed`, `admin_action`, `reuse_detected` |
| `replacedBySessionId` | ObjectId | No | Replacement session |
| `userAgent` | String | No | Client information |
| `ipAddress` | String | No | Session origin metadata |
| `createdAt` | Date | Yes | Creation timestamp |
| `lastUsedAt` | Date | No | Last successful use |
| `cleanupAt` | Date | No | Retention-based TTL cleanup timestamp |

### Constraints

- Store only hashed refresh tokens.
- `tokenHash` is unique; `familyId` groups the rotation chain.
- Rotation consumes the previous session and creates its replacement atomically.
- Reuse of a consumed token revokes the affected token family and records `reuse_detected`.
- Expired or revoked sessions must not be accepted.
- TTL cleanup uses `cleanupAt`, not `expiresAt`, to preserve records for the configured retention period.
- `cleanupAt` must be assigned according to a documented retention policy before enabling the TTL index.

## 6.3 Categories

**Collection:** `categories`

**Purpose:** Organize products into manageable catalog categories.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Category identifier |
| `name.en` | String | Yes | English name |
| `name.ar` | String | Yes | Arabic name |
| `description.en` | String | No | English description |
| `description.ar` | String | No | Arabic description |
| `slug` | String | Yes | Unique URL-friendly identifier |
| `imageUrl` | String | No | Category image |
| `isActive` | Boolean | Yes | Availability |
| `sortOrder` | Number | Yes | Display order |
| `createdAt` | Date | Yes | Creation timestamp |
| `updatedAt` | Date | Yes | Last update timestamp |

## 6.4 Products

**Collection:** `products`

**Purpose:** Store ready-made and customizable catalog products.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Product identifier |
| `categoryId` | ObjectId | Yes | Category reference |
| `name.en`, `name.ar` | String | Yes | Bilingual product name |
| `description.en`, `description.ar` | String | No | Localized descriptions |
| `slug` | String | Yes | Unique URL-friendly identifier |
| `basePrice` | Integer | Yes | Base price in EGP minor units |
| `currency` | String | Yes | `EGP` |
| `imageUrls` | Array | Yes | Product images |
| `flags` | Object | Yes | `new`, `discount`, `special`, `other` |
| `discount` | Object | No | Independent discount configuration |
| `type` | String | Yes | `ready_made` or `customizable` |
| `isAvailable` | Boolean | Yes | Product availability |
| `activeRecipeId` | ObjectId | Yes | Active recipe reference |
| `createdAt`, `updatedAt` | Date | Yes | Timestamps |

`type` replaces the earlier `isCustomizable` proposal. Do not keep both fields.

> **Internal bootstrap note (Recipe Management & Activation, 2026-12-22):** In persistence, `activeRecipeId` is omitted only transiently for the incomplete product created inside the uncommitted product-bootstrap transaction. Every committed/completed product has `activeRecipeId` set and referencing its active recipe; public and admin Catalog read/update/deactivate paths expose or operate on completed products only. No new product status field is introduced and the approved schema/indexes are unchanged.

### Product Flags

```json
{
  "flags": {
    "new": false,
    "discount": false,
    "special": false,
    "other": false
  }
}
```

Flags are classifications for presentation and filtering. They do not determine the actual product price.

### Discount Configuration

```json
{
  "discount": {
    "type": "percentage",
    "value": 15,
    "startsAt": "2026-12-22T00:00:00Z",
    "endsAt": "2026-12-31T23:59:59Z",
    "isActive": true
  }
}
```

Supported discount types are `percentage` and `fixed`. Percentage values are between 0 and 100. Fixed values use integer EGP minor units and must be lower than `basePrice`. The Backend validates dates and calculates the effective price. `flags.discount` is not a substitute for a valid discount configuration.

## 6.5 Ingredients

**Collection:** `ingredients`

**Purpose:** Maintain ingredient definitions, inventory balances, and quantity-based add-on pricing.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Ingredient identifier |
| `name.en`, `name.ar` | String | Yes | Bilingual ingredient name |
| `category` | String | Yes | `base`, `sauce`, `cheese`, `vegetable`, `meat` |
| `unit` | String | Yes | `piece`, `gram`, or `milliliter` |
| `stockQuantity` | Number | Yes | Physical stock |
| `reservedQuantity` | Number | Yes | Reserved stock |
| `lowStockThreshold` | Number | Yes | Alert threshold |
| `pricing.unitQuantity` | Number | Yes | Quantity covered by one pricing increment |
| `pricing.unit` | String | Yes | Must match ingredient unit |
| `pricing.price` | Integer | Yes | Price per increment in EGP minor units |
| `isAvailable` | Boolean | Yes | Ingredient availability |
| `createdAt`, `updatedAt` | Date | Yes | Timestamps |

### Inventory Calculation

```text
availableQuantity = stockQuantity - reservedQuantity
```

### Pricing Example

For an ingredient configured with `unitQuantity = 50`, `unit = "gram"`, and `price = 1000` minor units:

- 50 g costs 1000 minor units (10 EGP).
- 100 g costs 2000 minor units (20 EGP).
- 150 g costs 3000 minor units (30 EGP).

Formula:

```text
addOnPrice = (selectedQuantity / pricing.unitQuantity) * pricing.price
```

The current schema assumes the selected quantity is a positive multiple of `pricing.unitQuantity`. This increment rule must be confirmed as part of the detailed Pizza Builder validation rules before implementation. The pricing unit must match the ingredient's inventory/recipe unit; the Backend must reject invalid quantities rather than silently round.

### Constraints

- Quantities must never be negative.
- `reservedQuantity` must not exceed `stockQuantity`.
- Ingredient units must be consistent across recipes, customization, and inventory operations.
- Stock changes must be recorded in `inventoryTransactions`.
- Referenced ingredients are deactivated rather than physically deleted.

## 6.6 Recipes

**Collection:** `recipes`

**Purpose:** Store immutable versions of product recipes.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Recipe identifier |
| `productId` | ObjectId | Yes | Product reference |
| `version` | Integer | Yes | Positive version number |
| `ingredients` | Array | Yes | Required ingredient lines |
| `isActive` | Boolean | Yes | Active version indicator |
| `createdBy` | ObjectId | Yes | Admin reference |
| `createdAt`, `updatedAt` | Date | Yes | Timestamps |

Each embedded ingredient line contains `ingredientId`, positive `quantity`, and `unit`. The unit must match the referenced ingredient.

### Constraints

- Recipe versions are unique per product.
- Existing recipe versions are immutable; changes create a new document.
- Only one recipe version may be active per product.
- Recipe ingredient quantities must be positive and units must match ingredient configuration.
- Duplicate ingredient IDs within a recipe must be consolidated.
- Activation and the corresponding `products.activeRecipeId` update occur in one MongoDB transaction.
- Product creation bootstraps the product, initial Recipe v1, and activation in one MongoDB transaction; failure rolls back all three writes, and the product is not publicly visible before commit.
- Both ready-made and customizable sellable products require an active recipe.
- Customer customization never mutates the base recipe.

## 6.7 Carts

**Collection:** `carts`

**Purpose:** Store persistent shopping carts for authenticated customers.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Cart identifier |
| `userId` | ObjectId | Yes | Unique customer reference |
| `items` | Array | Yes | Embedded cart items |
| `currency` | String | Yes | `EGP` |
| `version` | Integer | Yes | Optimistic concurrency version |
| `createdAt`, `updatedAt` | Date | Yes | Timestamps |

### Cart Item

Each item contains:
- `_id`, `productId`, `productType`, `recipeId`, and `recipeVersion`.
- Positive integer `quantity`.
- Optional `customization`.
- Backend-calculated cached `unitPrice` and `lineTotal` in integer EGP minor units.
- `addedAt` and `updatedAt`.

### Customization Structure

```json
{
  "removedIngredientIds": ["ObjectId"],
  "addedIngredients": [
    {
      "ingredientId": "ObjectId",
      "quantity": 100,
      "unit": "gram",
      "pricingSnapshot": {
        "unitQuantity": 50,
        "unit": "gram",
        "price": 1000
      },
      "additionalPrice": 2000,
      "replacesIngredientId": "ObjectId"
    }
  ]
}
```

`removedIngredientIds` identifies base-recipe ingredients omitted by the customer. `addedIngredients` represents extra or replacement ingredients. A replacement pairs an added selection with a removed base ingredient through `replacesIngredientId`.

### Constraints

- One persistent cart per authenticated customer; guest carts are not supported.
- Every cart item retains independent customization.
- Customization supports Replace / Remove / Add.
- Customer-selected ingredient quantities must satisfy Backend-enforced bounds and pricing increments.
- Ready-made products cannot contain custom selections.
- A replacement must reference an ingredient in the base recipe and must also appear in `removedIngredientIds`.
- Cart operations do not reserve inventory.
- Backend recalculates all prices at checkout; cached cart prices are never authoritative.
- If the checkout quote changes, the customer must confirm the updated amount before order creation.
- Identical items merge using canonical comparison of product, recipe version, removed/added ingredients, quantities, units, and replacement mapping. Any meaningful difference keeps items separate.
- Increment `version` on every successful mutation and use optimistic concurrency to prevent lost updates.

## 6.8 Orders

**Collection:** `orders`

**Purpose:** Store completed checkout requests and historical order records.

Orders are the authoritative record of what a customer purchased.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Order identifier |
| `orderNumber` | String | Yes | Human-readable unique order number |
| `userId` | ObjectId | Yes | Customer reference |
| `items` | Array | Yes | Immutable order item snapshots |
| `pricing` | Object | Yes | Pricing breakdown |
| `deliveryAddress` | Object | Yes | Address snapshot |
| `status` | String | Yes | Order status |
| `paymentStatus` | String | Yes | Payment status |
| `statusHistory` | Array | Yes | Status transition history |
| `createdAt` | Date | Yes | Creation timestamp |
| `updatedAt` | Date | Yes | Last update |

### Order Item Snapshot

Each order item should preserve:

- Product ID.
- Product name in supported languages.
- Recipe ID and version.
- Selected customization.
- Ingredient names and quantities.
- Unit price.
- Quantity.
- Line total.

### Pricing Snapshot

```json
{
  "subtotal": 500,
  "discount": 0,
  "deliveryFee": 30,
  "total": 530,
  "currency": "EGP"
}
```

All monetary values must use a consistent precision strategy. The application must avoid floating-point rounding errors in financial calculations.

### Delivery Address Snapshot

The address is embedded to preserve the details used during checkout.

```json
{
  "recipientName": "Customer Name",
  "phone": "01000000000",
  "addressLine": "Example street",
  "city": "Assiut",
  "additionalInstructions": ""
}
```

### Order Statuses

```text
order_received
in_kitchen
sent_to_delivery
delivered
cancelled
```

`delivered` is supported as the final delivery state.

### Payment Statuses

```text
pending
processing
paid
failed
refunded
```

### Constraints

- Order snapshots must not change when catalog records change.
- Customers can only access their own orders.
- Order status transitions must follow valid business rules.
- Payment status must be updated only through trusted Backend workflows.
- An order must not be marked paid based solely on a Frontend request.

## 6.9 Payments

**Collection:** `payments`

**Purpose:** Store payment attempts independently from orders.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Payment identifier |
| `orderId` | ObjectId | Yes | Order reference |
| `userId` | ObjectId | Yes | Customer reference |
| `provider` | String | Yes | Payment provider |
| `providerOrderId` | String | No | Provider order identifier |
| `providerPaymentId` | String | No | Provider payment identifier |
| `amount` | Number | Yes | Payment amount |
| `currency` | String | Yes | Currency code |
| `status` | String | Yes | Payment status |
| `idempotencyKey` | String | Yes | Duplicate prevention key |
| `signatureVerified` | Boolean | No | Signature verification result |
| `createdAt` | Date | Yes | Creation timestamp |
| `updatedAt` | Date | Yes | Last update |

### Payment Statuses

```text
created
pending
authorized
captured
failed
cancelled
refunded
```

### Constraints

- One order may have multiple payment attempts.
- Each provider payment identifier must be unique when present.
- Payment signatures must be verified on the Backend.
- Duplicate payment callbacks must not cause duplicate state transitions.
- Failed attempts must remain available for auditing.

## 6.10 Inventory Reservations

**Collection:** `inventoryReservations`

**Purpose:** Temporarily reserve ingredients during checkout and payment processing.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Reservation identifier |
| `orderId` | ObjectId | Yes | Order reference |
| `userId` | ObjectId | Yes | Customer reference |
| `items` | Array | Yes | Ingredient allocations |
| `status` | String | Yes | Reservation state |
| `expiresAt` | Date | Yes | Expiration timestamp |
| `committedAt` | Date | No | Successful commitment |
| `releasedAt` | Date | No | Release timestamp |
| `createdAt` | Date | Yes | Creation timestamp |

### Reservation Item

```json
{
  "ingredientId": "ObjectId",
  "quantity": 300,
  "unit": "gram"
}
```

### Reservation Statuses

```text
active
committed
released
expired
```

### Constraints

- Reservation quantities must be positive.
- Reservations must expire after a configured payment window.
- A reservation can only be committed or released once.
- Expiration processing must be idempotent.
- Reservation creation and ingredient balance updates must occur atomically.

## 6.11 Inventory Transactions

**Collection:** `inventoryTransactions`

**Purpose:** Maintain an auditable record of inventory movements.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Transaction identifier |
| `ingredientId` | ObjectId | Yes | Ingredient reference |
| `type` | String | Yes | Movement type |
| `quantity` | Number | Yes | Movement quantity |
| `unit` | String | Yes | Measurement unit |
| `orderId` | ObjectId | No | Related order |
| `reservationId` | ObjectId | No | Related reservation |
| `performedBy` | ObjectId | No | Admin or system actor |
| `idempotencyKey` | String | No | Duplicate prevention |
| `notes` | String | No | Additional context |
| `createdAt` | Date | Yes | Transaction timestamp |

### Transaction Types

```text
stock_in
manual_adjustment
reservation
reservation_release
sale
correction
```

### Constraints

- Inventory transactions are immutable.
- Every physical stock change must have a corresponding transaction record.
- Reservation and reservation-release movements must be distinguishable from physical stock movements.
- Duplicate sale transactions must be prevented through idempotency.

## 6.12 Webhook Events

**Collection:** `webhookEvents`

**Purpose:** Store external payment webhook events and their processing state.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Event identifier |
| `provider` | String | Yes | Provider name |
| `providerEventId` | String | Yes | External event identifier |
| `eventType` | String | Yes | Event type |
| `paymentId` | ObjectId | No | Internal payment reference |
| `orderId` | ObjectId | No | Internal order reference |
| `payload` | Object | Yes | Provider event payload |
| `signatureVerified` | Boolean | Yes | Verification result |
| `processingStatus` | String | Yes | Processing state |
| `processedAt` | Date | No | Processing timestamp |
| `createdAt` | Date | Yes | Receipt timestamp |

### Processing Statuses

```text
received
processing
processed
failed
ignored
```

### Constraints

- Provider event identifiers must be unique per provider.
- Verify webhook signatures before trusting event content.
- Store processing results for auditing.
- Duplicate events must not repeat business operations.
- Untrusted payload data must never directly update payment or order state.

## 6.13 Notifications

**Collection:** `notifications`

**Purpose:** Store persistent application notifications.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Notification identifier |
| `userId` | ObjectId | Yes | Recipient reference |
| `type` | String | Yes | Notification type |
| `title.en` | String | Yes | English title |
| `title.ar` | String | Yes | Arabic title |
| `message.en` | String | Yes | English message |
| `message.ar` | String | Yes | Arabic message |
| `data` | Object | No | Related resource metadata |
| `isRead` | Boolean | Yes | Read state |
| `readAt` | Date | No | Read timestamp |
| `createdAt` | Date | Yes | Creation timestamp |

Notifications may be triggered by order status changes, payment events, and inventory alerts.

## 6.14 Outbox Events

**Collection:** `outboxEvents`

**Purpose:** Guarantee reliable asynchronous event processing.

| Field | Type | Required | Description |
|---|---|---:|---|
| `_id` | ObjectId | Yes | Event identifier |
| `eventType` | String | Yes | Event name |
| `aggregateType` | String | Yes | Related entity type |
| `aggregateId` | ObjectId | Yes | Related entity identifier |
| `payload` | Object | Yes | Event data |
| `status` | String | Yes | Processing status |
| `attempts` | Number | Yes | Processing attempts |
| `maxAttempts` | Number | Yes | Maximum attempts |
| `nextAttemptAt` | Date | No | Retry scheduling |
| `processedAt` | Date | No | Completion timestamp |
| `lastError` | String | No | Last processing error |
| `createdAt` | Date | Yes | Creation timestamp |

### Event Statuses

```text
pending
processing
processed
failed
```

### Constraints

- Outbox records must be created in the same MongoDB transaction as the business operation they represent.
- Workers must process events idempotently.
- Failed events must support controlled retries.
- Exhausted events must remain observable for operational investigation.

---

# 7. Indexing Strategy

Indexes must support common application queries and enforce critical uniqueness constraints.

The following is the proposed index plan.

| Collection | Index | Type | Purpose |
|---|---|---|---|
| `users` | `{ email: 1 }` | Unique | Account lookup |
| `users` | `{ role: 1, status: 1 }` | Compound | Admin/customer filtering |
| `refreshSessions` | `{ userId: 1 }` | Normal | User sessions |
| `refreshSessions` | `{ tokenHash: 1 }` | Unique | Token lookup |
| `refreshSessions` | `{ expiresAt: 1 }` | Normal | Expiration queries (application-enforced) |
| `refreshSessions` | `{ cleanupAt: 1 }` | TTL | Retention-based session cleanup |
| `categories` | `{ slug: 1 }` | Unique | Category lookup |
| `categories` | `{ isActive: 1, sortOrder: 1 }` | Compound | Catalog ordering |
| `products` | `{ categoryId: 1, isAvailable: 1 }` | Compound | Product listing |
| `products` | `{ type: 1, isAvailable: 1 }` | Compound | Ready-made/customizable listing |
| `products` | `{ activeRecipeId: 1 }` | Normal | Active recipe lookup |
| `ingredients` | `{ category: 1, isAvailable: 1 }` | Compound | Customization options |
| `recipes` | `{ productId: 1, version: 1 }` | Unique | Recipe version integrity |
| `recipes` | `{ productId: 1, isActive: 1 }` | Unique partial (`isActive: true`) | One active recipe per product |
| `carts` | `{ userId: 1 }` | Unique | One cart per customer |
| `carts` | `{ updatedAt: -1 }` | Normal | Recently updated carts |
| `orders` | `{ orderNumber: 1 }` | Unique | Public order lookup |
| `orders` | `{ userId: 1, createdAt: -1 }` | Compound | Customer order history |
| `orders` | `{ status: 1, createdAt: 1 }` | Compound | Admin order management |
| `payments` | `{ orderId: 1, createdAt: -1 }` | Compound | Payment attempts |
| `payments` | `{ providerPaymentId: 1 }` | Unique, partial | Provider payment lookup |
| `payments` | `{ idempotencyKey: 1 }` | Unique | Duplicate prevention |
| `inventoryReservations` | `{ orderId: 1 }` | Unique | Order reservation |
| `inventoryReservations` | `{ status: 1, expiresAt: 1 }` | Compound | Expiration worker |
| `inventoryTransactions` | `{ ingredientId: 1, createdAt: -1 }` | Compound | Inventory history |
| `inventoryTransactions` | `{ idempotencyKey: 1 }` | Unique, partial | Duplicate stock movements |
| `webhookEvents` | `{ provider: 1, providerEventId: 1 }` | Unique | Webhook idempotency |
| `notifications` | `{ userId: 1, isRead: 1, createdAt: -1 }` | Compound | Notification listing |
| `outboxEvents` | `{ status: 1, nextAttemptAt: 1, createdAt: 1 }` | Compound | Event worker polling |

### Index Implementation Notes

1. Unique indexes must be created and verified before production deployment.
2. Optional identifiers require partial unique indexes where appropriate.
3. TTL indexes must only be used for data that is safe to delete automatically.
4. TTL cleanup is asynchronous and must not be used as the mechanism for enforcing token expiration or reservation expiration.
5. Inventory reservations must be explicitly released by a worker; TTL deletion alone is not sufficient.
6. Outbox events and inventory transactions must not be automatically deleted before their retention requirements are met.

---

# 8. Transaction and Consistency Workflows

MongoDB transactions are required for operations that modify multiple documents and must succeed or fail together.

Production MongoDB must run as a replica set or sharded cluster.

## 8.1 Checkout and Inventory Reservation

1. Authenticate the customer.
2. Load the cart.
3. Validate product availability.
4. Load the applicable recipes.
5. Validate customization selections.
6. Calculate authoritative prices.
7. Calculate required ingredient quantities.
8. Start a MongoDB transaction.
9. Atomically reserve the required ingredient quantities.
10. Create the order with immutable snapshots.
11. Create the inventory reservation.
12. Create the initial payment attempt.
13. Commit the transaction.
14. Initiate payment with the payment provider.

If any operation fails before commit, the transaction must be aborted.

## 8.2 Successful Payment

After receiving a valid payment confirmation:

1. Verify the payment signature.
2. Verify the provider payment and amount.
3. Identify the matching internal payment and order.
4. Start a MongoDB transaction.
5. Check whether the payment event has already been processed.
6. Verify that the reservation is still active.
7. Deduct the reserved quantities from physical stock.
8. Release the corresponding reserved quantities.
9. Mark the reservation as committed.
10. Update the payment status.
11. Update the order payment status.
12. Create inventory transaction records.
13. Create an outbox event.
14. Commit the transaction.

The entire operation must be idempotent.

## 8.3 Failed or Expired Payment

1. Identify the affected payment and order.
2. Verify the current reservation state.
3. Start a MongoDB transaction.
4. Release reserved ingredient quantities.
5. Mark the reservation as released or expired.
6. Update the relevant payment and order state.
7. Create an outbox event if required.
8. Commit the transaction.

A reservation must never be released twice.

## 8.4 Reliable Background Processing

The Outbox Pattern connects MongoDB business transactions with Redis/BullMQ processing.

```mermaid
flowchart TD
    A[Business Operation] --> B[MongoDB Transaction]
    B --> C[Update Business Documents]
    B --> D[Create Outbox Event]
    C --> E[Commit Transaction]
    D --> E
    E --> F[Outbox Worker]
    F --> G[Publish BullMQ Job]
    G --> H[Background Processor]
    H --> I[Email / Notifications / Socket.IO]
    H --> J[Update Event Status]
```

Redis/BullMQ is responsible for job execution, retries, and scheduling.

MongoDB remains the durable source of truth for business data and pending outbox events.

---

# 9. Inventory Business Rules

The inventory system must follow these rules.

### 9.1 Quantity Calculation

```text
availableQuantity = stockQuantity - reservedQuantity
```

### 9.2 Reservation

A reservation decreases available stock without physically deducting stock.

```text
reservedQuantity += requestedQuantity
```

This update must be conditional and atomic.

### 9.3 Successful Payment

```text
stockQuantity -= reservedQuantityForOrder
reservedQuantity -= reservedQuantityForOrder
```

The quantities above are the reservation's allocated amounts, not the ingredient's entire reserved balance.

### 9.4 Failed Payment

```text
reservedQuantity -= reservedQuantityForOrder
```

Physical stock remains unchanged.

### 9.5 Stock Adjustment

Manual stock adjustments must:

- Be performed by an authorized Admin.
- Validate the requested quantity.
- Preserve non-negative available inventory.
- Create an immutable inventory transaction.
- Record the responsible actor.

---

# 10. Data Integrity and Validation

All collections must use explicit Mongoose schemas and validation rules.

### General Rules

- Use ObjectId references consistently.
- Require timestamps on business documents.
- Normalize emails and unique identifiers.
- Validate enums at the schema and application levels.
- Validate nested objects and arrays.
- Reject invalid numeric values.
- Enforce non-negative inventory quantities.
- Validate ownership before accessing customer resources.
- Use atomic updates for concurrency-sensitive operations.

### Financial Data

Monetary calculations must use a consistent precision strategy.

Recommended approaches include integer minor units or a suitable decimal representation.

Do not rely on unrestricted JavaScript floating-point arithmetic for financial calculations.

### Historical Data

Orders and inventory transactions are historical records.

Their critical snapshots and ledger entries must not be silently overwritten.

---

# 11. Security Requirements

Database design and data access must follow secure development practices.

1. Never store plaintext passwords or refresh tokens.
2. Restrict access to sensitive account fields.
3. Never trust Frontend-provided prices, roles, permissions, or ownership.
4. Prevent mass assignment by validating allowed fields.
5. Use Mongoose query validation and strict input validation.
6. Prevent NoSQL injection through controlled query construction.
7. Enforce ownership checks on customer resources.
8. Protect administrative operations with centralized authorization policies.
9. Verify payment signatures on the Backend.
10. Make payment, webhook, and inventory workflows idempotent.
11. Apply appropriate database credentials and least-privilege access.
12. Protect production database connections and secrets.

---

# 12. Data Retention and Cleanup

Data must be retained according to its business and security requirements.

| Data | Retention Strategy |
|---|---|
| Users | Retained according to account and legal requirements |
| Refresh sessions | Expired/revoked session cleanup |
| Products and categories | Deactivate instead of deleting referenced records |
| Recipes | Preserve historical versions |
| Carts | Retain while active; define an inactivity cleanup policy |
| Orders | Preserve according to business and legal requirements |
| Payments | Preserve payment audit records |
| Inventory reservations | Release expired reservations; retain required history |
| Inventory transactions | Immutable audit history |
| Webhook events | Retain for payment audit and reconciliation |
| Notifications | Apply a configurable retention policy |
| Outbox events | Retain processed and failed records according to operational policy |

TTL indexes may be used for appropriate temporary records, but they must not replace application-level expiration and cleanup workflows.

---

# 13. Database Deployment Requirements

### Development

- Local MongoDB replica set.
- Seed data for development and testing.
- Separate environment configuration.

### Production

- MongoDB replica set or supported sharded deployment.
- Authentication enabled.
- TLS for database connections.
- Restricted network access.
- Automated backups.
- Tested restoration procedures.
- Monitoring for storage, query performance, and replication.
- Index creation and verification before release.

### Important

MongoDB transactions are a core requirement of this architecture. A standalone MongoDB deployment is not sufficient.

---

# 14. Future Considerations

The following are intentionally outside the current MVP database scope:

- Multiple Admin roles and granular organizational permissions.
- Coupons and promotional campaigns.
- Favorites and saved products.
- Multiple saved delivery addresses.
- Advanced analytics and reporting.
- Multiple branches and branch-specific inventory.
- Advanced product variants and pricing rules.

The current design should avoid decisions that prevent these capabilities from being added later.

---

# 15. Phase 2 Acceptance Criteria

Phase 2 is considered complete when:

- [x] All six group schemas are approved.
- [x] Groups 4–6 schemas are approved.
- [x] Relationships and references are clearly defined.
- [x] Embedding decisions are documented.
- [x] Recipe versioning is supported.
- [x] Persistent carts are supported.
- [x] Order snapshots preserve historical information.
- [x] Payment attempts are independently recorded.
- [x] Inventory reservations prevent overselling.
- [x] Inventory transactions provide an auditable ledger.
- [x] Critical workflows use MongoDB transactions.
- [x] Idempotency is defined for payments and inventory operations.
- [x] Required indexes are documented.
- [x] Validation and security constraints are documented.
- [x] Outbox processing is defined.
- [x] Production deployment requirements are documented.

---

# 16. Official Technical References

- MongoDB Data Modeling: https://www.mongodb.com/docs/manual/data-modeling/
- MongoDB Transactions: https://www.mongodb.com/docs/manual/core/transactions/
- MongoDB Indexes: https://www.mongodb.com/docs/manual/indexes/
- MongoDB TTL Indexes: https://www.mongodb.com/docs/manual/core/index-ttl/
- Mongoose Documentation: https://mongoosejs.com/docs/
- Mongoose Transactions: https://mongoosejs.com/docs/transactions.html
- BullMQ Documentation: https://docs.bullmq.io/

---

## Document Status

**Phase:** Phase 2 — Database Design

**Status:** All six groups approved. Phase 2 is complete.

This document is the database design reference for the Online Pizza Ordering System. Backend implementation must follow the approved schema definitions, consistency rules, and transaction workflows documented here.