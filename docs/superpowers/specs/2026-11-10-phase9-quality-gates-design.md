# Phase 9 — QA, cybersecurity review and release gates — Design

Status: written after the CEO said "if clear, merge" (skip further questions; merge to main when green). Everything below not stated by the CEO is the author's call, listed at the end.

## Intent
Finished work must be independently checked before the CEO can mark it done. Roadmap exit criterion: **a Critical finding blocks approval.** PROJECT_VISION: "Independent QA and security as part of delivery, with release gates."

## What exists
Task flow already has `in_review → qa → security_review → awaiting_approval → done` (TaskStateMachine), CEO-only `done`, agents cannot move past `in_review`. Nothing yet moves a task through `qa`/`security_review` or records findings. A `qa` department and `sqa-engineer` employees exist (no dedicated security department).

## Goals
1. **Findings:** a task has findings (`stage` qa|security, `severity` critical|high|medium|low|info, `title`, `detail`, `status` open|fixed|waived, `source` human|model|simulated, reporter, timestamps, waiver reason).
2. **Review run:** a manager/CEO triggers a review for a task in `qa` or `security_review`. A reviewer employee is chosen automatically (active, `qa` department, member of the task's project, never the task's assignee nor anyone who ran a session on that task). The reviewer answers one tool-less model turn (EmployeeResponder, kind `review`) and returns JSON findings; invalid output stores nothing (a failed review is recorded as a failed event, never invented findings). The stage decides the prompt (QA: behaviour/edge cases/regressions; security: authn/authz, injection, secrets, dependencies, data exposure).
3. **Manual findings:** CEO/admin/manager can add a finding and mark it fixed; only the CEO can waive one (reason required, audited).
4. **Gate:** open `critical` or `high` findings block leaving the stage: `qa → security_review`, `security_review → awaiting_approval`, and `awaiting_approval → done`. Enforced in one place (TaskService move path) so no route bypasses it; the 409 error names the blocking findings. Only the CEO can waive.
5. **Stage moves:** staff/CEO can advance `in_review → qa`, `qa → security_review`, `security_review → awaiting_approval`; only the CEO approves `awaiting_approval → done`. Each move writes a task event and audit entry (existing `TaskService::move`).
6. **Independence rule:** a reviewer can never be the implementer; a review for a stage cannot be started by moving the reviewer into the task's assignee slot.
7. **Memory:** accepted (fixed/waived) critical/high findings are NOT auto-written to the vault this phase (kept simple).
8. **Web:** in the Tasks view's detail: findings list by stage with severity badges (text + style), "Run review", "Add finding", Mark fixed / Waive (CEO), and Advance / Approve buttons with the blocking reason shown.

## Non-goals (deferred, listed in DEVELOPMENT_STATUS)
- Real test execution, static analysis or dependency scanning (reviews are model opinions on task data, plan, outcome note and branch name, clearly labelled `model`/`simulated`; no code or diff is read).
- Automatic rework loop (sending a task back to `running` and re-dispatching); a blocked task is resolved by fixing manually, waiving, or cancelling.
- A dedicated Security department/employees (QA engineers do both stages; hire one via the existing flow later), SQA/SEC office rooms and avatar poses.
- Notifications, SLAs, severity scoring standards (CVSS).

## Anti-goals
- A review result invented when the model failed or returned garbage.
- The implementer reviewing their own work.
- Any route that reaches `done` while a critical/high finding is open.
- Silent waivers: every waive is CEO-only, has a reason, and is audited.

## Constraints
Build on the existing Laravel API (TaskService/TaskStateMachine, EmployeeResponder, ProjectMember), React web, no new service. Model reply text goes through existing size caps and SecretScanner-style redaction is not needed (not written to vault).

## Author's calls (CEO to check)
Open critical **and high** both gate (roadmap only says Critical; high is the safer default); QA engineers serve both stages; review input is task metadata only; at most 20 findings stored per review, title ≤ 160, detail ≤ 2000 chars; one reviewer per run; running a review twice adds new findings only if the title+severity is not already open (dedupe).

## Exit criteria
1. A task can be moved through qa → security_review → awaiting_approval → done by the right actors.
2. A Critical (or High) open finding blocks every one of those exits with a 409 listing it; fixing or CEO-waiving it unblocks.
3. A review run by a scripted responder stores findings from valid JSON, stores nothing from garbage, and never selects the assignee as reviewer.
4. Only the CEO can waive/approve; waives are audited with the reason.
5. Web Tasks detail shows findings, the gate reason, and works for CEO vs staff.
6. All existing suites stay green.
