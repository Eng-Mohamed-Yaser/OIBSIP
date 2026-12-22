# AI Agent Instructions — OIBSIB

## 1. Purpose

This file defines the mandatory working rules for AI agents operating in the OIBSIB repository.

Its purpose is to ensure that implementation work follows approved project requirements, architecture, database decisions, security requirements, API contracts, and engineering standards.

These instructions apply to all AI agents and automated coding tools working in this repository.

## 2. Source of Truth and Document Authority

Before making changes, inspect the relevant project documentation.

The following documents are authoritative for their respective areas:

- `docs/requirements/requirement.md` — approved functional requirements, non-functional requirements, and business rules.
- `docs/architecture/system-architecture.txt` — approved system architecture and architectural constraints.
- `docs/database/database-design.md` — approved database design decisions.
- `docs/database/database-schema.md` — database schemas and data constraints.
- `docs/database/database-validation.txt` — database validation rules.
- `docs/engineering-standards.md` — coding, security, testing, and engineering standards.
- `docs/backend-fundations/backend-foundation.md` — implemented backend foundation and its documented status.
- `docs/backend-fundations/infrastructure-readiness.md` — infrastructure readiness findings and limitations.
- `docs/ai/agent-governance.md` — AI agent authority boundaries and workflow.
- `docs/api/api-contract.md` — approved API contracts, when populated and approved.
- `docs/security/security-requirements.md` — security requirements and verification mapping.
- `docs/business/business-rules.md` — business rule register and verification mapping.
- `docs/engineering/definition-of-done.md` — completion and verification criteria.

If two documents appear to conflict, do not silently choose one. Stop the affected work, identify the conflicting statements, explain their impact, and request an explicit decision from the project owner.

A newer document does not automatically override an older approved decision unless the change is explicitly approved and recorded.

## 3. Fixed Project Constraints

The following constraints must not be changed by an AI agent:

- All development work must target the `development` branch.
- Never use `main` as the development target.
- Preserve the approved Modular Monolith architecture.
- Preserve the approved Monorepo structure.
- Keep Customer and Admin applications separate.
- Use TypeScript across the approved frontend and backend scope.
- Preserve the approved database technology and database design.
- Preserve approved authentication, authorization, payment, inventory, and order workflows.
- Do not introduce Microservices or replace approved infrastructure without explicit approval.
- Do not introduce a new external service, infrastructure component, or major dependency without approval when it changes the approved architecture, security model, operational requirements, or project cost.

These constraints do not authorize an agent to invent missing implementation details.

## 4. Decision Authority

The project owner is the authority for decisions that affect:

- Functional requirements.
- Business rules.
- User roles and permissions.
- Authentication and authorization behavior.
- API request and response contracts.
- HTTP status-code mappings.
- Database schema and persistence behavior.
- Payment and inventory workflows.
- Security policies and trust boundaries.
- Architecture and infrastructure.
- Scope, priorities, and acceptance criteria.

An AI agent may choose implementation details only when they do not change an approved external behavior, business rule, API contract, security boundary, or architectural decision.

## 5. Prohibited Autonomous Changes

An AI agent must not independently:

- Add, remove, or modify business rules.
- Change role names, permission boundaries, or ownership rules.
- Change an API endpoint's method, path, request schema, response schema, or HTTP status code.
- Change authentication or token lifecycle behavior.
- Change payment state transitions or payment verification requirements.
- Change inventory reservation, deduction, or restoration rules.
- Change database collections, fields, indexes, or constraints when these are part of an approved design.
- Replace an approved technology or infrastructure component.
- Weaken validation, authorization, rate limiting, or security controls.
- Expose internal errors, secrets, tokens, or sensitive data.
- Add hidden fallback behavior that changes system behavior.
- Silently change test expectations to make an implementation pass.
- Delete existing tests merely because they fail.
- Mark incomplete or unverified work as complete.

## 6. Required Workflow Before Implementation

Before starting a task, the agent must:

1. Read the relevant requirements and approved design documents.
2. Inspect the current repository structure and implementation.
3. Identify the exact task scope.
4. Identify fixed decisions and constraints.
5. Identify dependencies and affected modules.
6. Define expected changes and acceptance criteria.
7. Identify tests and verification commands.
8. Report any missing or conflicting decisions.

The agent must not begin implementation when a missing or conflicting decision could materially affect the system's behavior, security, data integrity, or API compatibility.

## 7. Stop-and-Ask Conditions

Stop the affected work and request a decision when:

- A requirement is ambiguous.
- Two approved documents conflict.
- An API behavior is not specified.
- An HTTP status code is not approved for the affected endpoint and scenario.
- A role or permission boundary is unclear.
- A database change is required but not covered by approved design.
- A security trade-off is required.
- A new dependency or infrastructure component is necessary.
- An implementation requires changing an approved business rule.
- The acceptance criteria cannot be determined from the available documentation.

The report must include:

- The unresolved question.
- The relevant existing documentation.
- The available options.
- The agent's recommendation and reasoning.
- The impact of each option.
- The exact approval required.

Do not implement the affected decision before approval.

## 8. Implementation Rules

- Follow the existing project structure and established conventions.
- Keep business logic out of HTTP controllers and route handlers.
- Keep persistence concerns separate from business logic.
- Validate untrusted input on the backend.
- Enforce authentication and authorization on the backend.
- Treat frontend authorization as a usability mechanism, not a security boundary.
- Use the existing standard response envelope.
- Use centralized error handling.
- Do not expose stack traces or internal implementation details in production responses.
- Do not trust client-provided prices, totals, roles, ownership, or payment status.
- Do not bypass approved transaction, idempotency, or inventory rules.
- Avoid unrelated refactoring and scope expansion.

## 9. Testing and Verification

The agent must execute the relevant checks rather than merely inspect or assume their result.

For every reported check, include:

- Exact command.
- Exit code.
- Actual result.
- Whether the check used real services or mocks.
- Any unavailable dependencies or environmental limitations.

Do not claim that tests, type checks, linting, or builds passed unless they were actually executed successfully.

Do not report integration tests as passing when required services such as MongoDB or Redis were unavailable or replaced by mocks, unless the test scope explicitly permits those mocks.

New and modified files must be reviewed, including untracked files. Reviewing only `git diff` is insufficient when new files are not tracked.

## 10. Git Safety

- Work only on `development`.
- Do not switch to `main` to perform development work.
- Do not create commits unless explicitly authorized.
- Do not push unless explicitly authorized.
- Authorization to commit does not imply authorization to push.
- Do not run `reset`, `rebase`, `amend`, `force-push`, or other history-rewriting operations without explicit approval.
- Do not discard or overwrite existing user changes.
- Inspect the working tree before and after implementation.
- Report all created, modified, deleted, staged, and committed files accurately.

## 11. Scope Control

Implement only the requested task and its necessary dependencies.

Do not:

- Add unrelated features.
- Expand MVP scope without approval.
- Perform speculative refactoring.
- Add optional infrastructure for hypothetical future needs.
- Change unrelated modules to improve personal preference.
- Continue to the next implementation phase before the current phase meets its acceptance criteria and receives the required review.

## 12. Completion Report

At the end of a task, provide:

1. Implemented changes.
2. Files created, modified, or deleted.
3. Requirements and decisions followed.
4. Tests and checks actually executed.
5. Exact commands and exit codes.
6. Environmental limitations.
7. Known issues and remaining work.
8. Git status and branch.
9. Any decisions still requiring project-owner approval.

A task is not complete merely because code has been written.
