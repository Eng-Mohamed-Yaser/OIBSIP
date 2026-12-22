# Engineering Standards & Official Documentation Policy

These standards apply to every development task in the OIBSIP Online Pizza Ordering System across Server, Client/Admin, Client/Customer, and shared Packages.

## 0. How to Read This Document

Statements in this document use three labels:

- **Official recommendation** — guidance taken from the official documentation linked in Section 1. Follow the version-compatible official guidance.
- **Project-specific mandatory convention** — a rule adopted for this repository. It is mandatory even where official documentation leaves the choice open.
- **Context-dependent decision** — an engineering choice that must be evaluated for the task, with trade-offs reported when the choice is significant.

Where this document and official documentation appear to conflict, stop and resolve the conflict using the installed versions and official documentation. Do not present personal preferences as official rules.

## 1. Official Documentation First

**Project-specific mandatory convention**

Always follow official, version-compatible documentation and recommended practices for the technologies used in this project.

Official references:

- **Node.js**: https://nodejs.org/docs/latest/api/ and https://nodejs.org/learn
- **Express.js**: https://expressjs.com/
- **Express Security Best Practices**: https://expressjs.com/en/advanced/best-practice-security.html
- **Express Performance Best Practices**: https://expressjs.com/en/advanced/best-practice-performance.html
- **React**: https://react.dev/ and https://react.dev/reference/rules
- **React Compiler**: https://react.dev/learn/react-compiler
- **TypeScript**: https://www.typescriptlang.org/docs/
- **TypeScript TSConfig Reference**: https://www.typescriptlang.org/tsconfig/

### 1.1 Version Awareness

**Project-specific mandatory convention**

Before implementing or changing anything:

1. Inspect the installed package versions and lockfile.
2. Identify the documentation applicable to those versions and the installed runtime.
3. Prefer stable APIs and features.
4. Avoid deprecated, experimental, or unsupported APIs unless explicitly justified.
5. Never assume that an example from an older documentation version is still recommended.
6. Do not upgrade dependencies unnecessarily.

If an upgrade is necessary, explain the reason, compatibility impact, and migration requirements before applying it.

## 2. Node.js

**Official recommendations** (https://nodejs.org/docs/latest/api/, https://nodejs.org/learn)

- Use asynchronous programming with async/await and Promises.
- Prefer non-blocking I/O; avoid unnecessary synchronous operations on the event loop.
- Propagate errors correctly and handle process-level errors deliberately.
- Be aware of event-loop behavior and avoid CPU-intensive work on the main thread.
- Manage environment variables and secrets securely.
- Manage resources and connections with explicit lifecycles.
- Prefer built-in APIs where appropriate instead of adding unnecessary dependencies.
- Use appropriate testing, diagnostics, and performance practices.

**Project-specific mandatory conventions**

- Run on the Node.js baseline declared in the project root `package.json` (`engines.node`).
- Do not place secrets in source files; use environment configuration and never commit `.env` files.
- Close servers, queues, and database/Redis clients during graceful shutdown.
- Validate environment configuration at startup and fail fast on invalid values.

**Context-dependent decisions**

- Worker/process separation, clustering, streaming, and caching must be justified by the project architecture and measured or expected load.
- Synchronous file/process operations may be acceptable in one-off scripts or startup-only tooling when they do not block request handling.

## 3. Express.js

**Official recommendations** (https://expressjs.com/, security and performance best practices pages above)

- Use supported Express APIs and current middleware patterns.
- Maintain clear separation between application setup, routing, middleware, and business logic.
- Centralize error handling.
- Validate and sanitize untrusted input appropriately.
- Apply secure HTTP headers, appropriate CORS policies, and rate limiting.
- Perform authentication and authorization on the backend.
- Avoid exposing internal errors, secrets, or sensitive information.
- Use proper asynchronous route handling and error propagation.
- Consider production reliability, performance, and graceful shutdown.
- Avoid deprecated middleware and outdated Express patterns.

**Project-specific mandatory conventions**

- Keep the Express application (`app`) separate from server startup/listening so the app can be tested directly.
- Use the approved API response envelope `{ success, message, data }` consistently.
- Use the standard error envelope for validation, 404, rate-limit, application, and unexpected errors.
- Configure CORS with an explicit origin allow-list from validated environment configuration; do not reflect arbitrary origins.
- Apply a global baseline rate limit and add stricter limits for sensitive endpoints as they are introduced.
- Validate request input at runtime with Zod before business logic uses it.
- Do not expose stack traces or internal error details outside an explicitly safe development mode.

**Context-dependent decisions**

- Route/module decomposition, request-id correlation, body-size limits, and proxy/trust-proxy settings depend on deployment topology and must be chosen with security and operational impact in mind.

## 4. React

**Official recommendations** (https://react.dev/, https://react.dev/reference/rules)

- Use functional components and modern React APIs.
- Follow the Rules of Hooks.
- Keep components and Hooks pure.
- Avoid direct mutation of props and state.
- Use appropriate state ownership and component composition.
- Avoid unnecessary effects and redundant state.
- Handle loading, error, and empty states properly.
- Use accessible and semantic UI patterns.
- Avoid premature optimization and unnecessary abstractions.

**Project-specific mandatory conventions**

- Both Client/Admin and Client/Customer are independent React + TypeScript applications with Vite and React Router.
- Keep Frontend code within its feature-based architecture and shared workspace packages; never import backend repositories, database models, secrets, or internal business logic.
- Environment variables exposed to Vite must use the `VITE_` prefix and be validated by the application's environment module.
- Do not implement business pages or modules without an approved task.
- Keep API access centralized; do not scatter ad-hoc fetch logic across presentational components.

**Context-dependent decisions**

- State-management and data-fetching libraries, form handling, and component abstraction levels require a concrete need and should not be introduced preemptively.
- Effect usage should be minimized; derive state during render where possible and use effects for synchronization with external systems.

## 5. React Compiler

**Official recommendation** (https://react.dev/learn/react-compiler)

React Compiler is an approved part of this project's frontend setup. Code should follow the Rules of React so the compiler can optimize it safely. Follow the official integration requirements for the installed React/Vite versions.

**Project-specific mandatory conventions**

- Keep React Compiler correctly configured in both Admin and Customer applications.
- Do not add `useMemo`, `useCallback`, or `memo` mechanically.
- Use manual memoization only when there is a justified reason, such as compatibility or a measured optimization need.
- Verify compiler integration rather than assuming the package installation means it works. Confirm the build tool actually runs the compiler and that transformed output/build artifacts reflect compiler integration.
- Re-check configuration whenever Vite or React versions change.

**Context-dependent decisions**

- When compiler behavior conflicts with a third-party library or a specific performance requirement, document the reason and choose the least complex compatible solution.

## 6. TypeScript

**Official recommendation** (https://www.typescriptlang.org/docs/, https://www.typescriptlang.org/tsconfig/)

Use TypeScript as a strict type system, not merely JavaScript with annotations. Follow the TSConfig reference for compiler options and their interactions.

**Project-specific mandatory conventions**

- Enable strict type checking; shared compiler options live in root `tsconfig.base.json`.
- Avoid `any`; prefer precise types and `unknown` when the type is genuinely unknown.
- Avoid unnecessary type assertions and non-null assertions.
- Prefer type inference when it improves readability.
- Define clear interfaces and types for public contracts.
- Use discriminated unions where appropriate.
- Properly type asynchronous operations, errors, and external data.
- Validate runtime input independently of compile-time types; never treat TypeScript types as runtime validation.
- Keep shared types and API contracts consistent across frontend and backend.
- Avoid duplicating contracts unnecessarily.

**Context-dependent decisions**

- Use type assertions only at verified boundaries, with a comment explaining why the assertion is safe.
- Choose between interfaces and type aliases based on the modeling need; consistency within a module matters more than dogma.

## 7. Security

**Official recommendations** (Express security best practices, Node.js docs, React docs)

- Keep dependencies current and review security advisories; do not ignore reported vulnerabilities without evaluating impact.
- Use secure HTTP headers and explicit CORS configuration.
- Limit request body sizes and apply rate limiting.
- Validate and sanitize untrusted input.
- Hash passwords with a current password-hashing function; never store plaintext passwords or refresh tokens.
- Avoid exposing secrets, stack traces, or sensitive fields in responses and logs.
- Use HTTPS in production and secure cookie settings where cookies are used.
- Treat Frontend authorization as usability only; the Backend is the security boundary.

**Project-specific mandatory conventions**

- Never commit `.env` files, credentials, tokens, or private keys.
- Parse and validate all environment variables with Zod at startup.
- Redact authorization headers, cookies, passwords, password hashes, tokens, and token hashes in structured logs.
- Do not trust client-provided prices, totals, roles, or payment status.
- Do not allow customers to assign themselves the Admin role.
- Use the approved authentication, authorization, inventory-reservation, and payment rules from the approved architecture and database documentation.
- Avoid logging request bodies or secrets at any log level.

**Context-dependent decisions**

- CSRF strategy, token storage, cookie vs header transport, password-hashing cost parameters, and rate-limit storage/backends depend on deployment and threat model. Choose based on official guidance and document significant decisions.

## 8. Error Handling

**Official recommendations** (Express error handling guidance, Node.js docs)

- Handle errors where they occur; propagate errors that cannot be handled meaningfully.
- Use centralized Express error-handling middleware.
- Do not swallow errors silently.
- Distinguish operational errors from programming errors.
- Avoid leaking internal details to clients.

**Project-specific mandatory conventions**

- Throw/use the project's `AppError` for expected application errors with an HTTP status and stable error code.
- Let Zod validation errors be mapped to the standard 400 validation envelope.
- Unknown errors use the standard 500 envelope; only expose detailed error messages in development mode.
- Unknown routes return the standard 404 envelope.
- Async startup failures log a fatal error, clean up resources where possible, and exit non-zero.
- Tests should cover both success and failure envelopes for new endpoints.

**Context-dependent decisions**

- Retry/backoff policy, circuit-breaking, and dead-letter behavior belong to specific infrastructure/queue features and must follow the architecture's approved reliability decisions.

## 9. Logging and Monitoring

**Official recommendations** (Node.js diagnostics guidance, Express production guidance)

- Use structured logging suitable for production aggregation.
- Avoid logging sensitive data.
- Include enough context to diagnose requests and background jobs without logging payload secrets.
- Expose health endpoints that distinguish liveness from dependency readiness.

**Project-specific mandatory conventions**

- Use Pino for API logging and `pino-http` for request logging.
- Configure sensitive-field redaction in the logger.
- Use `LOG_LEVEL` from validated environment configuration.
- Keep `/health/live` free of external dependencies and make `/health/ready` report MongoDB and Redis connectivity.
- Readiness must not claim readiness when required dependencies are unavailable.
- Do not add Socket.IO event logging that exposes unauthenticated order data.

**Context-dependent decisions**

- Log retention, external log shipping, metrics/tracing providers, and alert thresholds depend on deployment and operational requirements.

## 10. Testing

**Official recommendations** (Node.js testing guidance, Express testing guidance, React testing guidance, Vitest documentation as used by the project)

- Test behavior and contracts, not implementation details.
- Keep unit tests fast and deterministic.
- Mock external boundaries intentionally; use integration tests for real service behavior where feasible.
- Cover error and edge cases, not only happy paths.
- Do not claim tests passed unless they were executed.

**Project-specific mandatory conventions**

- API tests use Vitest and Supertest with the Express app imported directly.
- Maintain smoke tests for health endpoints, 404 behavior, readiness behavior when dependencies are unavailable, and rate-limit enforcement.
- New backend modules require tests for validation, authorization, and error paths when implemented.
- Frontend tests should cover routing/foundation behavior when a test framework is introduced; do not add a new test stack without justification.
- Integration tests that require MongoDB/Redis must not be reported as passed when those services are unavailable; report the limitation honestly.

**Context-dependent decisions**

- Test pyramid shape, coverage targets, mocking strategy, and whether to use in-memory vs real MongoDB/Redis for integration tests depend on confidence needs, CI environment, and the approved architecture.

## 11. Performance

**Official recommendations** (Express performance best practices, Node.js docs, React docs)

- Use non-blocking code in request paths.
- Avoid unnecessary work, synchronous operations, and unbounded concurrency.
- Use caching, compression, and connection reuse only where they have a measurable benefit and do not compromise correctness or security.
- Keep React components pure and avoid redundant state/effects; let React Compiler handle safe memoization.

**Project-specific mandatory conventions**

- Do not run CPU-intensive work on the main request thread; background work belongs in the approved BullMQ/Redis infrastructure.
- Keep request body limits in place.
- Keep health endpoints lightweight and free of unnecessary dependency calls.
- Do not introduce a caching layer or optimization dependency without a concrete performance need.

**Context-dependent decisions**

- Database indexes, pagination strategy, query projections, cache invalidation, and bundle-splitting thresholds depend on measured behavior and the approved database architecture.

## 12. Maintainability

**Official recommendations** (general engineering guidance from the linked official docs)

- Prefer clear, readable code and small cohesive modules.
- Avoid duplicated logic and unnecessary abstraction.
- Keep configuration explicit and environment-aware.
- Follow framework conventions rather than fighting them.

**Project-specific mandatory conventions**

- Follow existing naming conventions and directory structure.
- Keep the modular-monolith boundaries on the Server and feature-based boundaries in each Client application.
- Shared code belongs in the appropriate workspace package; do not duplicate contracts across apps.
- Keep API contracts and shared types consistent with the approved database and architecture documentation.
- Do not add dependencies, design patterns, or abstractions without a concrete justification.
- Do not remove files merely because they appear unused; investigate first.
- Preserve approved requirements and database decisions; do not silently rewrite them.

**Context-dependent decisions**

- Module/file size thresholds, extraction of shared components, and refactoring scope depend on the task and changed code; avoid unrelated rewrites.

## 13. Documentation and Technical Decision-Making

**Official recommendations** (README/documentation practices in the linked official docs)

- Document setup, required environment variables, scripts, and verification commands.
- Keep documentation aligned with actual behavior.
- Explain non-obvious decisions and constraints.

**Project-specific mandatory conventions**

- Update the relevant documentation under `WebDev-L3-PizzaDelivery/Docs/` when technical decisions, commands, structure, or behavior change.
- Maintain a clear distinction between approved requirements/decisions and proposals; do not present unapproved proposals as requirements.
- For every significant technical decision, report:
  1. What was implemented.
  2. Why this approach was selected.
  3. Which official documentation or technical references support it.
  4. Important alternatives considered.
  5. Trade-offs and limitations.
  6. Verification results (actual commands and actual outcomes).
- Never claim a command, test, build, or verification succeeded unless it was actually executed.
- Do not create duplicate instruction files or redundant documentation copies; reference the canonical file.

**Context-dependent decisions**

- Formal ADRs, design documents, or inline comments are warranted based on the significance and reversibility of the decision.

## 14. Implementation Quality and Verification

**Project-specific mandatory conventions**

For every task:

- Follow the existing approved architecture.
- Respect established naming conventions and coding standards.
- Write maintainable, readable, testable code.
- Handle expected failure scenarios.
- Add or update appropriate tests.
- Run relevant type checks, linting, tests, and builds.
- Review the changes for security and regressions.
- Update documentation when technical decisions or behavior change.

**Verification sequence (from the project root `WebDev-L3-PizzaDelivery/`, unless the repository uses another root)**

Run the checks relevant to the change, typically: workspace validation, lint, typecheck, tests, and production build. Report exact commands and results, including unavailable services and skipped checks. Do not modify application source code as part of a documentation/instruction-only task.

These standards apply to all future work across Server, Admin, Customer, and shared Packages.
