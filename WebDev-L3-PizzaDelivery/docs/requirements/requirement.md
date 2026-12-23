# Pizza Ordering System – Project Requirements

## 1. Project Overview

### 1.1 Project Name
Online Pizza Ordering System

### 1.2 Project Description
A full-stack online pizza ordering platform developed using the MERN stack with TypeScript across both frontend and backend.

The platform allows customers to browse ready-made pizzas, customize their own pizzas, manage shopping carts, place orders, complete online payments, and track order progress.

Administrators can manage products, ingredients, inventory, orders, and dashboard statistics through a dedicated administration interface.

The system prioritizes security, maintainability, scalability, and a consistent multilingual user experience.

### 1.3 Project Objectives

- Provide a complete online pizza ordering experience.
- Support ready-made and customizable pizzas.
- Implement secure authentication and authorization.
- Manage ingredient-level inventory automatically.
- Integrate Razorpay in test mode.
- Provide real-time order tracking.
- Support Arabic and English.
- Support light and dark themes.
- Follow modern web security practices.

---

## 2. Technology Stack

### 2.1 Frontend

| Technology | Purpose |
|---|---|
| React | UI development |
| TypeScript | Static typing |
| Vite | Development and build tooling |
| React Router | Client-side routing |
| Tailwind CSS | Styling |
| Socket.IO Client | Real-time updates |

### 2.2 Backend

| Technology | Purpose |
|---|---|
| Node.js | Runtime |
| Express.js | REST API |
| TypeScript | Static typing |
| MongoDB | Primary database |
| Mongoose | Database modeling |
| Socket.IO | Real-time communication |
| JWT | Authentication |
| Razorpay | Payment integration |

### 2.3 Supporting Services

- Email service for verification, password recovery, and notifications.
- Background jobs for scheduled tasks and low-stock notifications.
- Environment-based configuration.
- Automated testing and security checks.

---

## 3. User Roles

The system has two primary roles.

### 3.1 Customer

Customers can:

- Register and authenticate.
- Verify their email addresses.
- Browse available pizzas.
- Customize pizzas.
- Manage their shopping cart.
- Place orders.
- Pay online.
- Track their orders.
- View their order history.
- Manage their account information.

### 3.2 Administrator

Administrators can:

- Access the administration dashboard.
- Manage pizza products.
- Manage ingredient inventory.
- Manage stock quantities and thresholds.
- View and manage customer orders.
- Update order statuses.
- View dashboard statistics.
- Review low-stock notifications.
- Access administrative audit records.

Administrative accounts must not be created through public customer registration.

---

## 4. Functional Requirements

### FR-01: User Registration

- Customers must be able to register using their required account information.
- Validate user input.
- Prevent duplicate email registrations.
- Hash passwords securely.
- Send an email verification message.
- Unverified accounts must be restricted from operations requiring verified email.

### FR-02: User Authentication

- Support secure login and logout.
- Use JWT-based authentication.
- Implement Access Tokens and Refresh Tokens.
- Implement refresh token rotation.
- Support refresh token revocation.
- Support password recovery and reset.
- Validate authentication credentials on the Backend.

> **Implementation reference (2026-12-22):** Password recovery and reset are implemented as `POST /api/v1/auth/forgot-password` and `POST /api/v1/auth/reset-password` under the project-owner-approved contract in `docs/api/api-contract.md` §6.5 and `docs/backend-fundations/backend-foundation.md` §8.4 (owner-approved 10-minute reset-token TTL default; single-use hashed token; active + email-verified accounts only; all refresh sessions revoked on reset). The requirement bullets above are unchanged.
>
> **Follow-up owner decision (2026-12-23):** The password-reset token TTL default is **10 minutes** (`PASSWORD_RESET_TOKEN_TTL_MINUTES`), superseding earlier repository wording that recorded a 20-minute default. The 2026-12-22 implementation reference above is preserved as historical context; current contract, security, backend-foundation, decision-register, environment-default, and test records consistently use the 10-minute default.

### FR-03: Product Catalog

Customers must be able to:

- Browse available ready-made pizzas.
- View product details.
- View ingredients and descriptions.
- View prices and applicable discounts.
- Identify unavailable products.
- Filter and categorize products.

The Backend must determine product availability and authoritative pricing.

> **Implementation reference (2026-12-22):** FR-03 catalog reading is implemented as `GET /api/v1/catalog/categories`, `GET /api/v1/catalog/products`, and `GET /api/v1/catalog/products/:productId` under the Owner Approved (2026-12-22) contract in `docs/api/api-contract.md` §6.6. Public reads expose active categories, product descriptions/ingredients from the active recipe, backend-computed effective prices and discount validity, `isAvailable: false` products, and category/type filters/pagination. The requirement above is unchanged.

### FR-04: Custom Pizza Builder

Customers must be able to customize pizzas using available ingredients.

Customization options include:

- Pizza bases.
- Sauces.
- Cheese.
- Vegetables.
- Meat ingredients.

Business rules:

- Available ingredient choices must be retrieved from the Backend.
- Each selection must be validated against inventory and product configuration.
- Customization must support removing base-recipe ingredients, adding ingredients, and replacing a base ingredient with an eligible alternative.
- Customers select ingredient quantities within Backend-enforced minimum, maximum, and pricing-increment rules.
- The Backend must calculate the final price. Ingredient add-on prices are quantity-based using Admin-configured pricing increments.
- The system must prevent selection of unavailable ingredients.
- Each customized pizza must retain its own configuration.

### FR-05: Shopping Cart

The system must support multiple items in one cart.

Customers must be able to:

- Add ready-made pizzas.
- Add customized pizzas.
- Change quantities.
- Remove items.
- Review item details.
- View subtotal and total price.

Each cart item must preserve its independent customization.

The Backend must validate prices and item configurations before checkout.

### FR-06: Checkout and Delivery

- Customers must provide a valid delivery address and contact phone number.
- Validate checkout information.
- Display an order summary before payment.
- Calculate the final amount on the Backend.
- Prevent checkout for unavailable products or insufficient inventory.

### FR-07: Payment Integration

Integrate Razorpay using Test Mode.

Requirements:

- Create payment orders through the Backend.
- Verify payment signatures on the Backend.
- Validate payment amounts and order references.
- Handle successful, failed, and cancelled payment flows.
- Process payment webhooks securely.
- Prevent duplicate payment processing.
- Never trust payment confirmation received only from the Frontend.

Payment and inventory operations must be idempotent.

### FR-08: Order Management

Customers must be able to:

- View their order history.
- View individual order details.
- View current order status.
- Receive order confirmation notifications.

Order lifecycle:

1. Order Received
2. In Kitchen
3. Sent to Delivery
4. Delivered (additional lifecycle state)

The Backend must validate allowed status transitions.

### FR-09: Real-Time Order Tracking

- Implement real-time updates using Socket.IO.
- Notify customers when their order status changes.
- Ensure customers can only subscribe to updates for their own orders.
- Ensure administrators have access according to their permissions.
- Authenticate and authorize Socket.IO connections and subscriptions.

### FR-10: Email Notifications

Support transactional emails for:

- Email verification.
- Password reset.
- Order confirmation.
- Payment confirmation where applicable.
- Order status updates where appropriate.
- Low-stock notifications for administrators.

Email delivery failures must not incorrectly reverse completed payments or orders.

### FR-11: Admin Dashboard

The dashboard must provide:

- Order statistics.
- Revenue statistics.
- Product statistics.
- Inventory summaries.
- Low-stock indicators.
- Recent orders.
- Relevant operational information.

Dashboard data must be calculated from trusted Backend data.

### FR-12: Product Management

Administrators must be able to:

- Create products.
- Edit products.
- Delete or deactivate products.
- Manage product descriptions.
- Manage product prices.
- Manage product images.
- Manage availability.
- Configure product ingredients.

#### Product Classification Flags

When creating or editing a product, administrators must be able to assign the following optional flags:

| Flag | Description |
|---|---|
| New | Recently added product |
| Discount | Product associated with a promotional offer |
| Special | Featured or special product |
| Other | Additional product classification |

Rules:

- Multiple flags may be assigned to one product.
- Flags must be stored as structured data.
- Administrators can add or remove flags.
- The Frontend must display the corresponding product labels.

**Discount business logic must remain separate from classification flags.**

Actual discounts must support:

- Original price.
- Discount price or percentage.
- Start date.
- End date.
- Discount validity.
- Backend-side price calculation.

> **Implementation reference (2026-12-22):** FR-12 product/category management is implemented via Owner Approved (2026-12-22) admin catalog endpoints under `docs/api/api-contract.md` §6.6. All `/api/v1/admin/catalog` routes require authentication; catalog GET listings are restricted to `admin` via `authorizeRoles('admin')`, and mutations use `Products.Create`/`Products.Update`/`Products.Delete`. Categories and products support create/update/soft-deactivate, bilingual names/descriptions, EGP integer pricing, up to 10 images, structured flags, availability, and discount configuration with backend price calculation. Product creation also requires `Recipe.Manage` and transactionally creates the product with its initial Recipe v1 and activation using a required nested `recipe` payload (server-generated product `_id`); product, recipe, and activation commit or roll back together, and the product becomes publicly visible only after commit. Direct `activeRecipeId` updates remain rejected by Catalog `PATCH`; recipe versioning/activation is implemented through the Recipe HTTP contract in `docs/api/api-contract.md` §6.8. The requirement above is unchanged.

### FR-13: Inventory Management

Administrators must be able to manage inventory categories:

- Bases.
- Sauces.
- Cheese.
- Vegetables.
- Meat.

Requirements:

- Create, update, and deactivate ingredients.
- Adjust stock quantities.
- Configure low-stock thresholds.
- View current inventory.
- View stock adjustment history.
- Receive low-stock notifications.

> **Implementation reference (2026-12-22):** FR-13 is implemented in `apps/server/src/modules/inventory/` under the owner-approved contract in `docs/api/api-contract.md` §6.7. Seven admin routes under `/api/v1/admin/ingredients` cover list/detail, create, metadata update, soft deactivation, transactional signed stock adjustments, and transaction history, using `authenticate`, authenticated rate limiting, centralized `Inventory.Read`/`Inventory.Manage` authorization, strict validation, separate API DTOs, computed `availableQuantity`/`isLowStock` (`availableQuantity <= lowStockThreshold`), required `reason` and `idempotencyKey` on adjustments, globally unique idempotency keys with replay/conflict semantics, rollback on failed adjustments, actor-derived `performedBy`, and an append-only ledger. Low-stock notifications and dashboard inventory summaries remain not implemented. Recipe versioning/activation is implemented as the Recipe module (`apps/server/src/modules/recipe/`) with the four mounted admin HTTP routes under `docs/api/api-contract.md` §6.8 using dedicated `Recipe.Read`/`Recipe.Manage` permissions (not Inventory permissions), plus transactional Catalog product bootstrap in §6.6. The requirement above is unchanged.

### FR-14: Recipe-Based Inventory

The inventory system must support ingredient-level stock deduction.

Each pizza product or customization must have a corresponding ingredient recipe.

Requirements:

- Define ingredient quantities required for each pizza.
- Calculate required stock based on order quantities.
- Validate available stock before order completion.
- Deduct ingredient stock only after successful payment confirmation.
- Prevent duplicate stock deductions.
- Ensure stock updates are atomic.
- Record inventory movements.

> **Implementation reference (2026-12-22, partially implemented):** Recipe Management & Activation is implemented in `apps/server/src/modules/recipe/` under the Owner Approved contract in `docs/api/api-contract.md` §6.8: four mounted admin routes (`Recipe.Read`/`Recipe.Manage`) for next-version creation, product version listing, active/historical detail, and transactional activation updating `products.activeRecipeId`, with immutable versions, approved Group 2 persistence invariants, historical version resolution for future carts, and unit/real-MongoDB tests. Transactional Catalog product bootstrap (§6.6) creates the product, initial Recipe v1, and activation atomically. FR-14 domain workflows are now **implemented at the service/persistence layer (HTTP API contracts pending owner approval)**: `apps/server/src/modules/checkout/` performs authoritative quote calculation, stock validation, and atomic order snapshot + inventory reservation + initial payment creation; `apps/server/src/modules/payment/` verifies Razorpay signatures/provider amount/currency and commits reservations (deduct physical stock, release reserved, immutable ledger) only after successful payment confirmation, exactly once; `apps/server/src/modules/inventory/` reservation primitives handle reserve/commit/release idempotently; `apps/server/src/modules/order/` implements ownership-scoped history/detail and admin sequential status management. Evidence: `checkout.integration.test.ts` (real MongoDB replica set), `order-status.test.ts`, `razorpay.adapter.test.ts`. **Pending owner approval/deferred:** Cart/Orders/Payments/Checkout HTTP routes and DTO/status contracts, cancellation/refund policy, late-payment after reservation expiry, reservation expiry worker, delivery fee/TTL env config, customization limits, and Socket.IO/email/outbox workers. See `docs/implementation/order-checkout-decision-register.md`. Real-MongoDB integration suites: `payment.integration.test.ts`, `order.integration.test.ts`, `cart.integration.test.ts`, `inventory-reservation.integration.test.ts`. The requirement above is unchanged.

### FR-15: Admin Order Management

Administrators must be able to:

- View all orders.
- View order details.
- Review payment status.
- Update order statuses.
- Access customer and delivery information according to permissions.
- Review order history.

---

## 5. Internationalization and UI Preferences

### FR-16: Language Support

The website must support:

- Arabic (AR).
- English (EN).

Requirements:

- Provide a language switcher.
- Support RTL layout for Arabic.
- Support LTR layout for English.
- Translate navigation, forms, validation, notifications, errors, and dashboard interfaces.
- Support bilingual product names and descriptions.
- Support localized transactional emails.
- Persist the user's language preference.

Language changes must not require a separate account or session.

### FR-17: Theme Support

The website must support:

- Light Mode.
- Dark Mode.

Requirements:

- Provide a theme switcher.
- Maintain consistent design tokens.
- Ensure readable text and accessible contrast.
- Persist the selected theme.
- Apply the selected theme consistently across customer and administration interfaces.

---

## 6. Authentication and Authorization Architecture

### 6.1 Token Management

Implement secure Access Token and Refresh Token management.

Requirements:

- Short-lived Access Tokens.
- Longer-lived Refresh Tokens.
- Refresh Token Rotation.
- Refresh Token Revocation.
- Refresh token reuse detection.
- Secure token storage.
- Token expiration validation.
- Session management.
- Logout and session invalidation.

Store hashed Refresh Tokens rather than raw tokens.

For browser authentication, use appropriately configured Secure, HttpOnly, SameSite cookies and implement CSRF protection where required.

Never expose tokens or authentication secrets in application logs.

### 6.2 Centralized Authorization Policies

Authorization must be centralized rather than scattered across controllers and route handlers.

The system must distinguish between:

1. Authentication: Identifying the user.
2. Role Authorization: Identifying the user's role.
3. Permission Authorization: Verifying the required permission.
4. Resource Authorization: Verifying access to a specific resource.
5. Ownership Authorization: Verifying resource ownership.

### 6.3 Roles and Permissions

Initial permission definitions:

| Permission | Customer | Admin |
|---|---:|---:|
| Products.Read | Yes | Yes |
| Products.Create | No | Yes |
| Products.Update | No | Yes |
| Products.Delete | No | Yes |
| Orders.Create | Yes | No |
| Orders.ReadOwn | Yes | No |
| Orders.ReadAll | No | Yes |
| Orders.Manage | No | Yes |
| Inventory.Read | No | Yes |
| Inventory.Manage | No | Yes |
| Recipe.Read | No | Yes |
| Recipe.Manage | No | Yes |
| Dashboard.Access | No | Yes |

Additional permissions can be introduced without changing the overall authorization architecture. `Recipe.Read` and `Recipe.Manage` were added for the Owner Approved Recipe Management & Activation HTTP baseline (2026-12-22, `docs/api/api-contract.md` §6.8) and are separate from the Inventory permissions.

### 6.4 Rule-Based Endpoint Authorization

Every protected endpoint must declare its authorization requirements.

Requirements:

- Centralized permission definitions.
- Reusable authorization middleware.
- Explicit role and permission checks.
- Resource-level authorization.
- Ownership verification.
- Default-deny authorization behavior.
- Consistent handling of unauthorized and forbidden requests.

Example authorization flow:

```typescript
router.get(
  "/orders/:orderId",
  authenticate,
  authorize("Orders.Read"),
  authorizeResource("Order.OwnerOrAdmin"),
  getOrderById
);
```

The example illustrates the intended architecture. Exact middleware implementation must be finalized during backend development.

### 6.5 Ownership Rules

- Customers can access only their own orders.
- Customers cannot access another customer's order by changing an identifier.
- Administrators can access all orders only when explicitly authorized.
- Users cannot modify resource ownership through request payloads.
- Ownership must be verified using trusted server-side data.
- Socket.IO subscriptions must enforce equivalent ownership rules.

---

## 6.5 Database and Data Integrity Requirements

- Product type is represented by `ready_made` or `customizable`; do not maintain a duplicate `isCustomizable` field.
- Ingredient measurement units are `piece`, `gram`, and `milliliter`.
- Ingredient add-on pricing is configured as a price per quantity increment.
- All persisted monetary values use integer EGP minor units; floating-point money is prohibited.
- Recipes are immutable, versioned documents, with one active recipe per sellable product.
- Cart data is persistent in MongoDB with one cart per authenticated user.
- Refresh-session cleanup uses a retention timestamp separate from token expiration.

---

## 7. Web Application Security

### 7.1 Security Standard

Use the OWASP Application Security Verification Standard (ASVS) as the primary security verification reference.

Use the OWASP Top 10 to identify and address common application security risks.

Use PortSwigger Web Security Academy as a practical reference for vulnerability testing.

### 7.2 Security Requirements

| Security Area | Required Protection |
|---|---|
| Injection | Prevent SQL and NoSQL injection |
| XSS | Output encoding and safe rendering |
| CSRF | CSRF protection for cookie-authenticated requests |
| Broken Access Control | Centralized policies and ownership checks |
| IDOR | Resource-level authorization |
| Authentication | Secure authentication and session handling |
| SSRF | Validate and restrict outbound requests |
| File Upload | Validate file type, size, and content |
| Security Misconfiguration | Secure application configuration |
| Rate Limiting | Protect sensitive endpoints |
| CORS | Explicit trusted-origin configuration |
| Clickjacking | Appropriate frame protection |
| Sensitive Data Exposure | Secure secret management and encryption |
| Payment Security | Signature and webhook verification |

### 7.3 Additional Security Controls

- Validate all incoming data on the Backend.
- Use schema-based request validation.
- Prevent mass assignment vulnerabilities.
- Use safe database queries and Mongoose validation.
- Never trust client-provided prices, roles, permissions, or ownership identifiers.
- Apply appropriate HTTP security headers.
- Restrict request payload sizes.
- Implement rate limiting for login, registration, password recovery, and other sensitive operations.
- Protect against brute-force attacks.
- Configure secure cookies.
- Enforce HTTPS in production.
- Keep dependencies updated.
- Scan dependencies for known vulnerabilities.
- Store secrets in environment-based or managed secret storage.
- Maintain security audit logs for sensitive administrative operations.
- Avoid logging passwords, tokens, payment secrets, and sensitive personal data.

### 7.4 Security Testing

Security testing must cover:

- Authentication bypass.
- Broken access control.
- IDOR.
- Privilege escalation.
- Injection.
- XSS.
- CSRF.
- Session and token vulnerabilities.
- Rate-limit bypass.
- File upload vulnerabilities.
- Payment manipulation.
- Webhook spoofing.
- Inventory manipulation.
- Socket.IO authorization bypass.

Security tests must verify that unauthorized requests are rejected even when the Frontend is bypassed.

---

## 8. API Design Standards

### 8.1 REST API

- Follow REST conventions.
- Use appropriate HTTP methods and status codes.
- Version the API.
- Validate requests.
- Return consistent error responses.
- Document endpoints using Swagger / OpenAPI.

### 8.2 Standard Response Envelope

Successful responses:

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

Error responses:

```json
{
  "success": false,
  "message": "An error occurred",
  "data": null
}
```

Validation errors may include structured validation details within the response data.

### 8.3 API Security

- Public endpoints must be explicitly identified.
- Protected endpoints must use centralized authentication and authorization.
- Validate resource ownership.
- Apply rate limiting where appropriate.
- Do not expose internal errors or stack traces in production.

---

## 9. Non-Functional Requirements

### NFR-01: Security

The application must follow secure development practices and enforce authorization on the Backend.

### NFR-02: Performance

- Optimize database queries.
- Use pagination for large collections.
- Optimize image delivery.
- Avoid unnecessary API requests.
- Support efficient real-time communication.

### NFR-03: Reliability

- Handle payment failures safely.
- Prevent duplicate order processing.
- Prevent duplicate inventory deductions.
- Handle external service failures.
- Maintain consistent order and payment states.

### NFR-04: Maintainability

- Use modular project organization.
- Apply separation of concerns.
- Use TypeScript strict mode.
- Follow consistent naming conventions.
- Reuse shared validation and authorization logic.
- Avoid unnecessary coupling between modules.

### NFR-05: Scalability

- Design modules for independent future improvements.
- Support efficient database access.
- Keep real-time communication manageable.
- Use background jobs for asynchronous operations.

### NFR-06: Accessibility

- Maintain readable contrast.
- Support keyboard navigation.
- Provide accessible form labels.
- Support both RTL and LTR layouts.
- Maintain usable interfaces across screen sizes.

### NFR-07: Compatibility

The application must support modern desktop and mobile browsers with responsive layouts.

---

## 10. Business Rules

### BR-01: Pricing

All authoritative price calculations must happen on the Backend.

### BR-02: Product Availability

Unavailable products cannot be purchased.

### BR-03: Customization

Every customized pizza must be validated against available ingredients and configured recipes.

### BR-04: Payment

An order must not be considered paid based solely on a Frontend response.

### BR-05: Inventory Deduction

Inventory must only be deducted after successful payment confirmation.

### BR-06: Duplicate Processing

Payment confirmation and stock deduction must be idempotent.

### BR-07: Order Ownership

Customers may access only their own orders.

### BR-08: Administrative Access

Administrative operations require explicit administrative authorization.

### BR-09: Discount Validity

Discounts must be validated against their configured dates and pricing rules.

### BR-10: Order Status

Order status transitions must be validated by the Backend.

### BR-11: Product Classification

Product flags are descriptive classifications and must not independently modify product prices.

---

## 11. Acceptance Criteria

The MVP is considered functionally complete when:

- [ ] Customers can register, verify email, log in, and recover passwords.
- [ ] Access and Refresh Token flows work securely.
- [ ] Customers can browse ready-made pizzas.
- [ ] Customers can customize pizzas.
- [ ] Customers can manage multi-item carts.
- [ ] Customers can complete checkout.
- [ ] Razorpay Test Mode payment works with server-side verification.
- [ ] Orders are created and processed correctly.
- [ ] Ingredient inventory is deducted correctly after successful payment.
- [ ] Customers can view order history.
- [ ] Customers receive order confirmation emails.
- [ ] Real-time order status updates work.
- [ ] Administrators can manage products and inventory.
- [ ] Administrators can manage orders.
- [ ] Product classification flags work correctly.
- [ ] Arabic and English interfaces work correctly.
- [ ] RTL and LTR layouts work correctly.
- [ ] Light and Dark themes work correctly.
- [ ] Centralized authorization policies are implemented.
- [ ] Resource ownership is enforced.
- [ ] Protected endpoints reject unauthorized access.
- [ ] Critical security tests pass.
- [ ] The application works responsively on desktop and mobile.

---

## 12. Development Scope

### 12.1 MVP

The initial release includes:

- Customer authentication.
- Product catalog.
- Custom pizza builder.
- Shopping cart.
- Checkout.
- Razorpay Test Mode.
- Order management.
- Recipe-based inventory.
- Admin dashboard.
- Product and inventory management.
- Order history.
- Email notifications.
- Real-time order tracking.
- Arabic and English.
- Light and Dark themes.
- Centralized authorization.
- Essential security controls.

### 12.2 Future Enhancements

The following features are postponed until after the MVP:

- Coupon and promotional code system.
- Customer favorites.
- Reorder functionality.
- Multiple saved delivery addresses.
- Advanced analytics.
- Additional payment providers.
- Advanced delivery management.

---

## 13. Git Branching Strategy

### 13.1 Development Branch

All implementation and development work must happen on:

```text
development
```

### 13.2 Main Branch

The `main` branch represents the stable production-ready version.

Direct development work on `main` is not permitted.

### 13.3 Workflow

```text
main
  |
  └── development
        |
        ├── feature/authentication
        ├── feature/product-catalog
        ├── feature/pizza-builder
        ├── feature/shopping-cart
        ├── feature/orders
        ├── feature/payments
        ├── feature/inventory
        ├── feature/admin-dashboard
        ├── feature/internationalization
        └── feature/security
```

Requirements:

- Create feature branches from `development`.
- Merge completed features into `development`.
- Test changes before integration.
- Merge `development` into `main` only when a stable release is ready.
- Never push implementation work directly to `main`.

---

## 14. Development Principles

1. Backend validation is mandatory.
2. Security must be considered during implementation, not added at the end.
3. Business logic must not depend on Frontend validation.
4. Authorization rules must be centralized.
5. Database operations affecting payment and inventory must preserve consistency.
6. Code must be modular, testable, and maintainable.
7. MVP requirements take priority over optional enhancements.
8. API contracts must remain consistent.
9. Every sensitive operation must have appropriate authorization.
10. All development must follow the approved `development` branch strategy.

---

## 15. Official References

- OWASP Top 10: https://owasp.org/www-project-top-ten/
- OWASP ASVS: https://owasp.org/www-project-application-security-verification-standard/
- OWASP Cheat Sheet Series: https://cheatsheetseries.owasp.org/
- PortSwigger Web Security Academy: https://portswigger.net/web-security
- MongoDB Documentation: https://www.mongodb.com/docs/
- Express Documentation: https://expressjs.com/
- React Documentation: https://react.dev/
- TypeScript Documentation: https://www.typescriptlang.org/docs/
- Razorpay Documentation: https://razorpay.com/docs/
- Socket.IO Documentation: https://socket.io/docs/

---

**Document Status:** Approved Requirements Baseline

**Project Stack:** MERN + TypeScript

**Development Branch:** `development`

**Target:** Secure, multilingual, full-stack online pizza ordering platform.