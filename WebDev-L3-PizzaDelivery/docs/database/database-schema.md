# Pizza Ordering System — Database Schema Design

**Phase:** 2.3 — Mongoose Schemas & TypeScript Models  
**Database:** MongoDB  
**ODM:** Mongoose  
**Language:** TypeScript  
**Status:** All Groups 1–6 Approved

---

## 1. Global Schema Conventions

> **Approval boundary:** All six groups (Identity & Access, Catalog & Recipes, Cart, Orders & Payments, Inventory Operations, and Infrastructure) are approved for implementation. Their schemas below form the current implementation baseline and remain subject to validation through automated tests and integration behavior.


### 1.1 Naming

- Collection names: plural, camelCase.
- Model names: singular, PascalCase.
- Field names: camelCase.
- MongoDB identifiers: `ObjectId`.
- Dates: BSON Date.
- Monetary values: integer EGP minor units (piastres), not floating-point numbers. All product, discount, ingredient add-on, cart, order, and payment amounts must use the same convention; convert to provider-required major-unit decimal strings only at the Razorpay integration boundary.
- Quantities: use a consistent precision appropriate to the ingredient unit.

### 1.2 Common fields

All business documents use:

| Field | Type | Required |
|---|---|---|
| `_id` | ObjectId | Yes |
| `createdAt` | Date | Yes |
| `updatedAt` | Date | Yes |

Mongoose timestamps should generate `createdAt` and `updatedAt`.

### 1.3 Shared enums

```ts
type UserRole = "customer" | "admin";

type AccountStatus = "pending" | "active" | "suspended";

type Language = "en" | "ar";

type Theme = "light" | "dark";

type IngredientCategory =
  | "base"
  | "sauce"
  | "cheese"
  | "vegetable"
  | "meat";

type OrderStatus =
  | "order_received"
  | "in_kitchen"
  | "sent_to_delivery"
  | "delivered"
  | "cancelled";

// Payment lifecycle values remain proposed until Group 4 approval.
type PaymentStatus =
  | "created"
  | "pending"
  | "authorized"
  | "captured"
  | "failed"
  | "cancelled"
  | "refunded";

type ReservationStatus =
  | "active"
  | "committed"
  | "released"
  | "expired";

type NotificationStatus =
  | "unread"
  | "read";

type OutboxStatus =
  | "pending"
  | "processing"
  | "processed"
  | "failed";
```

`delivered` is included as a useful order lifecycle state. Cancellation and refunds require separate business rules and must not be treated as ordinary status changes.

---

## 2. Users

**Collection:** `users`  
**Model:** `User`  
**Approval status:** Approved — Group 1

```ts
interface User {
  _id: Types.ObjectId;

  firstName: string;
  lastName: string;
  email: string; // normalized lowercase
  passwordHash: string;

  role: "customer" | "admin";
  status: "pending" | "active" | "suspended";

  emailVerified: boolean;
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: Date;

  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;

  preferredLanguage: "en" | "ar";
  preferredTheme: "light" | "dark";

  lastLoginAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation and business rules

- `firstName` and `lastName` are required and validated after trimming.
- `email` is required, normalized to lowercase, and protected by a unique index.
- `passwordHash` is required; plaintext passwords must never be persisted.
- Public registration must always assign `role: "customer"`.
- Admin accounts must be provisioned through a protected process; public registration must never accept or honor a requested admin role.
- `status` defaults to `pending`; email verification is required before activation.
- `emailVerified` defaults to `false`; verification tokens are stored only as hashes and must expire and be single-use.
- Suspended users cannot authenticate or refresh sessions.
- Password-reset tokens are hashed, expiring, and single-use.
- A successful password change/reset revokes all active refresh sessions for that user.
- Use a modern password-hashing algorithm such as Argon2id with parameters reviewed for the deployment environment.

### Indexes

- Unique: `{ email: 1 }`.
- Query support: `{ role: 1, status: 1 }`.
- Partial indexes for non-null verification and password-reset token hashes where useful.

---

## 3. Refresh Sessions

**Collection:** `refreshSessions`  
**Model:** `RefreshSession`  
**Approval status:** Approved — Group 1

```ts
type RefreshSessionRevocationReason =
  | "rotated"
  | "logout"
  | "password_changed"
  | "admin_action"
  | "reuse_detected";

interface RefreshSession {
  _id: Types.ObjectId;
  userId: Types.ObjectId;

  tokenHash: string;
  familyId: string;

  expiresAt: Date;
  consumedAt?: Date;
  revokedAt?: Date;
  revocationReason?: RefreshSessionRevocationReason;

  replacedBySessionId?: Types.ObjectId;

  userAgent?: string;
  ipAddress?: string;

  createdAt: Date;
  lastUsedAt?: Date;
  cleanupAt?: Date;
}
```

### Validation and business rules

- `userId` is a required reference to `User`.
- Store only a cryptographic hash of the refresh token; never store the raw token.
- `tokenHash` is unique; `familyId` groups sessions belonging to one rotation chain.
- `expiresAt` is checked during every refresh operation.
- Rotation must atomically consume/revoke the old session and create its replacement, preserving `familyId` and setting `replacedBySessionId`.
- Reuse of a consumed token triggers revocation of the affected token family and records `reuse_detected`.
- `revocationReason` must use the enum above.
- `cleanupAt` is the retention/TTL cleanup field. Do not place a TTL index on `expiresAt`, because expired/revoked session evidence must remain available during the configured retention period.
- `cleanupAt` is assigned according to the approved retention policy; records without it are not TTL-deleted.
- Session creation, rotation, and family revocation must be transaction-safe.

### Indexes

- Unique: `{ tokenHash: 1 }`.
- Query support: `{ userId: 1, createdAt: -1 }`.
- Query support: `{ familyId: 1 }`.
- Query support: `{ expiresAt: 1 }` (ordinary index, not TTL).
- TTL: `{ cleanupAt: 1 }` with `expireAfterSeconds: 0`, once the retention policy is configured.

---

## 4. Categories

**Collection:** `categories`  
**Model:** `Category`  
**Approval status:** Approved — Group 2

```ts
interface Category {
  _id: Types.ObjectId;

  name: {
    en: string;
    ar: string;
  };

  description?: {
    en?: string;
    ar?: string;
  };

  slug: string;
  imageUrl?: string;

  isActive: boolean;
  sortOrder: number;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation and business rules

- Both localized names are required and trimmed; each must contain 2–60 characters.
- Localized descriptions are optional and limited to 300 characters.
- `slug` is required, lowercase, URL-safe, and unique.
- `isActive` defaults to `true`.
- `sortOrder` defaults to `0` and must be a non-negative integer.
- Inactive categories are excluded from customer-facing catalog queries.
- A category referenced by products must be deactivated rather than physically deleted.

### Indexes

- Unique: `{ slug: 1 }`.
- Query support: `{ isActive: 1, sortOrder: 1 }`.

---

## 5. Products

**Collection:** `products`  
**Model:** `Product`  
**Approval status:** Approved — Group 2

```ts
type ProductType = "ready_made" | "customizable";

interface Product {
  _id: Types.ObjectId;
  categoryId: Types.ObjectId;

  name: {
    en: string;
    ar: string;
  };

  description?: {
    en?: string;
    ar?: string;
  };

  slug: string;

  basePrice: number; // integer minor units
  currency: "EGP";

  imageUrls: string[];

  flags: {
    new: boolean;
    discount: boolean;
    special: boolean;
    other: boolean;
  };

  discount?: {
    type: "percentage" | "fixed";
    value: number; // percentage or integer minor units
    startsAt?: Date;
    endsAt?: Date;
    isActive: boolean;
  };

  type: ProductType;
  isAvailable: boolean;
  activeRecipeId: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation and business rules

- `categoryId` is a required reference to an existing category.
- Both localized names are required and limited to 2–100 characters.
- Localized descriptions are optional and limited to 1,000 characters.
- `slug` is required, normalized, and unique.
- `basePrice` is a positive integer in the smallest currency unit; floating-point monetary values are prohibited.
- `currency` is fixed to `EGP` for the MVP.
- `flags` default to `false`. These are classification labels, not discount calculations.
- `discount` is a separate optional configuration. Validate its type, positive value, date range, and maximum permitted discount on the Backend.
- For percentage discounts, `value` must be greater than 0 and no more than 100.
- For fixed discounts, `value` is an integer minor-unit amount and must be less than `basePrice`.
- If both dates are supplied, `endsAt` must be later than `startsAt`. An active discount is effective only within its configured validity window.
- `type` is the sole product-type field. Do not add a duplicate `isCustomizable` boolean.
- `isAvailable` defaults to `true`.
- Every sellable product must reference an active recipe belonging to that same product. Recipe activation and `activeRecipeId` updates must be transactionally consistent.
- Persistence note (2026-12-22): the Mongoose schema keeps `activeRecipeId` internally optional solely so the uncommitted product-bootstrap transaction can create the product before its initial Recipe v1 is created and activated in the same transaction. Every committed/completed product has `activeRecipeId`, and public/admin Catalog paths expose or operate on completed products only; no new product status field was added and indexes are unchanged.
- Product deactivation/unavailability must not alter historical order snapshots.
- Do not physically delete products referenced by recipes, carts, or historical orders.

### Indexes

- Unique: `{ slug: 1 }`.
- Query support: `{ categoryId: 1, isAvailable: 1 }`.
- Query support: `{ type: 1, isAvailable: 1 }`.
- Query support: `{ activeRecipeId: 1 }`.

---

## 6. Ingredients

**Collection:** `ingredients`  
**Model:** `Ingredient`  
**Approval status:** Approved — Group 2

```ts
type IngredientUnit = "piece" | "gram" | "milliliter";

interface Ingredient {
  _id: Types.ObjectId;

  name: {
    en: string;
    ar: string;
  };

  category: "base" | "sauce" | "cheese" | "vegetable" | "meat";
  unit: IngredientUnit;

  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;

  pricing: {
    unitQuantity: number;
    unit: IngredientUnit;
    price: number; // integer minor units per pricing increment
  };

  isAvailable: boolean;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation and business rules

- Both localized names are required and limited to 2–80 characters.
- `category` must be one of the defined ingredient categories.
- `unit` must be `piece`, `gram`, or `milliliter`.
- `stockQuantity`, `reservedQuantity`, and `lowStockThreshold` must be non-negative.
- `reservedQuantity` must never exceed `stockQuantity`.
- Recipe and customization quantities must use the ingredient's configured unit.
- `pricing.unit` must equal the ingredient's configured `unit`.
- `pricing.unitQuantity` must be a positive quantity increment.
- `pricing.price` must be a non-negative integer in EGP minor units.
- Customer-selected quantities must be positive. The current schema assumes quantities are valid multiples of `pricing.unitQuantity`; confirm this increment rule when finalizing Pizza Builder validation. Category-specific minimums and maximums are enforced by Backend business rules.
- Add-on price is calculated as `(selectedQuantity / pricing.unitQuantity) * pricing.price`. Reject quantities that do not form a valid increment; do not silently round.
- Inventory measurement and pricing increments are separate concepts even when they use the same unit.
- `isAvailable` defaults to `true`; unavailable ingredients cannot be selected for new cart configurations.
- Ingredients referenced by recipes or historical records must be deactivated rather than physically deleted.
- Every physical stock adjustment must create an immutable inventory transaction.

Available stock:

```ts
availableQuantity = stockQuantity - reservedQuantity;
```

Do not persist `availableQuantity` as an independently editable balance.

### Indexes

- Query support: `{ category: 1, isAvailable: 1 }`.

---

## 7. Recipes

**Collection:** `recipes`  
**Model:** `Recipe`  
**Approval status:** Approved — Group 2

```ts
interface RecipeIngredient {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: "piece" | "gram" | "milliliter";
}

interface Recipe {
  _id: Types.ObjectId;
  productId: Types.ObjectId;

  version: number;
  ingredients: RecipeIngredient[];

  isActive: boolean;
  createdBy: Types.ObjectId; // Admin user

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation and business rules

- `productId` is a required reference to `Product`.
- `version` is a positive integer and unique within its product.
- `ingredients` must be a non-empty array.
- Each ingredient reference must exist; each quantity must be positive and use the ingredient's configured unit.
- Duplicate ingredient IDs in one recipe must be consolidated before persistence.
- `createdBy` must reference an authorized Admin.
- Recipe documents are immutable after creation. A recipe change creates a new version.
- At most one recipe version may be active per product.
- A unique partial index enforces one active recipe per product.
- Activating a new version and updating `products.activeRecipeId` must occur in one MongoDB transaction.
- Product bootstrap creates the product, initial Recipe v1, and activation in one MongoDB transaction; failure rolls back all writes and the product is visible publicly only after commit.
- Ready-made and customizable products both require an active base recipe.
- Customer customization is stored separately and must never mutate the base recipe.
- Orders must snapshot the recipe identifier/version and the ingredient details required to reproduce the purchased configuration.

### Indexes

- Unique: `{ productId: 1, version: 1 }`.
- Unique partial: `{ productId: 1, isActive: 1 }` where `isActive: true`.

---

## 8. Carts

**Collection:** `carts`  
**Model:** `Cart`  
**Approval status:** Approved — Group 3

```ts
interface CartIngredientSelection {
  ingredientId: Types.ObjectId;
  quantity: number;
  unit: "piece" | "gram" | "milliliter";

  // Price configuration snapshot used when the item was last calculated.
  pricingSnapshot: {
    unitQuantity: number;
    unit: "piece" | "gram" | "milliliter";
    price: number; // integer minor units
  };

  additionalPrice: number; // calculated integer minor units for this selection
  replacesIngredientId?: Types.ObjectId;
}

interface CartItemCustomization {
  removedIngredientIds: Types.ObjectId[];
  addedIngredients: CartIngredientSelection[];
}

interface CartItem {
  _id: Types.ObjectId;

  productId: Types.ObjectId;
  productType: "ready_made" | "customizable";

  recipeId: Types.ObjectId;
  recipeVersion: number;

  quantity: number;
  customization?: CartItemCustomization;

  unitPrice: number; // Backend-calculated integer minor units
  lineTotal: number; // Backend-calculated integer minor units

  addedAt: Date;
  updatedAt: Date;
}

interface Cart {
  _id: Types.ObjectId;
  userId: Types.ObjectId; // one cart per authenticated user

  items: CartItem[];
  currency: "EGP";

  version: number; // optimistic concurrency control

  createdAt: Date;
  updatedAt: Date;
}
```

### Customization semantics

- `removedIngredientIds` identifies base-recipe ingredients omitted by the customer.
- `addedIngredients` contains extra ingredients and replacement ingredients.
- A replacement is represented by an added selection whose `replacesIngredientId` identifies the removed base ingredient.
- A replacement must reference an ingredient present in the item's recipe and must satisfy category/business compatibility rules.
- The replaced ingredient must also appear in `removedIngredientIds`.
- Each selected ingredient stores its customer-selected quantity, unit, pricing snapshot, and Backend-calculated add-on amount.
- Customization is allowed only when `productType` is `customizable`.
- Ready-made items must not carry customization data.
- The Backend validates ingredient availability, category compatibility, quantity increments, and pricing. The Frontend is never authoritative.

### Validation and business rules

- `userId` is required and unique: only authenticated users have persistent carts; guest carts are not supported.
- `quantity` is a positive integer.
- One active cart exists per user.
- Cart items are embedded because they form one customer-owned aggregate.
- Cart operations do not reserve physical inventory.
- `recipeId` and `recipeVersion` identify the recipe used to configure the item. At checkout, the Backend revalidates current product availability, recipe policy, ingredient availability, and price.
- `unitPrice` and `lineTotal` are cached Backend-calculated values only. Checkout always recalculates authoritative prices.
- If price or configuration changes before checkout, the Backend must return a refreshed quote and require customer confirmation before order creation.
- Identical cart items are merged by a canonical comparison of product, recipe version, quantity-independent customization configuration, selected ingredient quantities/units, and replacement mapping. The merge increments the existing item's `quantity`.
- Any difference in product, recipe version, removed ingredients, added ingredients, selected quantities, units, or replacement mapping means the items are not identical and must remain separate.
- Canonicalization must sort identifier-based selections before comparison so array order alone does not prevent merging.
- Increment `version` on every successful cart mutation. Use optimistic concurrency control to prevent lost updates.
- Cart updates and merge operations must be atomic at the cart-document level.

### Indexes

- Unique: `{ userId: 1 }`.
- Query support: `{ updatedAt: -1 }`.

---

## 9. Orders

> **Approved — Group 4.** The Orders, Payments, and Webhook schemas below are approved as the implementation baseline.

**Collection:** `orders`  
**Model:** `Order`

```ts
interface Order {
  _id: Types.ObjectId;

  orderNumber: string;
  userId: Types.ObjectId;

  items: Array<{
    productId: Types.ObjectId;
    recipeId?: Types.ObjectId;
    recipeVersion?: number;

    productName: {
      en: string;
      ar: string;
    };

    customization: Array<{
      ingredientId: Types.ObjectId;
      name: {
        en: string;
        ar: string;
      };
      category: IngredientCategory;
      quantity: number;
      unit: string;
      unitPrice: number;
    }>;

    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;

  pricing: {
    subtotal: number;
    discount: number;
    deliveryFee: number;
    total: number;
    currency: "EGP";
  };

  deliveryAddress: {
    recipientName: string;
    phone: string;
    addressLine: string;
    city: string;
    additionalDetails?: string;
  };

  status: OrderStatus;
  paymentStatus: PaymentStatus;

  statusHistory: Array<{
    status: OrderStatus;
    changedAt: Date;
    changedBy?: Types.ObjectId;
    note?: string;
  }>;

  paidAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- `userId`: required reference to `User`.
- `orderNumber`: required and unique.
- `items`: non-empty array.
- All monetary values must be non-negative integer minor units.
- `lineTotal` must equal the validated unit price multiplied by quantity.
- `pricing.total` must match the pricing calculation.
- Delivery address and product details are historical snapshots.
- Status changes must follow the permitted order state machine.
- Payment status and order status are separate state machines.
- A customer may access only their own orders.
- Admin order changes require authorization.

---

## 10. Payments

**Collection:** `payments`  
**Model:** `Payment`

```ts
interface Payment {
  _id: Types.ObjectId;

  orderId: Types.ObjectId;
  userId: Types.ObjectId;

  provider: "razorpay";

  providerOrderId?: string;
  providerPaymentId?: string;

  amount: number;
  currency: "EGP";

  status: PaymentStatus;

  idempotencyKey: string;

  signatureVerifiedAt?: Date;

  failureReason?: string;

  paidAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- `orderId` and `userId` are required.
- `amount` must match the expected server-calculated order amount.
- `idempotencyKey` is required and unique within its defined scope.
- Provider identifiers must be unique when present.
- Payment success must be verified server-side.
- Payment attempts remain separate records.
- A payment record must never be considered successful based only on a client redirect.

---

## 11. Inventory Reservations

> **Approved — Group 5.** Inventory reservation and transaction schemas below are approved as the implementation baseline.

**Collection:** `inventoryReservations`  
**Model:** `InventoryReservation`

```ts
interface InventoryReservation {
  _id: Types.ObjectId;

  orderId: Types.ObjectId;
  userId: Types.ObjectId;

  ingredients: Array<{
    ingredientId: Types.ObjectId;
    quantity: number;
    unit: string;
  }>;

  status: ReservationStatus;

  expiresAt: Date;

  committedAt?: Date;
  releasedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- One active reservation per order.
- Reservation ingredient quantities must be positive.
- `expiresAt` is required.
- Reservation creation must atomically increase reserved quantities.
- Commit must deduct physical stock and release reserved quantities.
- Release must decrease reserved quantities without deducting physical stock.
- Commit and release operations must be idempotent.

---

## 12. Inventory Transactions

**Collection:** `inventoryTransactions`  
**Model:** `InventoryTransaction`

```ts
interface InventoryTransaction {
  _id: Types.ObjectId;

  ingredientId: Types.ObjectId;

  type:
    | "stock_in"
    | "manual_adjustment"
    | "order_deduction"
    | "reservation_release"
    | "correction";

  quantity: number;
  unit: string;

  stockBefore: number;
  stockAfter: number;

  orderId?: Types.ObjectId;
  reservationId?: Types.ObjectId;

  reason?: string;
  performedBy?: Types.ObjectId;

  idempotencyKey?: string;

  createdAt: Date;
}
```

### Validation

- Transactions are append-only.
- Stock values must be non-negative.
- Every transaction must have a clear reason or source.
- `stockBefore` and `stockAfter` must reflect the actual committed stock movement.
- Order deductions must be linked to their order and reservation where applicable.
- Duplicate financial or inventory movements must be prevented with an idempotency key.

---

## 13. Webhook Events

**Collection:** `webhookEvents`  
**Model:** `WebhookEvent`

```ts
interface WebhookEvent {
  _id: Types.ObjectId;

  provider: "razorpay";
  providerEventId: string;

  eventType: string;

  payload: Record<string, unknown>;

  paymentId?: Types.ObjectId;
  orderId?: Types.ObjectId;

  signatureVerified: boolean;

  processingStatus:
    | "received"
    | "processing"
    | "processed"
    | "failed";

  processedAt?: Date;
  failureReason?: string;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- Provider event ID must be unique per provider.
- Webhook signatures must be verified before trusted processing.
- Payload must be treated as untrusted input.
- Duplicate events must not repeat business operations.
- Sensitive payment information must not be unnecessarily retained.

---

## 14. Notifications

> **Approved — Group 6.** Notification and Outbox schemas below are approved as the implementation baseline.

**Collection:** `notifications`  
**Model:** `Notification`

```ts
interface Notification {
  _id: Types.ObjectId;

  userId: Types.ObjectId;

  type:
    | "order_confirmation"
    | "order_status_update"
    | "payment_update"
    | "low_stock_alert"
    | "system";

  title: {
    en: string;
    ar: string;
  };

  message: {
    en: string;
    ar: string;
  };

  data?: {
    orderId?: Types.ObjectId;
    productId?: Types.ObjectId;
    ingredientId?: Types.ObjectId;
  };

  status: NotificationStatus;

  readAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- `userId` is required.
- Notification content must support both languages.
- Notifications must not expose information belonging to another user.
- Read state is independent for each user.

---

## 15. Outbox Events

**Collection:** `outboxEvents`  
**Model:** `OutboxEvent`

```ts
interface OutboxEvent {
  _id: Types.ObjectId;

  eventType: string;

  aggregateType:
    | "order"
    | "payment"
    | "inventory";

  aggregateId: Types.ObjectId;

  payload: Record<string, unknown>;

  status: OutboxStatus;

  attempts: number;
  maxAttempts: number;

  nextAttemptAt?: Date;

  processedAt?: Date;
  lastError?: string;

  createdAt: Date;
  updatedAt: Date;
}
```

### Validation

- Event creation must occur in the same MongoDB transaction as the associated business change.
- `attempts` must never exceed `maxAttempts`.
- Failed events must be retried according to the worker policy.
- Processed events must not be executed again.
- Event handlers must be idempotent.

---

## 16. Cross-Collection Validation Rules

| Rule | Enforcement |
|---|---|
| Email uniqueness | MongoDB unique index |
| One cart per user | MongoDB unique index |
| Unique recipe version per product | Compound unique index |
| One active recipe per product | Partial unique index |
| Order ownership | Backend authorization |
| Product-category validity | Backend validation |
| Recipe-ingredient validity | Backend validation |
| Inventory consistency | MongoDB transaction + atomic updates |
| Payment idempotency | Unique keys + transactional processing |
| Webhook idempotency | Unique provider event ID |
| Outbox reliability | Transactional outbox + worker |
| Historical snapshots | Immutable order/recipe data |

---

## 17. Important Design Constraints

1. Never store plaintext passwords or refresh tokens.
2. Never trust client-provided prices or payment status.
3. Never modify historical order snapshots.
4. Never modify an existing recipe version.
5. Never delete referenced ingredients or products that are part of historical records.
6. Never deduct inventory twice for the same successful payment.
7. Never allow customers to assign themselves the Admin role.
8. Never rely on Frontend authorization as a security boundary.
9. Use MongoDB transactions for critical multi-document operations.
10. Use Redis/BullMQ for background processing, not as the source of truth for business data.

---

## 18. Approval Checklist

### Approved

- [x] Group 1 — Identity & Access (`users`, `refreshSessions`)
- [x] Group 2 — Catalog & Recipes (`categories`, `products`, `ingredients`, `recipes`)
- [x] Group 3 — Cart (`carts`)
- [x] Group 4 — Orders & Payments (`orders`, `payments`, `webhookEvents`)
- [x] Group 5 — Inventory Operations (`inventoryReservations`, `inventoryTransactions`)
- [x] Group 6 — Infrastructure (`notifications`, `outboxEvents`)
- [x] Cross-group final review and consistency sign-off

**Phase 2.3 status:** Complete. All six groups are approved as the implementation baseline. Approval does not replace implementation-level schema tests, transaction tests, or integration validation.

**Next step:** Phase 3 — Backend Foundation & Project Setup.
