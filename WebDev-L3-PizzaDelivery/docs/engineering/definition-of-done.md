# Definition of Done — OIBSIB

**Status:** Proposed — Requires Project Owner Approval

## 1. Purpose

This document defines the minimum completion criteria for implementation tasks, features, bug fixes, and development phases.

Writing code or completing an implementation agent's task is not sufficient to mark work as done.

Work must satisfy the approved scope, acceptance criteria, engineering standards, and verification requirements.

## 2. Scope and Requirements

Before implementation is considered complete:

- The task objective is documented.
- The implemented scope matches the approved task.
- Out-of-scope changes have not been introduced.
- Relevant requirements have been identified.
- Approved architecture decisions have been preserved.
- Approved database decisions have been preserved.
- Relevant business rules have been identified.
- Unresolved decisions have been reported.
- Acceptance criteria have been checked.

## 3. Implementation Quality

- Implementation follows the existing repository structure.
- Code follows `docs/engineering-standards.md`.
- Responsibilities are separated appropriately.
- Business logic is not improperly placed in HTTP controllers or route handlers.
- DTOs are used where required instead of exposing persistence models.
- Input validation is implemented on the backend.
- Errors follow centralized error-handling conventions.
- The standard API response envelope is preserved.
- No unrelated refactoring has been introduced.
- No unnecessary dependency or infrastructure component has been added.
- No temporary debugging code or accidental artifacts remain.

## 4. Security and Authorization

For changes that affect security-sensitive behavior:

- Authentication requirements are enforced.
- Authorization requirements are enforced on the backend.
- Resource ownership is enforced where required.
- Protected fields cannot be manipulated through client input.
- Sensitive information is not exposed in API responses.
- Sensitive information is not exposed in logs.
- Input validation is tested.
- Relevant abuse and negative cases are tested.
- Rate-limiting requirements are preserved.
- No approved security control has been weakened.

Security checks must be relevant to the changed functionality. Do not mark a security control as verified without evidence.

## 5. Database and Data Integrity

For changes that affect persistence or data workflows:

- Database changes follow the approved schema.
- Existing database constraints are preserved.
- Relevant indexes are considered.
- Validation rules are preserved.
- Transaction boundaries follow approved design.
- Idempotency requirements are preserved.
- Concurrency-sensitive behavior is considered.
- Sensitive fields are handled securely.
- Existing data compatibility is considered.
- Required migrations or migration instructions are documented.

Do not introduce a schema change without the required approval.

## 6. API Contract

For API changes:

- HTTP method and path match the approved contract.
- Request schema is documented.
- Response schema is documented.
- Authentication behavior is documented.
- Authorization behavior is documented.
- Validation behavior is documented.
- HTTP status codes are approved for the relevant scenarios.
- The standard response envelope is preserved.
- Error responses do not expose internal details.
- Contract tests cover relevant success and failure cases.
- API documentation is updated.

An undocumented or unapproved status-code change prevents completion.

## 7. Testing Requirements

Execute the tests relevant to the changed scope.

Depending on the task, required checks may include:

- Unit tests.
- Integration tests.
- API tests.
- Authorization tests.
- Validation tests.
- Error-handling tests.
- Database consistency tests.
- Idempotency tests.
- Real-time communication tests.
- End-to-end tests.
- Regression tests.

Do not require unrelated test categories when they are not applicable. Record why a category is not applicable when its relevance is unclear.

## 8. Static Checks and Build

Run the relevant project commands:

- Linting.
- Type checking.
- Build.
- Unit tests.
- Integration tests, where applicable.

For each command, record:

| Field       | Required evidence                   |
| ----------- | ----------------------------------- |
| Command     | Exact command executed              |
| Exit code   | Actual exit code                    |
| Result      | Passed, failed, blocked, or not run |
| Environment | Runtime and relevant configuration  |
| Services    | Real services, containers, or mocks |
| Limitations | Checks not covered or unavailable   |

A successful build does not prove that integration behavior works.

A test result using mocks must not be represented as proof that MongoDB, Redis, or another real service integration works.

A command that was not executed must be marked `Not Run`.

## 9. Documentation

- Relevant documentation has been updated.
- New configuration variables are documented.
- New endpoints are documented.
- Changed business behavior is documented.
- Security-sensitive behavior is documented.
- Database changes are documented.
- Known limitations are documented.
- No approved decision has been silently rewritten.

## 10. Git and Repository Safety

- Work targets the `development` branch.
- Existing user changes are preserved.
- All new files have been reviewed.
- All modified files have been reviewed.
- Untracked files have been inspected.
- No unintended files have been added.
- Final working-tree status is reported.
- Commit and push permissions have been respected.

Commit authorization does not imply push authorization.

History-rewriting operations require explicit approval.

## 11. Reviewer Acceptance

Before a task is accepted:

- The reviewer inspected the actual changes.
- The reviewer inspected new and untracked files.
- The reviewer checked scope compliance.
- The reviewer checked fixed decisions.
- The reviewer checked acceptance criteria.
- The reviewer examined verification evidence.
- The reviewer checked relevant security implications.
- All blocking issues have been resolved.
- Remaining limitations are documented.

Reviewer outcomes:

| Result         | Meaning                                                           |
| -------------- | ----------------------------------------------------------------- |
| PASS           | The reviewed scope meets its acceptance criteria.                 |
| BLOCK          | A defect, violation, or missing verification prevents acceptance. |
| NEEDS DECISION | An owner-controlled decision is unresolved.                       |

A reviewer must provide evidence for the selected outcome.

## 12. Task Completion Report

Every completed task must provide:

### Summary

- Task objective:
- Implementation summary:
- Acceptance criteria result:

### Changed Files

- Created:
- Modified:
- Deleted:

### Verification

| Check      | Command        | Exit code   | Result        |
| ---------- | -------------- | ----------- | ------------- |
| Lint       | Actual command | Actual code | Actual result |
| Type check | Actual command | Actual code | Actual result |
| Tests      | Actual command | Actual code | Actual result |
| Build      | Actual command | Actual code | Actual result |

Add or remove rows according to the checks actually required and executed.

### Environment

- Database availability:
- Redis availability:
- Other required services:
- Mocks used:
- Known limitations:

### Git

- Branch:
- Working-tree status:
- Commits:
- Push status:

### Remaining Work

- Known issues:
- Blocked items:
- Pending decisions:

### Review

- Reviewer:
- Result:
- Evidence:
- Follow-up required:

## 13. Completion Rules

A task must not be marked `Done` when:

- Required acceptance criteria are unmet.
- Required tests have failed.
- Required verification has not been executed.
- A blocking security issue remains.
- An unapproved architecture, database, business, or API change has been introduced.
- A required owner-controlled decision is unresolved.
- The implementation cannot be reviewed because relevant changes or files are missing.

Use `Blocked` or `Needs Decision` where appropriate.

## 14. Phase Completion

A development phase is complete only when:

1. All tasks included in its approved scope meet their completion criteria.
2. Required tests and checks have been executed.
3. New and modified files have been reviewed.
4. Security and data-integrity requirements have been verified where applicable.
5. Documentation has been updated.
6. Blocking issues are resolved.
7. The required reviewer has returned `PASS`.
8. Any required project-owner approval has been obtained.

A phase-level `PASS` applies only to the explicitly reviewed scope.
