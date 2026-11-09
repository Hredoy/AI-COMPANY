# Phase 2 Workforce Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Departments, versioned employee definitions, 24 seeded engineering employees, hire-from-template-with-CEO-approval, and a data-driven office (rooms, desks, avatars) shown in the 3D view and a 2D directory — roster labelled **simulated status** until Phase 4.

**Architecture:** Laravel owns org/workforce/approval/office-layout tables and REST endpoints (`/api/v1`). The web app fetches the roster and layout and renders them; status is a placeholder field set `simulated` (no fake "working" claims). Hiring creates an `approval_request`; the employee stays `pending` until a CEO approves.

**Tech Stack:** As Phase 1 (Laravel 13, PHPUnit, Postgres, React/R3F/Vitest).

**Spec:** `docs/architecture/DATABASE_DESIGN.md`, `VIRTUAL_OFFICE_DESIGN.md`, `ARCHITECTURE.md` §4; prototype reference `apps/office-prototype/js/{data,people,world}.js`.

## Global Constraints
- Employee definitions come from templates stored in the DB, never per-employee code directories.
- Employee IDs exactly: SE-001..004, BE-001..004, FE-001..004, UX-001..002, APP-001..004, DEVOPS-001..002, QA-001..004 (24 total).
- Hierarchy lives in `reporting_lines`; no hardcoded org structure; cycles rejected.
- Prompt/permission/model changes create a new `employee_prompts` version and need approval; an employee can never change its own.
- Avatar = appearance parameters only; never infer gender from names.
- Office status shown as `simulated` in UI until real events exist (Phase 4); never render "working"/"completed" from placeholder data.
- Write endpoints require role `ceo`/`admin`; hire approval requires `ceo`; every write is audited.

## Review Focus
- Two hires approved concurrently must not get the same employee ID.
- Approving the same hire request twice must not create two employees.
- Reporting line creating a cycle (A→B→A) → 422.
- Deactivating a department that still has active employees → 409.
- Non-CEO approving a hire → 403 + audit entry.
- Office layout with two workstations assigned to one employee → rejected.
- Web shows a clear empty state when the roster is empty (no crash).

## File Structure
```
apps/api/database/migrations/*  (departments, reporting_lines, employee_templates, employees, employee_prompts, employee_skills, approval_requests, office_rooms, office_workstations, employee_avatars)
apps/api/app/Models/{Department,Employee,EmployeeTemplate,EmployeePrompt,ApprovalRequest,OfficeRoom,Workstation,EmployeeAvatar}.php
apps/api/app/Services/{EmployeeIdGenerator,HireService,OrgGraph}.php
apps/api/app/Http/Controllers/{DepartmentController,EmployeeController,HireController,ApprovalController,OfficeController}.php
apps/api/database/seeders/{DepartmentSeeder,TemplateSeeder,WorkforceSeeder,OfficeSeeder}.php
packages/shared-types/src/{workforce,office}.ts
apps/web/src/{views/Directory.tsx,office/layout.ts,office/Avatar.tsx,office/Room.tsx}
```

---

### Task 1: Departments and reporting lines
**Files:** migrations `departments` (uuid, key unique, name, status), `reporting_lines` (employee_id unique, manager_id); `OrgGraph`; `DepartmentController`; Test `tests/Feature/DepartmentTest.php`, `OrgGraphTest.php`.
**Interfaces:** Produces `OrgGraph::assertNoCycle(string $employeeId, ?string $managerId): void` (throws ValidationException); `GET/POST/PATCH /api/v1/departments`.
- [ ] Failing tests: `ceo_can_create_department`, `viewer_cannot_create_department_403_audited`, `deactivating_department_with_active_employees_returns_409`, `reporting_line_cycle_rejected_422`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Employees, templates, versioned prompts
**Files:** migrations `employee_templates` (key, role, department_key, default_skills jsonb, default_tools jsonb, model_profile, permission_profile, system_prompt), `employees` (employee_id unique, name, role, department_id, seniority, status `pending|active|inactive`, template_id, manager_id, budget_limit_cents), `employee_prompts` (employee_id, version, prompt, status `proposed|approved`, unique(employee_id,version)), `employee_skills` (employee_id, skill, score nullable, evidence_count); `EmployeeIdGenerator`; Test `EmployeeTest.php`, `EmployeeIdGeneratorTest.php`.
**Interfaces:** `EmployeeIdGenerator::next(string $prefix): string` → `BE-005` (race-safe via per-prefix advisory lock in a transaction); `PATCH /employees/{id}/prompt` creates a `proposed` version, never mutates the active one.
- [ ] Failing tests: `next_id_increments_per_prefix`, `concurrent_generation_never_duplicates` (two connections/lock test), `prompt_change_creates_proposed_version_and_leaves_active_unchanged`, `employee_cannot_change_own_prompt`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: Approval requests and hire flow
**Files:** migration `approval_requests` (type, payload jsonb, status `pending|approved|rejected`, requested_by, decided_by, decided_at, unique idempotency_key); `HireService`; `HireController` (`POST /employees/hire {template_key, name?, seniority, manager_id, instruction?}`), `ApprovalController` (`POST /approvals/{id}/approve|reject`); Test `HireTest.php`.
**Interfaces:** `HireService::propose(array $spec): ApprovalRequest` (generates job description/skills/prompt/KPIs/cost estimate from the template, creates `pending` employee); `HireService::approve(ApprovalRequest, User $ceo): Employee` (idempotent).
- [ ] Failing tests: `hire_creates_pending_employee_and_approval`, `employee_inactive_until_ceo_approves`, `non_ceo_approve_returns_403_audited`, `approving_twice_creates_one_employee`, `proposer_cannot_approve_own_request`.
- [ ] Run (FAIL) → implement (single transaction, row lock on request) → run (PASS) → commit.

### Task 4: Seed departments, templates and 24 employees
**Files:** the four seeders; Test `WorkforceSeedTest.php`.
- [ ] Failing tests: `seeds_exactly_24_employees_with_expected_ids_and_counts_per_prefix`, `every_employee_has_distinct_role_specific_prompt`, `senior_engineers_have_expected_focus` (SE-001 backend arch, SE-002 frontend, SE-003 mobile, SE-004 full-stack), `reseeding_is_idempotent`.
- [ ] Run (FAIL) → implement seeders (prompts are role-specific text; names are neutral placeholders flagged in docs) → run (PASS) → commit.

### Task 5: Office layout and avatars
**Files:** migrations `office_rooms` (key, name, kind, department_id nullable, bounds jsonb, accent), `office_workstations` (room_id, slot, position jsonb, employee_id nullable unique), `employee_avatars` (employee_id unique, params jsonb); `OfficeController` (`GET /office/layout`, `GET /office/roster`); `OfficeSeeder` (rooms ported from prototype floor plan + SQA/Security rooms; desks for all 24); Test `OfficeTest.php`.
**Interfaces:** roster item `{employee_id, name, role, department_key, avatar:{skin,hair,hairStyle,shirt,tie,pants,glasses,headset}, workstation:{room_key,slot}|null, status:"simulated"}`.
- [ ] Failing tests: `layout_returns_rooms_and_workstations`, `roster_has_24_with_avatar_and_desk`, `two_workstations_for_one_employee_rejected`, `roster_status_is_never_working_or_completed`, `layout_requires_auth`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 6: Shared types, 2D directory, 3D rooms and avatars
**Files:** `packages/shared-types/src/{workforce,office}.ts`; web `office/layout.ts` (pure `layoutToScene(layout): SceneModel`), `office/Room.tsx`, `office/Avatar.tsx` (procedural primitives ported from `people.js`, static pose `sit`), `views/Directory.tsx`; update `Office.tsx`/`CommandCenter.tsx`; Tests.
- [ ] Failing tests: `layoutToScene_places_every_workstation_inside_its_room_bounds`, `Directory_renders_24_employees_grouped_by_department`, `Directory_shows_empty_state_when_roster_is_empty`, `Directory_labels_status_as_simulated`.
- [ ] Run (FAIL) → implement → run (PASS).
- [ ] Run API+web, log in, confirm rooms/avatars render and directory lists 24 (report honestly whether visually verified). Commit.

### Task 7: Phase 2 gate
- [ ] Run `php artisan test`, `pnpm -r test`, `pnpm -r build`, `scripts/health.ps1`; update `DEVELOPMENT_STATUS.md` and `DATABASE_DESIGN.md` with the real columns; commit.

## Self-Review
- Coverage: departments, hierarchy, templates, hire+approval, 24 seed, versioned prompts, rooms/desks/avatars, 2D+3D views, simulated labelling all mapped. Skills evidence scoring, availability, performance tables are deferred to later phases (need real task data).
- Names are placeholders chosen by me; replace freely.
