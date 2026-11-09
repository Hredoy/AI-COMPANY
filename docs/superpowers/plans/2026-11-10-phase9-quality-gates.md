# Phase 9 — QA, security review and release gates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Findings, a model-run review per stage, and a release gate so an open Critical/High finding blocks every exit from `qa`, `security_review` and `awaiting_approval`.

**Architecture:** New `findings` table + `Finding` model + `FindingService`; the gate lives inside `TaskService::move` (the only place status changes); `ReviewService` asks an independent QA employee through `EmployeeResponder` (kind `review`) and parses JSON findings; thin controller routes; a findings panel in the web Tasks detail.

**Tech Stack:** Laravel 12 / PHP 8.4 / PHPUnit (Postgres `aico_test`), React + Vitest, shared types in `packages/shared-types`.

**Spec:** `docs/superpowers/specs/2026-11-10-phase9-quality-gates-design.md`

## Global Constraints
- Severities: `critical|high|medium|low|info`. Stages: `qa|security`. Finding status: `open|fixed|waived`. Source: `human|model|simulated`.
- Gate: open `critical` or `high` blocks `qa→security_review`, `security_review→awaiting_approval`, `awaiting_approval→done`. Moves to `running`/`cancelled` are never gated. Error: HTTP 409, code `release_blocked`, listing the blocking findings (id, severity, title, stage).
- Only the CEO may waive (reason required, ≤ 500 chars, audited `finding.waive`) and mark `done`; CEO/admin/manager may add findings, mark fixed, run reviews, advance stages.
- Reviewer: active, department `qa`, project member, not the task's assignee, never anyone with an `agent_sessions` row for that task. None available → 409 `no_reviewer`.
- Review caps: ≤ 20 findings per run, title ≤ 160, detail ≤ 2000; dedupe: a new finding with the same (stage, severity, normalised title) as an existing OPEN finding of the task is skipped.
- A failed/garbage review stores no findings and records a `review_failed` task event with the reason; findings are never invented.
- Reviews are model opinions on task data (title, description, plan, last outcome note text if any, branch name); no code/diff is read. Label source `model` or `simulated` (scripted responder), never `human`.
- All status changes still go through `TaskService::move`; every stage move writes a task event and audit entry (existing behaviour).

## Review Focus
1. Every route/path to `done` and each stage exit is gated, including the CEO and direct `TaskService::move` callers (Task 1).
2. Reviewer independence: assignee and prior session workers excluded (Task 3).
3. Garbage/hostile model output (non-JSON, wrong types, 10 000 findings, huge strings, severity casing, prompt-injection text in titles) stores nothing harmful and never raises severity above what the JSON says (Task 3).
4. Concurrency: simultaneous approvals/waives, waive-then-approve idempotency; gate checked inside the locked transaction (Tasks 1–2).
5. A waived finding keeps its reason and waiver actor; viewer-role users cannot add, fix, waive or advance (Task 2).

---

### Task 1: Findings schema, service and the gate
**Files:**
- Create: `apps/api/database/migrations/2026_11_12_100000_create_findings_table.php`, `apps/api/app/Models/Finding.php`, `apps/api/app/Services/FindingService.php`, `apps/api/app/Services/ReleaseBlocked.php`
- Modify: `apps/api/app/Services/TaskService.php` (`move`), `apps/api/app/Http/Controllers/TaskController.php` (`conflict`)
- Test: `apps/api/tests/Feature/ReleaseGateTest.php`

**Interfaces:**
- Produces: table `findings(id uuid pk, task_id fk cascade, stage, severity, title varchar(160), detail text, status default 'open', source, reported_by varchar(64) nullable, fixed_at, waived_by uuid nullable, waive_reason text nullable, waived_at, timestamps)` with CHECKs for stage/severity/status/source and index (task_id,status). `Finding` model (HasUuids, guarded [], `toApi()` returning id, task_id, stage, severity, title, detail, status, source, reported_by, waive_reason, created_at, fixed_at, waived_at). `FindingService::add(Task $t, array $spec, string $source, ?string $by): ?Finding` (null when deduped), `markFixed(Finding, User): Finding`, `waive(Finding, string $reason, User $ceo): Finding` (CEO role only else `\InvalidArgumentException`; idempotent), `blocking(Task): Collection<Finding>` (open critical|high). `ReleaseBlocked extends InvalidTaskTransition` with `public Collection $findings`. `TaskController::conflict` renders `ReleaseBlocked` as 409 `{error:{code:'release_blocked', message, details:{findings:[…]}}}`; other exceptions unchanged.

- [ ] **Step 1: Write failing tests** `test_open_critical_blocks_qa_to_security_review`, `test_open_high_blocks_security_review_to_awaiting_approval`, `test_open_critical_blocks_done_even_for_ceo` (via `TaskService::move` directly with `TaskActor::user('ceo',…)`), `test_medium_and_low_do_not_block`, `test_moving_to_running_or_cancelled_is_never_gated`, `test_fixed_or_waived_findings_unblock`, `test_waive_requires_ceo_and_reason_and_is_audited` (service level; audit action `finding.waive` with the reason), `test_duplicate_open_finding_is_skipped`, `test_blocked_move_writes_no_task_event_and_leaves_status`.
- [ ] **Step 2: Run** `cd apps/api && php artisan test --filter=ReleaseGateTest` — expect FAIL.
- [ ] **Step 3: Implement** migration, model, service, exception; in `TaskService::move`, after the graph check and inside the locked transaction: when `$from` ∈ {qa, security_review, awaiting_approval} and `$to` ∉ {running, cancelled}, throw `ReleaseBlocked` if `FindingService::blocking($t)` is non-empty.
- [ ] **Step 4: Run** the test, then the full API suite (baseline 363) — expect PASS.
- [ ] **Step 5: Commit** `feat(quality): findings and the release gate`.

### Task 2: Findings API, stage advance and approve
**Files:**
- Create: `apps/api/app/Http/Controllers/FindingController.php`
- Modify: `apps/api/app/Http/Controllers/TaskController.php` (`advance`, `approve`, `show`), `apps/api/app/Models/Task.php` (`findings` relation), `apps/api/routes/api.php`
- Test: `apps/api/tests/Feature/QualityFlowTest.php`

**Interfaces:**
- Consumes: Task 1 (`FindingService`, `ReleaseBlocked`).
- Produces routes (existing auth group): `GET /api/v1/tasks/{task}/findings` (any authed role) → `{data: Finding[], blocking: Finding[]}`; `POST /tasks/{task}/findings` (role ceo,admin,manager; body stage, severity, title, detail?) → 201; `POST /findings/{finding}/fix` (ceo,admin,manager); `POST /findings/{finding}/waive` (role:ceo; body reason required); `POST /tasks/{task}/advance` (ceo,admin,manager; next status derived from current: `in_review→qa`, `qa→security_review`, `security_review→awaiting_approval`; any other status → 409 `invalid_transition`); `POST /tasks/{task}/approve` (role:ceo; `awaiting_approval→done`). `GET /tasks/{id}` JSON gains `findings_open: {critical:int, high:int, total:int}`.

- [ ] **Step 1: Write failing tests:** `test_manager_advances_through_stages_and_ceo_approves_done` (events + audit); `test_critical_finding_blocks_advance_and_approve_with_409_release_blocked_listing_it`; `test_waive_by_ceo_unblocks_and_manager_cannot_waive_403`; `test_viewer_cannot_add_fix_advance_or_approve_403`; `test_advance_from_wrong_status_409`; `test_approve_twice_is_409_not_500`; `test_findings_list_returns_blocking`; `test_validation_errors_422_with_details` (bad severity/stage/empty title); `test_waive_requires_reason_422`.
- [ ] **Step 2: Run** `--filter=QualityFlowTest` — expect FAIL.
- [ ] **Step 3: Implement** controller methods and routes (reads in the same group as `GET /tasks`; writes with `role:` middleware as above). Reuse `TaskController::conflict` for exceptions.
- [ ] **Step 4: Run** the test and the full API suite — expect PASS.
- [ ] **Step 5: Commit** `feat(quality): findings API, stage advance and CEO approval`.

### Task 3: Review run (independent reviewer + model findings)
**Files:**
- Create: `apps/api/app/Services/Quality/ReviewService.php`, `apps/api/app/Services/Quality/FindingParser.php`, `apps/api/app/Services/Quality/NoReviewer.php`
- Modify: `apps/api/app/Services/Chat/ScriptedResponder.php` (kind `review` → deterministic JSON, labelled simulated), `apps/api/app/Http/Controllers/FindingController.php` (`review`), `apps/api/routes/api.php` (`POST /tasks/{task}/review`, role ceo,admin,manager)
- Test: `apps/api/tests/Feature/ReviewRunTest.php`, `apps/api/tests/Unit/FindingParserTest.php`

**Interfaces:**
- Consumes: Task 1 `FindingService::add`; `EmployeeResponder::reply(Employee,string $system,array $messages,string $kind,array $ctx): Reply`.
- Produces: `FindingParser::parse(string $text): array<int,array{severity:string,title:string,detail:string}>` (accepts `{"findings":[…]}` or a bare array, optionally inside a ``` fence; lowercases/validates severity, unknown severity skipped; caps 20 / 160 / 2000; non-JSON → `[]`). `ReviewService::run(Task $task, User $by): array{reviewer:string, created:int, skipped:int}` — requires task status `qa` (stage qa) or `security_review` (stage security) else `InvalidTaskTransition`; picks the reviewer per Global Constraints (`NoReviewer` → 409 `no_reviewer`); builds a stage-specific system prompt (QA: behaviour, edge cases, regressions; security: authn/authz, injection, secrets, dependencies, data exposure) and a user message with task title/description/plan/latest outcome note body (MemoryRecord kind=outcome for the task, if any) and branch; calls the responder with kind `review`; a failed reply or non-empty unparseable text stores nothing and records task event `review_failed` (meta reason); stored findings use source from `Reply->source` and `reported_by` = reviewer employee code; stage always comes from the task status, never from the model; never throws on model/network failure.

- [ ] **Step 1: Write failing tests:** `FindingParserTest::test_fenced_json_object_and_array`, `::test_garbage_and_wrong_types_give_empty`, `::test_caps_and_severity_normalisation` (10 000 items → 20; 5 000-char title → 160; "CRITICAL" → critical; "blocker" skipped), `::test_injection_text_is_just_text`; `ReviewRunTest::test_reviewer_is_never_the_assignee_or_a_prior_session_worker`, `::test_no_reviewer_409`, `::test_scripted_review_stores_simulated_findings_with_reporter`, `::test_garbage_reply_stores_nothing_and_records_review_failed_event`, `::test_failed_reply_stores_nothing`, `::test_rerun_dedupes_open_findings`, `::test_review_requires_qa_or_security_stage_409`, `::test_viewer_cannot_run_review_403`, `::test_reply_cannot_choose_stage`.
- [ ] **Step 2: Run** `--filter='FindingParserTest|ReviewRunTest'` — expect FAIL.
- [ ] **Step 3: Implement** classes, the scripted-responder branch, route and controller method.
- [ ] **Step 4: Run** tests and the full API suite — expect PASS.
- [ ] **Step 5: Commit** `feat(quality): independent review run`.

### Task 4: Web — findings panel and gate controls
**Files:**
- Create: `apps/web/src/views/Findings.tsx`, `apps/web/src/views/Findings.test.tsx`
- Modify: `packages/shared-types/src/index.ts` (`Finding`, `FindingSeverity`, `Task.findings_open?`), `apps/web/src/api/client.ts` (`listFindings`, `addFinding`, `fixFinding`, `waiveFinding`, `runReview`, `advanceTask`, `approveTask`), `apps/web/src/views/Tasks.tsx` (render the panel in the task detail for `in_review|qa|security_review|awaiting_approval|done`)

**Interfaces:**
- Produces: `FindingsPanel({ task, role }: { task: Task; role: string })`. Buttons: "Run review" (qa/security_review, manager+), "Add finding" form, Mark fixed (manager+), Waive with reason input (CEO), "Advance to <next>" (manager+), "Approve — mark done" (CEO, awaiting_approval). Blocking findings are listed with text severity badges (not colour-only) and the `release_blocked` message shown; latest-request guards on reload after each action; in-flight disables; all text rendered as plain text.

- [ ] **Step 1: Write failing tests** (stub-fetch pattern from `Memory.test.tsx`): lists findings with severity text; CEO sees Waive/Approve, manager sees Advance but not Waive/Approve, viewer sees no action buttons; a 409 `release_blocked` on Advance shows the blocking titles; waive posts `{reason}`; double-click posts once; out-of-order reload does not show a stale list; a `<script>` title renders as text; run-review shows the created count.
- [ ] **Step 2: Run** `pnpm --filter @aico/web test -- Findings` — expect FAIL.
- [ ] **Step 3: Implement** types, client calls, panel, mount in the Tasks detail.
- [ ] **Step 4: Run** `pnpm --filter @aico/web test` and `pnpm -r build` — expect PASS (web baseline 71).
- [ ] **Step 5: Commit** `feat(web): findings panel and release controls`.

### Task 5: Exit-criteria test and docs
**Files:**
- Create: `apps/api/tests/Feature/QualityExitCriteriaTest.php`
- Modify: `DEVELOPMENT_STATUS.md`, `docs/architecture/ARCHITECTURE.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`

- [ ] **Step 1: Write the exit test** walking spec exit criteria 1–4 through the HTTP API with the scripted responder: a task at `in_review`, manager advances to `qa`, runs a review (reviewer ≠ assignee), a critical finding blocks `advance`, the CEO waives with a reason, advance continues to `security_review` then `awaiting_approval`, a late high finding blocks `approve`, once fixed the CEO approves → `done`; audit rows for waive and approve exist; a viewer is refused at each write.
- [ ] **Step 2: Run** it (it passes if everything is wired; mutate the gate once to prove it fails, then revert).
- [ ] **Step 3: Docs:** DEVELOPMENT_STATUS (Phase 9 status, fresh test counts, deferred list from the spec's non-goals, known issues: reviews are model opinions on task metadata only, QA engineers serve both stages, no rework loop), ARCHITECTURE (short quality-gates section), ROADMAP (phase 9 row: implemented / pending).
- [ ] **Step 4: Run all:** `cd apps/api && php artisan test`, `pnpm -r test`, `pnpm -r build` — all green; record counts.
- [ ] **Step 5: Commit** `docs: phase 9 status, architecture, roadmap; exit-criteria test`.
