# Phase 6 Orchestrator, Tasks, Assignment, Plane Boundary — Implementation Plan

> **For agentic workers:** execute inline task-by-task with TDD (failing test first, watch it fail, then implement). Steps use checkbox syntax.

**Goal:** Tasks become first-class: created by the CEO/admin/manager (or arriving from Plane), planned, assigned (explicit CEO > explicit manager > automatic), dispatched to the Phase 5 runtime, and their status follows the real agent session. Plane stays the task source of truth for tasks that originate there; the platform holds execution metadata only. The workstation/Tasks UI shows tasks.

**Defaults chosen (user said "proceed with defaults"; each is my call):**
- Orchestrator logic lives in Laravel (`TaskService`, `AssignmentService`, `TaskDispatcher`), not a new Node service. A separate `services/orchestrator` is only worth it when LLM planning arrives. **No LLM "CTO" planning in this phase**: a plan is text supplied by a person; assigning without a plan records an implicit plan (the description) so nothing pretends to have been planned by an AI.
- Auto assignment is rules-based and explainable: candidate = active employee, member of the project, in the department for the task class (`coding` → engineering, `qa` → qa), not the task's previous failed assignee when others exist; rank by fewest open assigned tasks, then seniority (senior > mid > junior), then employee id. Every decision stores its reason.
- Plane access goes through a `PlaneClient` interface with a `FakePlaneClient` (tests) and an `HttpPlaneClient` whose REST paths are **unverified until a live instance exists**. Webhook signature/format are verified from Plane's docs (HMAC-SHA256 hex of the raw body in `X-Plane-Signature`; `delivery_id` for dedupe; events `workitem.created|updated|archived|deleted`; `entity_type: issue`). Plane failures never block local state.
- Task creation UI is the Tasks view (list, create, assign, dispatch). No chat/meetings (Phase 7), no QA/security gates (Phase 9): their states exist in the state machine but only a CEO can move a task to `done`, and nothing in this phase moves a task past `in_review`.

## Global Constraints
- A task belongs to exactly one project; every read/write is authorised by role (`ceo,admin,manager` write; `viewer` read-only) and, for assignees, `ProjectAccess::check`.
- State machine (`created, planned, assigned, running, blocked, in_review, qa, security_review, awaiting_approval, done, cancelled`); invalid transitions 409; `done` only by CEO from `awaiting_approval`; `cancelled` from any non-terminal state by ceo/admin/manager; an assignee/agent actor can never move a task past `in_review`.
- Assignment precedence: a CEO assignment cannot be replaced by a manager or by auto; a manager assignment cannot be replaced by auto; reassigning requires equal or higher precedence. Every assignment is audited and stored in `task_assignments` (history).
- Dispatch only for `assigned` tasks with an active assignee; same task dispatched twice returns the same job (idempotency key `task-{id}-a{assignment_no}`); worker-manager is reached with `X-Internal-Key`; if it is unreachable the task stays `assigned` and the error is returned (502), nothing is marked running.
- Task status follows sessions only through accepted session transitions: session `running`→task `running`; `blocked`→`blocked`; `running` again→`running`; `completed`→`in_review`; `failed`/`stopped`→back to `assigned` with `last_failure` recorded (never `done`). A task event row is written for every change.
- Webhooks: bad/missing signature → 401, nothing stored; duplicate `delivery_id` → 200 and ignored; unknown project mapping → 202 stored as `unmapped`; Plane payload never overwrites local execution state (status/assignee), only title/description/priority and `plane_state`.
- No secret in the DB or logs: Plane API key and webhook secret come from env (`PLANE_API_KEY`, `PLANE_WEBHOOK_SECRET`), referenced by name only.

## Review Focus
- Two concurrent assign calls for one task → one winner, one assignment row per accepted call, precedence respected.
- Auto-assign with no eligible candidate → 409 with reason, task unchanged.
- Dispatch twice, worker-manager down, employee deactivated after assignment, project paused.
- Session fails → task returns to `assigned` (not stuck `running`); employee never marked "done".
- Webhook replay, wrong signature, delete event for a task that is running, update event that tries to change status.
- Viewer cannot create/assign; cross-project task ids.

## File Structure
```
apps/api/database/migrations/*  (tasks, task_assignments, task_events, plane_webhook_events, agent_sessions.task_id)
apps/api/app/Models/{Task,TaskAssignment,TaskEvent,PlaneWebhookEvent}.php
apps/api/app/Services/{TaskStateMachine,TaskService,AssignmentService,TaskDispatcher,TaskSessionSync}.php
apps/api/app/Services/Plane/{PlaneClient,FakePlaneClient,HttpPlaneClient,PlaneSync}.php
apps/api/app/Http/Controllers/{TaskController,PlaneWebhookController}.php
services/worker-manager/src/{enqueue,api,lifecycle}.ts   (task_id passthrough)
apps/web/src/views/Tasks.tsx (+ test), nav entry
```

### Task 1: Tasks, state machine, CRUD (Laravel)
Files: migrations `tasks` (project_id, plane_id?, origin, title, description, task_class, status, priority 1-5, plan, assignee_employee_id?, assignment_source?, assignment_no, last_failure?, plane_state?, fingerprint, timestamps; unique (project_id, plane_id) where plane_id not null), `task_events` (task_id, type, from_status, to_status, actor_type, actor_id, meta jsonb), `task_assignments` (task_id, no, employee_id, source, assigned_by, reason, released_at); `TaskStateMachine`; `TaskService::create/plan/cancel/transition`; `TaskController` (`POST /projects/{project}/tasks`, `GET /tasks?project=&status=&assignee=`, `GET /tasks/{task}`, `POST /tasks/{task}/plan`, `POST /tasks/{task}/cancel`). Tests `TaskTest.php`.
- [ ] Failing tests: `state_machine_allows_only_the_documented_transitions`, `agent_actor_cannot_move_past_in_review_and_only_ceo_marks_done`, `create_task_requires_role_and_valid_project_and_audits`, `viewer_can_read_but_not_write`, `list_filters_by_project_status_assignee`, `plan_moves_created_to_planned_once`, `cancel_is_terminal_and_audited`, `unknown_or_malformed_task_id_is_404`, `every_change_writes_a_task_event`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Assignment (explicit + automatic) (Laravel)
Files: `AssignmentService::assign(Task, ?Employee, string $source, User $by)` and `autoAssign(Task, User)`; endpoint `POST /tasks/{task}/assign` `{employee_id}` or `{auto:true}`; Test `AssignmentTest.php`.
- [ ] Failing tests: `ceo_assigns_explicitly_from_created_with_implicit_plan`, `non_member_or_inactive_employee_refused_and_audited`, `manager_cannot_override_ceo_and_auto_cannot_override_manager`, `ceo_can_reassign_and_history_keeps_both_rows`, `auto_picks_fewest_open_tasks_then_seniority_then_id_and_stores_reason`, `auto_uses_department_for_task_class`, `auto_with_no_candidate_is_409_and_changes_nothing`, `concurrent_assignments_leave_exactly_one_open_assignment` (two sequential calls through the DB lock), `assign_publishes_no_office_event` (assignment alone never claims the employee is working).
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: Dispatch and session sync (Laravel + worker-manager)
Files: `agent_sessions.task_id` migration; internal start accepts `task_id`; `TaskDispatcher` (HTTP to `agents.worker_manager_url` with `X-Internal-Key`, body built from task/assignment/repository); `POST /tasks/{task}/dispatch` `{repository_id}`; `TaskSessionSync` hooked into `SessionService::transition`; worker-manager `JobRequest.task_id` → `StartSpec.task_id`; tests `DispatchTest.php`, `TaskSessionSyncTest.php` and worker-manager `enqueue`/`lifecycle` tests.
- [ ] Failing tests (PHP): `dispatch_requires_assigned_task_and_active_assignee_and_member_repository`, `dispatch_posts_a_job_with_internal_key_and_stable_idempotency_key` (Http::fake), `dispatch_twice_returns_same_job_id`, `worker_manager_down_returns_502_and_task_stays_assigned`, `session_running_blocked_completed_drive_task_running_blocked_in_review`, `session_failed_returns_task_to_assigned_with_last_failure`, `unlinked_sessions_do_not_touch_tasks`, `session_start_with_unknown_task_id_is_422`.
- [ ] Failing tests (TS): `job_request_accepts_task_id_and_it_reaches_start_session`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 4: Plane boundary (Laravel)
Files: `PlaneClient` interface (`updateState`, `addComment`), `FakePlaneClient`, `HttpPlaneClient` (unverified REST paths; `Http::fake` tests only), `PlaneWebhookController` (`POST /integrations/plane/webhook`, public, signature-verified), `plane_webhook_events` (delivery_id unique, event, status), `PlaneSync::apply(payload)`; `config/plane.php` (project mapping `PLANE_PROJECT_MAP` JSON of plane project id → project key, secrets by env); Test `PlaneWebhookTest.php`.
- [ ] Failing tests: `valid_signature_creates_task_with_origin_plane`, `bad_or_missing_signature_401_and_nothing_stored`, `signature_is_over_the_raw_body`, `duplicate_delivery_is_ignored`, `update_changes_title_description_priority_but_never_status_or_assignee`, `delete_event_cancels_unstarted_task_and_leaves_running_task_alone`, `unmapped_plane_project_is_202_and_stored_unmapped`, `empty_webhook_secret_refuses_all`, `transition_pushes_state_to_plane_best_effort_and_plane_failure_does_not_block`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 5: Tasks view (web)
Files: `apps/web/src/api/tasks.ts`, `views/Tasks.tsx` (+ test), nav entry. List with status chips, create form (project, title, class, priority), assign (employee select or Auto), dispatch (repository select), cancel; read-only for viewers; errors shown verbatim from the API.
- [ ] Failing tests: `lists_tasks_and_hides_write_controls_for_viewers`, `create_then_auto_assign_calls_the_api_in_order_and_shows_the_reason`, `api_error_is_shown_not_swallowed`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 6: Phase 6 gate and live scenario
- [ ] All suites, typechecks, build, health.
- [ ] Live scenario (API + office-state + worker-manager with `AICO_FAKE_RUNNER=1`): create 3 tasks in 3 projects, auto-assign, dispatch, observe task statuses follow the session and the office deltas; fail one session and see the task return to `assigned`; send a signed Plane webhook and see a task appear; clean up scenario data.
- [ ] Update `DEVELOPMENT_STATUS.md`, `ARCHITECTURE.md` (task lifecycle + Plane boundary), roadmap; commit.

## Self-Review
- Out of scope: LLM CTO planning/decomposition, meetings/chat, QA/security gates and `done`, Plane live verification (pending an instance), GitHub PRs, task dependencies UI.
- Risks: Plane REST paths unverified; auto-assignment is intentionally simple; dispatch needs repositories with `local_path`.
