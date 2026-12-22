# Project AI Agent Instructions

This repository contains the **OIBSIP Online Pizza Ordering System**. The application monorepo is rooted at `WebDev-L3-PizzaDelivery/`; run project commands from that directory unless a task requires otherwise. Detailed technology standards are maintained in `WebDev-L3-PizzaDelivery/Docs/engineering-standards.md` (also configured through `opencode.json`).

These instructions are mandatory for every AI-assisted task in this repository.

## 1. Instruction Loading

Before starting any task:

1. Read this root `AGENTS.md`.
2. Read `WebDev-L3-PizzaDelivery/Docs/engineering-standards.md`.
3. Inspect the relevant project documentation under `WebDev-L3-PizzaDelivery/Docs/`.
4. Inspect existing implementation before modifying it.
5. Respect previously approved architectural and database decisions.
6. Identify the installed technology and dependency versions from `package.json`, workspace `package.json` files, and `package-lock.json`.

Do not overwrite or discard existing work. Inspect `git status` before making modifications.

## 2. Official Documentation First

Use official, version-compatible documentation and recommended practices. Use documentation matching the installed versions whenever possible.

- **Node.js**
  - https://nodejs.org/docs/latest/api/
  - https://nodejs.org/learn
- **Express.js**
  - https://expressjs.com/
  - https://expressjs.com/en/advanced/best-practice-security.html
  - https://expressjs.com/en/advanced/best-practice-performance.html
- **React**
  - https://react.dev/
  - https://react.dev/reference/rules
- **React Compiler**
  - https://react.dev/learn/react-compiler
- **TypeScript**
  - https://www.typescriptlang.org/docs/
  - https://www.typescriptlang.org/tsconfig/

Do not blindly apply examples from older versions. Do not use deprecated APIs or patterns without a documented technical justification.

## 3. Independent Engineering Judgment

Do not blindly implement suggested approaches. Evaluate technical decisions independently.

If a suggested approach is incorrect, outdated, insecure, unnecessarily complex, or inferior to an established alternative:

1. Explain the problem.
2. Explain the consequences.
3. Identify the better approach.
4. Support important decisions with official documentation or reliable technical references.

Prioritize correctness, security, maintainability, performance, scalability, simplicity, and compatibility. Never introduce abstractions, design patterns, or dependencies without a concrete justification.

## 4. Project Architecture

Respect the approved architecture defined in `WebDev-L3-PizzaDelivery/Docs/architecture/system-architecture.txt`:

- Monorepo managed with npm workspaces.
- **Client/Admin** (`WebDev-L3-PizzaDelivery/apps/client/admin`): Independent React + TypeScript application.
- **Client/Customer** (`WebDev-L3-PizzaDelivery/apps/client/customer`): Independent React + TypeScript application.
- **Server** (`WebDev-L3-PizzaDelivery/apps/server`): Node.js + Express + TypeScript backend.
- **Packages** (`WebDev-L3-PizzaDelivery/packages/`): Shared packages (`shared-types`, `api-contracts`, `shared-config`).
- MongoDB + Mongoose.
- Redis + BullMQ.
- Socket.IO.
- Modular Monolith backend architecture.
- Feature-based frontend architecture.

Do not change architectural decisions without explaining the reason and obtaining approval for significant changes. Preserve approved requirements and database decisions in `WebDev-L3-PizzaDelivery/Docs/`.

## 5. React Compiler

React Compiler is part of the approved frontend setup.

- Ensure it is correctly configured in both Admin and Customer applications.
- Follow official React Compiler integration documentation.
- Follow the Rules of React.
- Avoid unnecessary manual memoization.
- Do not add `useMemo`, `useCallback`, or `memo` mechanically.
- Verify compiler integration rather than assuming installation means it works.

## 6. TypeScript

- Use strict TypeScript configuration.
- Avoid `any`.
- Prefer `unknown` for genuinely unknown values.
- Use precise types and discriminated unions where appropriate.
- Avoid unnecessary type assertions.
- Validate external data at runtime.
- Keep shared types and API contracts consistent.
- Never treat TypeScript types as runtime validation.

## 7. Git Rules

- Work exclusively on the `development` branch.
- Never commit directly to `main`.
- Never merge into `main`.
- Do not commit or push unless explicitly requested.
- Do not overwrite unrelated changes.
- Inspect `git status` before making modifications.

If the current branch is not `development`, stop and report the issue before modifying files.

## 8. Implementation and Verification

For every task:

- Follow existing naming conventions.
- Write readable, maintainable, testable code.
- Handle errors and edge cases.
- Apply appropriate security practices.
- Add or update tests.
- Run relevant TypeScript checks.
- Run linting and builds where applicable.
- Review modified files for regressions.
- Update documentation when necessary.

Never claim that a command, test, build, or verification succeeded unless it was actually executed.

## 9. No Unapproved Scope Creep

- Do not implement business modules or features unless the task explicitly requests them.
- Do not introduce unnecessary dependencies or architectural complexity.
- Preserve approved documentation and configuration unless a change is required by the task.
