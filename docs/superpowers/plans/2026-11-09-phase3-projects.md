# Phase 3 Multi-Project Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Independent projects with repositories, environments, membership-based access, cross-project dependencies, enforced budgets, worktree locks, and a portfolio view — all backed by real data.

**Architecture:** Laravel owns project metadata and the isolation/budget/lock services; later services (orchestrator, worker-manager) call these through the API. Isolation is decided in one place (`ProjectAccess`) and every denial is audited. No demo projects are seeded: projects are created through the API/UI.

**Tech Stack:** As Phase 2.

**Spec:** `docs/architecture/MULTI_PROJECT` section of `ARCHITECTURE.md` §5, `DATABASE_DESIGN.md`, master prompt §4, §15, §16.

## Global Constraints
- An employee may touch a project only if it has a `project_members` row; no membership = denied + audited (`project.access.denied`).
- A repository working directory is never used by two live sessions: partial unique index on `(repository_id, path) WHERE released_at IS NULL`.
- Budget amounts are integer cents; `pause_on_exceed` blocks new execution once `spent >= limit` and records `budget.exceeded` in the audit log.
- Budget increases above the per-budget threshold percent require a CEO-approved `approval_requests` row (type `budget_increase`); a CEO may apply directly.
- Project dependencies form a DAG (cycles rejected, no self-dependency).
- Protected branches default to `["main"]`; production environments always have `requires_approval = true`.
- No credentials in these tables; repositories store only provider, `owner/name`, default branch, `secret_ref` (nullable pointer).
- Write endpoints: roles `ceo`/`admin`; reads: any authenticated role. All writes audited.

## Review Focus
- Employee requests access to a project it is not a member of → denied, audited, no data returned.
- Dependency cycle across three projects (A→B→C→A) → 422.
- Spend recorded concurrently must not lose updates (atomic increment).
- Budget exactly at limit blocks new execution; one cent below does not.
- Two sessions acquiring the same worktree path → second refused; released path can be re-acquired.
- Production environment created with `requires_approval=false` is forced to true.
- Portfolio page with zero projects shows an empty state, not a crash or fake rows.

## File Structure
```
apps/api/database/migrations/*  (projects, project_repositories, project_environments, project_members, project_dependencies, project_budgets, worktree_locks)
apps/api/app/Models/{Project,ProjectRepository,ProjectEnvironment,ProjectMember,ProjectDependency,ProjectBudget,WorktreeLock}.php
apps/api/app/Services/{ProjectAccess,ProjectGraph,BudgetService,WorktreeLocks}.php
apps/api/app/Http/Controllers/{ProjectController,ProjectMemberController,ProjectDependencyController,BudgetController,WorktreeController}.php
packages/shared-types/src/index.ts  (+ Project types)
apps/web/src/views/Portfolio.tsx, apps/web/src/views/Portfolio.test.tsx
```

---

### Task 1: Projects, repositories, environments
**Files:** migrations; models; `ProjectController` (`GET/POST /projects`, `GET/PATCH /projects/{project}`, `POST /projects/{project}/repositories`, `POST /projects/{project}/environments`); Test `tests/Feature/ProjectTest.php`.
**Interfaces:** project `{id,key,name,status(active|paused|completed|archived),priority(1-5),deadline,instructions}`; `POST` repository `{provider:"github",full_name:"owner/name",default_branch?,protected_branches?}`.
- [ ] Failing tests: `ceo_creates_project`, `duplicate_key_422`, `viewer_cannot_create_403_audited`, `repository_requires_owner_slash_name_422`, `protected_branches_default_to_main`, `production_environment_forces_requires_approval`, `project_detail_includes_repositories_and_environments`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Membership and access isolation
**Files:** migration `project_members` (project_id, employee_id, role, unique pair); `ProjectAccess`; `ProjectMemberController` (`PUT/DELETE /projects/{project}/members/{employee}`), `GET /projects/{project}/access/{employee}`; Test `ProjectAccessTest.php`.
**Interfaces:** `ProjectAccess::check(Employee $e, Project $p): bool` (records audit `project.access.denied` when false); access endpoint returns `{allowed:bool}` only.
- [ ] Failing tests: `member_is_allowed`, `non_member_denied_and_audited`, `pending_or_inactive_employee_denied_even_if_member`, `removing_member_revokes_access`, `access_endpoint_returns_no_project_data_when_denied`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: Cross-project dependencies
**Files:** migration `project_dependencies` (project_id, depends_on_project_id, note; unique pair; check not equal); `ProjectGraph::assertNoCycle`; `ProjectDependencyController` (`POST/DELETE /projects/{project}/dependencies`, `GET /projects/{project}/dependencies`); Test `ProjectDependencyTest.php`.
- [ ] Failing tests: `adds_dependency`, `self_dependency_422`, `three_project_cycle_422`, `lists_upstream_and_downstream`, `duplicate_dependency_is_idempotent`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 4: Budgets
**Files:** migration `project_budgets` (project_id unique, limit_cents, spent_cents, alert_threshold_pct default 80, increase_threshold_pct default 10, pause_on_exceed default true); `BudgetService`; `BudgetController` (`PUT /projects/{project}/budget`, `POST /projects/{project}/budget/spend`, `GET /projects/{project}/budget`); Test `BudgetTest.php`.
**Interfaces:** `BudgetService::record(Project, int $cents, string $idempotencyKey): void` (atomic `spent_cents = spent_cents + ?`); `BudgetService::canStart(Project): bool`; audit actions `budget.alert` (crossing alert threshold once) and `budget.exceeded`.
- [ ] Failing tests: `canStart_false_exactly_at_limit_true_one_cent_below`, `exceeding_records_audit_and_blocks`, `alert_recorded_once_when_threshold_crossed`, `same_idempotency_key_counts_once`, `admin_increase_above_threshold_creates_approval_not_change`, `ceo_increase_applies_directly`, `ceo_approving_budget_increase_applies_it`, `pause_on_exceed_false_does_not_block`.
- [ ] Run (FAIL) → implement (spend ledger table `budget_spend_entries` for idempotency) → run (PASS) → commit.

### Task 5: Worktree locks
**Files:** migration `worktree_locks` (repository_id, path, holder_employee_id, session_ref nullable, acquired_at, released_at; partial unique index live rows); `WorktreeLocks::acquire/release`; `WorktreeController` (`POST /repositories/{repo}/worktrees`, `DELETE /worktrees/{lock}`); Test `WorktreeLockTest.php`.
**Interfaces:** `acquire(ProjectRepository, string $path, Employee): WorktreeLock` throws `WorktreeBusy` (409); requires `ProjectAccess::check`.
- [ ] Failing tests: `second_acquire_same_path_409`, `release_then_reacquire_ok`, `different_paths_same_repo_ok`, `non_member_cannot_acquire_403_audited`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 6: Portfolio view
**Files:** shared types; `apps/web/src/views/Portfolio.tsx` (+ create-project form, budget bars, deadline, dependency list) wired into Command Center; tests.
- [ ] Failing tests: `Portfolio_shows_empty_state_for_no_projects`, `Portfolio_renders_budget_usage_percent_from_data`, `Portfolio_flags_projects_over_budget`, `create_project_form_shows_server_validation_error`.
- [ ] Run (FAIL) → implement → run (PASS) → live check via curl; commit.

### Task 7: Phase 3 gate
- [ ] Run all suites/build/health; scenario check: create three projects with different repos via API, verify cross-membership denial and independent budgets; update `DEVELOPMENT_STATUS.md` and `DATABASE_DESIGN.md`; commit.

## Self-Review
- Coverage: portfolio, repos, environments, isolation, dependencies, budgets, worktree safety. Project documents, per-project secrets, and parent/child task links need tasks/Plane (Phase 6) and the credential store (hardening).
- Memory isolation is enforced when memory exists (Phase 8) through `ProjectAccess`; this phase only supplies the check.
