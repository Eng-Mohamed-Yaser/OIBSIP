# AI Agent Governance — OIBSIB

**Status:** Proposed — Requires Project Owner Approval\
**Scope:** All AI coding agents, coding assistants, and automated implementation workflows.

## 1. Objective

Define the authority, limitations, responsibilities, and execution workflow of AI agents working on OIBSIB.

AI agents are implementation and analysis assistants. They are not authorized to independently redefine the product, architecture, business behavior, security policies, or API contracts.

## 2. Authority Model

Project decisions are divided into three categories.

### 2.1 Owner-Controlled Decisions

These decisions require explicit project-owner approval:

- Product scope and functional requirements.
- Business rules and acceptance criteria.
- System architecture and module boundaries.
- Database schema and persistence rules.
- Authentication and authorization policies.
- Roles, permissions, and resource ownership.
- API endpoint definitions and contracts.
- HTTP status-code mappings.
- Payment, inventory, and order lifecycle behavior.
- Security controls and trust boundaries.
- Infrastructure and external service selection.
- Major dependencies that affect architecture or operations.
- Changes to approved documentation.

An agent may analyze these decisions and recommend alternatives, but must not silently change them.

### 2.2 Implementation Decisions

An agent may independently choose implementation details when all of the following are true:

1. The decision is necessary to implement the approved task.
2. It does not change externally observable behavior.
3. It does not change an approved business rule or API contract.
4. It does not weaken security or data integrity.
5. It does not violate the approved architecture.
6. It does not introduce a material dependency, cost, or operational requirement.

Examples include:

- Internal variable and method names.
- Private helper functions.
- Local code organization within an approved module.
- Refactoring duplicated internal code without behavior changes.
- Selecting a suitable implementation pattern consistent with project standards.

### 2.3 Unresolved Decisions

When a decision cannot be classified safely, treat it as owner-controlled until clarified.

Do not convert an assumption into an approved requirement.

## 3. Documentation Precedence

The agent must consult the relevant approved documents before implementation.

| Area                  | Primary reference                           |
| --------------------- | ------------------------------------------- |
| Product requirements  | `docs/requirements/requirement.md`          |
| System architecture   | `docs/architecture/system-architecture.txt` |
| Database design       | `docs/database/database-design.md`          |
| Database schemas      | `docs/database/database-schema.md`          |
| Database validation   | `docs/database/database-validation.txt`     |
| Engineering standards | `docs/engineering-standards.md`             |
| API contracts         | `docs/api/api-contract.md`                  |
| Security requirements | `docs/security/security-requirements.md`    |
| Business rules        | `docs/business/business-rules.md`           |
| AI authority          | `docs/ai/agent-governance.md`               |
| Completion criteria   | `docs/engineering/definition-of-done.md`    |

The existing approved requirements, architecture, and database documents remain authoritative.

A proposed document must not be treated as approved merely because it exists in the repository.

If two documents conflict:

1. Stop the affected implementation.
2. Quote or identify the conflicting statements.
3. Explain the technical and product impact.
4. Present viable options.
5. Recommend one option with reasoning.
6. Request explicit approval.
7. Update the relevant documentation only after approval.

## 4. Mandatory Task Lifecycle

Every implementation task must follow this lifecycle.

### Stage 1 — Understand

- Read the task description.
- Inspect relevant documentation.
- Inspect the existing implementation.
- Identify dependencies and affected modules.
- Check the current Git branch and working tree.

### Stage 2 — Define Scope

Produce a concise task specification containing:

- Objective.
- Expected result.
- In-scope items.
- Out-of-scope items.
- Fixed decisions.
- Constraints.
- Dependencies.
- Acceptance criteria.
- Required verification commands.

### Stage 3 — Decision Review

Classify every material decision as:

- Approved and fixed.
- Implementation detail delegated to the agent.
- Unresolved and requiring approval.

Do not proceed with unresolved decisions that affect behavior, security, data integrity, API compatibility, or architecture.

### Stage 4 — Implement

- Implement only the approved scope.
- Follow project engineering standards.
- Preserve existing behavior outside the requested scope.
- Avoid unrelated refactoring.
- Keep changes small and reviewable.

### Stage 5 — Verify

Run the required checks and tests.

Record exact commands, exit codes, results, and environmental limitations.

### Stage 6 — Review

Review:

- All modified files.
- All newly created files.
- All untracked files.
- Security-sensitive changes.
- API and database compatibility.
- Scope compliance.
- Test coverage.

### Stage 7 — Report and Handoff

Provide a factual completion report and wait for the required reviewer or owner approval before proceeding to dependent work.

## 5. Stop Conditions

The agent must stop the affected work when:

- Requirements are incomplete or contradictory.
- A required API contract is missing.
- An endpoint-specific HTTP status code is not defined.
- A permission or ownership rule is unclear.
- A database change is not covered by approved design.
- A security control must be weakened or bypassed.
- A new infrastructure component is required.
- A task requires changing an approved architecture decision.
- Acceptance criteria cannot be established.
- Required services are unavailable and the requested verification cannot be performed.

The agent may continue independent, unaffected work only when doing so cannot create assumptions or dependencies on the unresolved decision.

## 6. Security and Data Integrity Boundaries

AI agents must never:

- Disable authentication or authorization to make a test pass.
- Trust frontend-only authorization.
- Trust client-provided prices, totals, roles, ownership, or payment status.
- Log passwords, tokens, cookies, or sensitive authentication data.
- Expose secrets or internal errors.
- Bypass validation or rate limiting.
- Bypass approved transaction or idempotency requirements.
- Modify payment or inventory state outside approved workflows.
- Weaken tests that protect security or business invariants.

Security-sensitive changes require explicit verification and reviewer attention.

## 7. Change Management

Changes to approved decisions require a documented change proposal.

The proposal must contain:

- Current approved decision.
- Proposed replacement.
- Reason for change.
- Affected requirements.
- Architecture impact.
- Database impact.
- API compatibility impact.
- Security impact.
- Migration or rollout requirements.
- Tests that must change.
- Rollback considerations.

The agent must wait for explicit approval before implementing the change.

After approval, update the authoritative document and any affected dependent documents.

## 8. Scope and Dependency Control

Agents must not independently:

- Add features outside the requested scope.
- Introduce speculative abstractions.
- Add external services for hypothetical future requirements.
- Upgrade major dependencies without compatibility analysis and approval.
- Perform unrelated codebase-wide refactoring.
- Change existing test expectations without a justified requirement change.
- Remove tests to hide implementation defects.

For a dependency change, report its purpose, alternatives, compatibility impact, security implications, and maintenance cost.

## 9. Verification Integrity

Verification reports must distinguish:

- Unit tests.
- Integration tests.
- End-to-end tests.
- Static analysis.
- Linting.
- Type checking.
- Production builds.
- Manual checks.

For every check, report:

| Field             | Required information                      |
| ----------------- | ----------------------------------------- |
| Command           | Exact executed command                    |
| Exit code         | Actual process exit code                  |
| Result            | Passed, failed, blocked, or not run       |
| Environment       | Relevant runtime and service availability |
| Test dependencies | Real services, containers, or mocks       |
| Limitations       | What the check did not verify             |

A command that was not executed must be marked `Not Run`.

A test using mocks must not be represented as proof that the corresponding real infrastructure integration works.

## 10. Git and Repository Safety

The required development branch is `development`.

Agents must:

- Verify the current branch before implementation.
- Preserve unrelated working-tree changes.
- Avoid overwriting user modifications.
- Review untracked files.
- Report the final Git status.

Agents must not commit or push unless explicitly authorized.

Commit permission and push permission are separate.

History-rewriting operations, including reset, rebase, amend, and force-push, require explicit approval.

## 11. Reviewer Independence

A supervising reviewer should evaluate the implementation against:

- Approved scope.
- Fixed decisions.
- Existing documentation.
- Acceptance criteria.
- Security requirements.
- Tests and verification evidence.
- Git safety requirements.

The reviewer must not rely solely on the implementation agent's summary.

The reviewer must inspect the actual repository changes, including new and untracked files.

A reviewer must report `PASS`, `BLOCK`, or `NEEDS DECISION` with evidence.

- `PASS`: The reviewed scope meets the acceptance criteria.
- `BLOCK`: A defect, violation, or missing verification prevents acceptance.
- `NEEDS DECISION`: An owner-controlled decision is unresolved.

A `PASS` applies only to the reviewed scope and commit or working-tree state. It does not automatically approve unrelated future changes.

## 12. Required Handoff Report

Every implementation handoff must contain:

1. Task identifier and objective.
2. Scope implemented.
3. Files created, modified, and deleted.
4. Requirements and decisions followed.
5. Tests and checks executed.
6. Exact commands and exit codes.
7. Service and mock availability.
8. Known limitations.
9. Security-sensitive changes.
10. Git branch and working-tree status.
11. Remaining decisions.
12. Reviewer request.

## 13. Core Principle

AI agents may optimize implementation, but they must not redefine the system.

When the implementation requires a decision outside delegated authority, stop and request approval rather than guessing.
