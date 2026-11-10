# Development Status

_Last updated: 2026-11-10_

## Current phase
**Phase 10 (GitHub and merge approval) is merged to `main` (local merge, not pushed).** Tasks awaiting approval or done can have a pull request opened and refreshed from GitHub; merging into a protected base (the repository default branch is always protected) needs a single-use CEO `pr_merge` approval bound to the head commit and base, decided in the web PR panel. Open critical/high findings block every merge. See the Phase 10 limits below and ARCHITECTURE section 20.

**Phases 1-10 are on `main` via local merges (not pushed); Phase 9 (QA, cybersecurity and release gates) is merged to `main` as well.** Tasks move in_review -> qa -> security_review -> awaiting_approval -> done; open critical/high findings block every exit with a 409 `release_blocked`; only the CEO can waive (audited with the reason) or approve `done`; a QA engineer who is not the assignee can run an independent model review; the web Tasks detail has a findings panel and release controls. "Mark fixed" is an unverified attestation (see Phase 9 limits).

**Phase 8 - Second Brain (Obsidian vault memory):** employees write and read lessons, decisions and task outcomes as markdown notes in a CEO-editable vault; scoped retrieval feeds task prompts and meeting turns; org-wide lessons wait for CEO approval; the web has a Memory tab.

**Phase 7 - Chat and meeting orchestrator:** chat and meetings with a meeting orchestrator. Real model replies need a working execution profile (not yet verified); demo mode uses clearly labelled scripted replies.

Phases 1-6 (agent runtime, API-key gateways, tasks/assignment/dispatch/Plane boundary) are also on `main`.

## How to run and see it
1. `scripts\dev.ps1 -Demo` starts Postgres/Redis (Docker), the API (15080), office-state (15103), worker-manager (15104) and the web app (15173), creates three demo projects (DERP, DHRM, DMOB) and uses **simulated sessions** (about 12 s, no AI model, your real repositories are untouched).
2. Open http://127.0.0.1:15173 and log in with `CEO_EMAIL` / `CEO_PASSWORD` from `apps\api\.env`.
3. Tasks tab: create a task in a demo project, Auto-assign, Dispatch; watch the status go `assigned > running > in_review` and the employee in the Virtual Office go `working` then `available`.
4. Chat tab: pick an employee and write; the reply is badged **Simulated** in demo mode. Meetings tab: create a meeting (2 to 8 participants), Start, Run meeting (one turn at a time; the speaker is shown and gets a green marker in the Virtual Office), read the transcript and the decision report, and as the CEO Approve it: only then do its action items become tasks.
5. `scripts\dev-stop.ps1` stops the four services. Without `-Demo` the real runner is used and needs a logged-in profile in `config\profiles.json`.

## Completed (verified by running)
- **Phase 7 (chat and meetings):**
  - Persistent CEO-employee chat (`conversations`, `conversation_messages`). Every message has `source = human | model | simulated`; failures are stored as failed (with the reason) and returned without a 5xx; the system prompt is the employee's approved prompt.
  - `EmployeeResponder` with `WorkerTurnResponder` (real: worker-manager `POST /turns`, a tool-less single model turn through the same profiles, limits and cooldowns, in a scratch directory, never a worktree) and `ScriptedResponder` (always labelled simulated; used by tests and `-Demo`). `chat` is a new task class: no tools, one turn, system prompt.
  - Turn-based meetings: 2 to 8 active project members, no one with an active agent session (409), round-robin turns then the first participant writes a JSON decision report. One `advance` call per turn (resumable, visible), a failed turn pauses the meeting with `last_error` and `retry` repeats it, project budget is checked and charged per turn. New event `employee.meeting.turn` (PHP list, `packages/events` and reducer in sync, contract-tested) drives a `speaking` flag; joined/left bracket the meeting; a stale running meeting (no activity for 90 min, `MEETING_STALE_MINUTES`) is cancelled by the worker sweep so nobody stays "in a meeting" forever.
  - Decision report: strict validation (fenced JSON accepted, schema violations become a `draft` with the raw text kept), editable by ceo/admin/manager, **only the CEO approves or rejects**; approval creates the action items as tasks (origin `meeting`, state `created`) exactly once, approving twice returns the same tasks, rejection creates none, no task exists before approval.
  - Web: Chat and Meetings tabs (source badges, runner loop with a visible speaker, report editor, CEO-only approve/reject), a green speaking marker on the avatar.
  - Live scenario in demo mode through the web proxy: 18/18 checks (simulated chat reply, presence after start, the floor passing turn by turn, release after the report turn, no tasks before approval, tasks created once on approval, cancel sends everyone back); worker `POST /turns` answered in the live process marked simulated and 401 without the key. Scenario data cleaned up afterwards.

- **Phase 6 (tasks, assignment, dispatch, Plane boundary):**
  - Tasks are first-class (`tasks`, `task_events`, `task_assignments`). State machine `created > planned > assigned > running <> blocked > in_review > qa > security_review > awaiting_approval > done`, `cancelled` from any non-terminal state; invalid moves are 409. Actor rules: only the CEO marks `done`; an agent (a running session) can never move a task past `in_review` or cancel it; the system (Plane sync) can only cancel early tasks. Every change writes a task event.
  - Assignment precedence **CEO > manager/admin > auto**: a lower source never replaces a higher one (409 `precedence`). Auto-assign is rules-based and explains itself (department for the task class, project members only, fewest open tasks, then seniority, then id; the previous assignee of a failed attempt is skipped when others exist; 409 `no_candidate` when nobody fits). Assigning never publishes an office event. Assigning from `created` records an implicit plan (the description) so nothing pretends an AI planned it.
  - Dispatch (`POST /tasks/{id}/dispatch`) sends an assigned task to the worker-manager with a stable idempotency key (`task-{id}-a{assignment_no}`) and the repository facts inline (the worker never calls the API back); worker down = 502 and the task stays `assigned`. Task status then follows the real session only: session running > task running; blocked > blocked; completed > `in_review` (never done); failed/stopped > back to `assigned` with `last_failure`; interrupted/waiting leave it running; a cancelled task never blocks a session transition.
  - Plane boundary: signed webhook (`POST /integrations/plane/webhook`, HMAC-SHA256 hex of the raw body, empty secret refuses all, `delivery_id` dedupe, project mapping from `PLANE_PROJECT_MAP`, unmapped = 202). Plane owns title/description/priority of its tasks and never status or assignee; `data = {}` delete/archive events are resolved by `entity_id` and only cancel unstarted tasks. Best-effort push-back of status via `PLANE_STATE_MAP` (Plane down never blocks local work). `PlaneClient` has fake, null (unconfigured) and HTTP implementations.
  - Web: Tasks tab (list, create, assign, auto-assign with the reason shown, dispatch with repository choice, cancel); write controls only for ceo/admin/manager, API errors shown verbatim.
  - Live scenario (real API + Postgres + Redis + office-state + worker-manager with the scripted runner): 27/27 checks. Three tasks auto-assigned in three projects, dispatched (twice = same job), reached `running` from real sessions, ended `in_review`; a task whose repository path did not exist went back to `assigned` with `last_failure=worktree` and the office showed "Last session failed [worktree]"; signed Plane webhooks created a priority-1 task with stripped HTML, replay ignored, bad signature 401, delete cancelled it. Scenario data cleaned up afterwards.

- **Phase 5b (OmniRoute / API-key gateways):**
  - Profiles can point a vendor CLI at an API gateway: `authMode: api_key` + `apiKeyEnv` (a variable NAME) + `baseUrl` (https, or http on localhost only; no credentials/query in the URL), optional `model` and per-class `models` (e.g. `auto/coding`, `auto/fast`). Claude Code gets `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`; Codex gets a custom provider through `-c` overrides with the key in the child env only (never argv). Examples in `config/profiles.example.json` (disabled by default).
  - Preflight for a gateway profile calls `GET <base>/v1/models` with the key, so a dead gateway or a rejected key is caught before work is assigned (key never appears in a reason).
  - Explicit fallback: a profile with `fallbackOnly: true` is used only for jobs marked retry-safe (read-only QA by default; coding only with `retry_safe: true`) and only when no primary profile can start them. A waiting or running job is never silently moved to another provider. OmniRoute's own combos/fallback happen inside the gateway.
  - Tests: execution-engine 55/55 (+1 skipped), worker-manager 57/57. **Not verified live:** OmniRoute is installed (`omniroute` CLI) but was not running and no key was available; its Anthropic route for Claude Code (`/v1/messages`) is not confirmed by its public docs, and the Codex `-c` provider overrides were checked only against a fake process.

- **Phase 5:**
  - Laravel owns session state: `agent_sessions` (state machine `starting/running/waiting/blocked/completed/failed/interrupted/stopped`, 409 on invalid transitions), preconditions (active employee, `ProjectAccess`, budget, worktree lock), idempotent start, heartbeat + 90 s lease, lease expiry -> `interrupted`, cost recording once per key with `can_continue`, execution logs, recovery events. Office events are published **only** from accepted transitions/heartbeats (origin `worker-manager`). Internal endpoints require `X-Internal-Key` (empty server key = refuse all).
  - `services/execution-engine` (library): git worktrees (validated branch names, refuses to remove a dirty worktree), path/command guard (outside-worktree paths, `git push/merge/branch -d/--force`, `rm -rf /`), SDK option builder (`dontAsk`, `settingSources: []`, scrubbed env, 20% budget headroom), message mapper, `AgentSdkRunner` (PreToolUse guard, abort, auth/rate-limit/budget mapping), `CodexRunner` (workspace-write sandbox, prompt on stdin), execution profiles (no secrets; subscription or api-key-by-env-name) with `claude auth status` preflight (refuses logged-out or login expiring within 2 h), `FakeRunner`.
  - `services/worker-manager` (127.0.0.1:15104, `scripts/worker-manager.ps1`): BullMQ queue `aico-jobs`, scheduler (global/class/profile limits, priority > deadline > age, profile cooldown with no account rotation), session lifecycle (heartbeats, logs, cost, blocked/waiting, budget abort, lease-loss stops the runner, shutdown interrupts and keeps the worktree), recovery (boot + every 60 s: expire leases, inspect worktree, resume / restart with changes preserved / reassign / fail), control API (`POST /jobs`, `GET /status`, `/pause`, `/resume`).
  - Live scenario (scripted runner, real API + Postgres + Redis + office-state + worker-manager): 3 projects, jobs for BE-001/FE-001/APP-001 -> `working` deltas from real transitions; worker killed with `Stop-Process -Force` mid-session -> all three shown `offline` (lease), worktrees intact, an uncommitted file kept byte-for-byte; restart -> `expired 3, resumed 3`, sessions completed, `available / Implementation finished, awaiting review`, clean worktrees removed, dirty one kept, exactly 1 session per employee, locks released, cost recorded once.
- **Phase 1:** infra stack, auth (Argon2id, Sanctum, TOTP MFA), RBAC, append-only audit log, throttling, web shell.
- **Phase 2:**
  - Departments (create/rename/deactivate; 409 if active employees), employees with manager hierarchy (`employees.manager_id`, cycle-checked).
  - Employee templates in the DB (7 roles); versioned prompts (propose → CEO approve → previous superseded; active prompt never mutated in place).
  - Hire-from-template flow: generates job description, skills, tools, KPIs, model/permission profile, cost estimate; employee stays `pending` until the CEO approves; idempotent approve; idempotency keys; race-safe IDs (per-prefix advisory lock).
  - Seeded 24 engineering employees with exact IDs (SE-001..004, BE-001..004, FE-001..004, UX-001..002, APP-001..004, DEVOPS-001..002, QA-001..004) with distinct role/focus prompts.
  - Office: rooms (ported floor-plan coordinates), workstations, deterministic avatar parameters; `/office/layout`, `/office/roster`.
  - Web: rooms + seated avatars from API data in 3D, 2D Directory fallback, empty states; status shown as `simulated`.

- **Phase 3:**
  - Projects (key, status, priority, deadline, instructions), repositories (GitHub `owner/name`, protected branches default `main`, `secret_ref` pointer only - raw-token-looking values rejected), environments (production always requires approval, enforced by a DB check).
  - Membership-based isolation (`ProjectAccess`): non-members and pending/inactive employees are denied, every denial audited, access endpoint returns only `{allowed}`.
  - Cross-project dependencies as a DAG (self and multi-hop cycles rejected); `/projects` returns `depends_on` keys.
  - Budgets in cents: atomic spend increment, idempotent spend keys, one-time alert, `budget.exceeded` audit, `canStart` blocks at the limit (and not one cent below), admin increases above the threshold become CEO approvals (approve/reject via the existing `/approvals` endpoints), CEO changes apply directly.
  - Worktree locks: DB partial unique index plus an application check that is case-insensitive, slash-normalised and rejects nested paths.
  - Web: Portfolio in the Command Center (real data, empty state, budget %, over-budget flag, dependencies, create form with server validation errors).

- **Phase 4:**
  - `packages/events`: event envelope v1, validator, pure reducer (duplicate/out-of-order safe, heartbeat cannot resurrect, completed => available + "awaiting review", never "done"), lease expiry.
  - `services/office-state` (Node/TS, 127.0.0.1:15103): Redis-stream consumer with resume cursor and event-id dedupe, Redis-backed state, authenticated WebSocket (snapshot then deltas, monotonic seq, 4401 on bad/no auth, payload cap, ping/pong) and HTTP `/snapshot`, lease sweeper. Run with `scripts/office-state.ps1`.
  - Laravel: `EventPublisher` (raw, unprefixed XADD with MAXLEN), flagged `POST /api/v1/office/events` (ceo/admin, `OFFICE_ALLOW_MANUAL_EVENTS`, origin forced to `manual`), contract test keeping PHP and TS event types identical.
  - Web: `useOfficeState` (live / reconnecting with HTTP polling / stale, backoff, 4401 stops retries), truthful poses (only `working` types), blocked/meeting markers, offline fade, walk between desk and idle spot, connection badge, Directory shows real status with a "manual test" badge.

## Phase 8 - Second Brain (status)
Verified by `MemoryExitCriteriaTest` (spec exit criteria 1-5, scripted responder, temp vault) plus the per-component Memory* tests; Memory view covered by web tests.
Deltas from the spec:
- The outcome note is written when a task reaches `in_review` and when a session fails or is stopped. Agents never mark tasks `done`, so there is no "done" trigger.
- Lessons come only from fenced `lesson` blocks in execution logs and from meeting-report `lessons`; there is no extra model call.
- Full-text search only (Postgres `simple` config). No embeddings yet.
- A CEO frontmatter edit in Obsidian (status or wider scope) counts as approval; the approval request is closed and `memory.approve.file_edit` is audited. A scope-only approval is written back to the file (its `status:` line only); an approved DB row still ignores a stale `proposed` status left in the file. A hand-written file with no `status` defaults to `approved` when `created_by` is empty or `ceo:…`; a file with a repeated frontmatter key is `broken`.
- Vault sync, capture, approval decisions and `memory:reindex` share one lock; meeting turns read the index without syncing (they run inside a transaction).
- Memory capture is best-effort: a broken or unwritable vault never blocks a task transition, report approval or meeting turn (`memory.capture.failed` audit).
- Read endpoints (`GET /memory`, `/memory/{id}`) inherit the existing "any authenticated role" visibility issue (see Known issues).
- `demo:seed` also writes three labelled sample notes (approved decision, unreviewed outcome, proposed org lesson); skipped silently if the vault is unwritable.
Known issues / deferred for Phase 8: embeddings / pgvector semantic search; department scope; demotion of stale unreviewed notes; token-level usage retention (usage rows are per task/meeting turn only); real-model lesson quality unverified (only scripted/log-block paths tested).

## Phase 9 - Quality gates (status)
Verified by `QualityExitCriteriaTest` (spec exit criteria 1-4 through the HTTP API with the scripted responder) plus the Finding/QualityFlow/ReviewRun tests; the findings panel is covered by web tests.
Deltas / limits from the spec:
- Reviews are model opinions on task metadata only (title, description, plan, branch, latest outcome note). No tests are run and no code or diff is read.
- QA engineers serve both the qa and security_review stages; there is no dedicated security department yet.
- No automatic rework loop: a blocked task stays put until findings are fixed or waived by a human.
- Findings can still be added to done/cancelled tasks.
- `GET /tasks/{id}/findings` returns at most 200 findings, newest first.
- The viewer role can read findings (consistent with the other read endpoints).
- **"Mark fixed" is an unverified attestation:** any CEO/admin/manager can clear a critical/high finding at the qa/security stages (only `done` needs the CEO). The finding records `fixed_by` (user id, shown as a short id in the UI) and the action is audited, but nothing checks that the fix is real. Only the CEO can waive.

## Phase 10 - GitHub and merge approval (status)
Verified by the GitHub merge-approval exit-criteria test, the PullRequestService/controller/client tests and the web PR panel tests (fake client or `Http::fake` only).
Limits:
- **GitHub REST paths are unverified against live GitHub.** No token or live repository has been used.
- **Branch push is not automated:** agents and the API never push; the operator pushes the session branch (or a later phase adds it).
- No webhooks, CI/status-check gating, auto-merge or GitHub App; token-based (`AICO_GITHUB_TOKEN`, optional `AICO_GITHUB_API_URL`).
- Orphan PR when GitHub opens it but the local insert fails (audit `pr.open_unrecorded`; no auto-adopt).
- PR and task row locks are held across the GitHub HTTP call (15 s timeout).
- Every PR targets `default_branch`, which is always protected, so a direct merge is possible only after a retarget to an unprotected branch.
- worker-manager does not yet consume `protected_branches`.
- Phase 9 "mark fixed" can clear findings before an unprotected merge.
- An ambiguous merge result (GitHub unreachable, no answer, 5xx) is recorded as `pr.merge.unknown`; use Refresh to confirm the real state.
- No separate approvals screen: the CEO approves or rejects in the PR panel.
- `merge_pending` exists only inside the execution transaction and is never visible; `FakeGitHubClient` is used by tests only (`source = simulated` arises only there).
- The PR panel shows only while the task is awaiting approval or done; a pending merge approval on a task moved back cannot be decided in the UI (still listed by `GET /approvals`; execution would refuse it).
- Merges/closes done outside the platform are recorded by Refresh without `merged_by` or approval link and are not labelled.
- After an unknown-outcome merge that actually succeeded, the approval shows voided although the code merged.
- Orphaned or closed PR: close it on GitHub, then Open PR again; Refresh does not pick up a reopened PR.

## Phase 12a - Attachments for tasks and meetings (status)
Branch `phase-12a-attachments`. Spec and plan `docs/superpowers/specs/2026-11-10-phase12a-attachments-design.md`.
- Built: API `attachments` table and private storage (`storage/app/private/attachments/{task|meeting}/{id}/{uuid}.{ext}`), allow-list by extension AND real content (text must be UTF-8 without NUL, images sniffed, PDFs need the header; html, svg, js, archives and executables refused), 10 MB per file, 10 files per target, display names sanitised, nothing added to a done/cancelled task or a completed/cancelled meeting, add and remove audited (name and size, never content), downloads always forced (`attachment`, octet-stream, nosniff, CSP sandbox). Routes: list and download for any signed-in user, add and remove for ceo/admin/manager. Task dispatch sends `attachments: [{name, path, bytes}]` (safe unique names, never hidden) and a prompt section marked untrusted; a missing file or more than 25 MB stops the dispatch with a 422. Meeting turns get text files inline (20 KB per file, 60 KB total, truncation noted), images and PDFs listed by name only, all marked untrusted. Worker-manager copies the files into `<worktree>/.aico-attachments/` (paths must resolve, symlinks included, inside `AICO_ATTACHMENTS_ROOT`; names validated; a `.gitignore` with `*` keeps them out of commits); any problem fails the session with reason `attachments` instead of running without the files. Web: drop zone and file picker with chips in the create-task and create-meeting forms (the task or meeting is created first, then each file is uploaded; a refused file is reported as "Task created, but ..."), an Attachments panel (list, download with the token, remove, add more) per task (Files toggle) and in the meeting detail.
- Verified: API `AttachmentTest` 13, `AttachmentAgentTest` 8 (plus the existing dispatch and meeting suites, 50 together), worker-manager 132 (real temp folders for the copy, including traversal and symlink escapes), web 176 with `tsc` and build clean.
- Final review fixes (failing test first where testable): the worker no longer writes through a junction or symlink an agent plants in its own worktree (`.aico-attachments`, `.gitignore` and each file are replaced, never followed, and the folder must resolve inside the worktree; the junction test runs on this machine and failed before the fix); Windows device names (`NUL`, `CON`, `COM1`...) are refused by the worker and prefixed by the API; a failed copy reports which file and why, and keeps a reused or resumed worktree (it may hold committed work); long file names keep their extension; zero-width, bidi-override and C1 control characters are stripped from names; an orphan stored file is deleted if the database row cannot be created; meeting attachment text goes in the user part of the turn, not the system prompt; web: the task or meeting list reloads even when a file failed, the panel clears when you switch target, Remove cannot be double-clicked, the download address is revoked after a delay and the link is attached to the page. Totals: API 521/521 (full suite), worker-manager 138, web 180.
- Deferred minors: the `.gitignore` guard can still be defeated by `git add -f` or by the agent deleting it (also adding the folder to `info/exclude` or rejecting pull requests that touch it would close that); a prompt above the worker's 20000-character cap (description plus plan plus notes, pre-existing) fails the dispatch with a 422 from the worker; a "10 files" limit race under parallel API uploads (the web uploads one at a time); UTF-16 text is refused; recovery jobs keep the original attachment list, so a file removed mid-run makes a later resume fail with `attachments`; managers can still delete files on finished tasks (audited).
- NOT verified: the full flow against the running stack (the real database has not been migrated and the dev stack was not restarted; run `php artisan migrate` first); a real agent reading an attached PDF or image in its worktree; the meeting create-with-files flow in the web (the panel and the task flow are tested); upload progress is a plain "Uploading..." (no percentage).
- Rulings: one file per upload request; images and PDFs reach task agents but not tool-less meeting turns; XML allowed as text, SVG and HTML not; a failed copy fails the session; the worker's attachments folder defaults to `E:\AI-COMPANY\apps\api\storage\app\private\attachments` (override with `AICO_ATTACHMENTS_ROOT`).
- Deferred: virus scanning, OCR, PDF text extraction, versioning, image understanding in meetings, attachments on chat messages.

## Phase 12f - LLMs menu (status)
Branch `phase-12f-llms-menu`. Spec `docs/superpowers/specs/2026-11-10-phase12f-llms-menu-design.md`, plan `docs/superpowers/plans/2026-11-10-phase12f-llms-menu.md`.
- Built: worker-manager `GET /profiles` (every profile, enabled or not, with a fresh preflight, fix steps, `canSignIn`, API-key variable NAME and presence only), `POST /profiles/:id/test` (one fixed one-word prompt through exactly that profile, one test at a time, refused while the profile is cooling down, 60 s timeout), `POST/GET /profiles/:id/login` (starts the vendor's own `claude auth login` / `codex login` with the profile's own config directory, subscription profiles only, one per profile, killed after 10 minutes, only an https URL from the first 4 KB of output is kept); preflight now says "CLI not installed" for exit code 127. Laravel `GET /api/v1/llms`, `POST /llms/{id}/test`, `POST/GET /llms/{id}/login` for CEO and admin only, test/login throttled to 6 a minute, audited (`llm.test`, `llm.login.start` with profile and result only, never the reply), only whitelisted fields forwarded, free text redacted of anything credential-shaped, fixed messages for refusals. Web **LLMs** tab (CEO/admin only): status badge, reason, fix steps, plan and login expiry, gateway and variable presence, load and cooldown, Re-check, Sign in (only when it can help), Test (labelled Real or Simulated, with latency, model and cost). No key is ever typed, shown or stored.
- Verified: worker-manager 111 tests, API 496/496 (12 new `LlmTest`), web 163/163 (12 `Llms` tests and 2 `App` tests), type-checks and build clean. Live (read-only): the new catalogue code run against the real `config\profiles.json` and real CLI checks reported your one profile, OmniRoute via Claude Code, as Problem: `OMNIROUTE_API_KEY` is not set in the environment I ran it in; the gateway answered HTTP 401 without a key (it is up); `claude` and `codex` are installed. The output was checked not to contain any key.
- Final review fixes (each with a failing test first): a login URL split across output chunks is joined and only a complete one is kept (terminal colour and hyperlink escapes stripped, control characters rejected, also in the API and the web); polling no longer leaks if the page is left while the sign-in request is in flight; on Windows the CLIs run through a shell (npm `.cmd` shims) with a quoted path, a hidden console, and the whole process tree is killed (also on process exit); a killed or timed-out login reports a non-zero exit code; demo mode refuses a real sign-in (404); a gateway error can no longer carry the key into the reason (the key and bearer tokens are masked). Totals: worker-manager 118, execution-engine 61 (+1 skipped), API `LlmTest` 13, web 165.
- Deferred minors: the `refresh` flag is not honoured (every list call runs a full check, and the scheduler's 30 s preflight cache is not refreshed after a sign-in); test and sign-in share one 6-per-minute bucket per user and `GET /llms` is unthrottled (CEO/admin only, one CLI call per subscription profile per request). Known flake, not from this work: the Meetings test `a_draft_report_shows_the_raw_text_and_can_be_written_by_hand` failed once in a full web run under load and passes alone (three reruns).
- NOT verified: a real model call through the Test button (it spends usage, needs the user's go-ahead); the Sign in flow with a real browser login; the running dev stack was not restarted, so the new routes are live only after a restart; the API route against a real worker-manager (tested with `Http::fake` and the worker with an in-process server).
- Rulings: status is computed on demand, not on a timer; a disabled profile can be checked and tested; the test prompt is fixed text; the API redacts credential-shaped text even though the worker never sends any (defence in depth); no editing of `profiles.json` from the web.
- Deferred: editing profiles from the screen; usage/cost history per connection (Phase 11 analytics); an Enable/Disable switch; showing the model list a gateway offers.

## Phase 11b - Task Scheduler "service" (status)
Branch `phase-11b-scheduler`. `scripts\lib\Service.psm1` (logic), `stack-supervisor.ps1`, `service-install.ps1`, `service-status.ps1`, `service-stop.ps1`; decision by the user: Task Scheduler rather than a true Windows service.
- Verified: Pester `scripts\tests\Service.Tests.ps1` 12/12 (service definitions and localhost-only binding, backoff 2 to 60 s with reset after a stable run, log rotation, task specs including spaces in the repo path and bad times, supervisor restarts a flapping service and stops cleanly, supervisor skips a service whose port is taken). Live: the real supervisor against the running dev stack started nothing (all four ports in use) and logged why; a real vite service on a spare port started hidden, answered HTTP 200, came back about 2 s after being killed, and stopped with its whole process tree and port freed. `service-install.ps1 -WhatIf` lists both tasks.
- NOT done / not verified: the tasks were never actually registered on this machine (the user runs the install); whether Windows allows the logon trigger without admin here is unknown (the Startup-folder fallback exists for that); the supervisor's launch of `php artisan serve` was not live-tested (the dev stack was already running); the logon scenario after a reboot with Docker Desktop still starting is untested (the supervisor waits up to about 5 minutes for healthy Postgres/Redis, then starts anyway).
- Rulings: no automatic database migration at logon; services run as the user (not a different service account); web app runs as the Vite dev server like `dev.ps1`; the supervisor assumes a service on its port is already running rather than replacing it.
- Deferred: the supervisor does not record the exit code of a restarted service reliably (wrapper `cmd.exe` exit code); no alerting when a service keeps failing (see `logs\supervisor.log`).
## Phase 12c - 3D office: characters, movement, realism (status)
Branch `phase-12-roadmap`. Spec `docs/superpowers/specs/2026-11-10-phase12c-3d-office-design.md`, plan `docs/superpowers/plans/2026-11-10-phase12c-3d-office.md`.
- Built: procedural chibi characters (legs with knees, hands, hair styles, glasses, headset; walk, sit, type, idle breathing and glance), a wall grid with doors and A* pathfinding (`office/nav.ts`; people walk through doorways, never walls), meeting seats around the conference table, desks with monitors and chairs, conference table, server racks, plants, low cutaway walls, soft shadows, tone mapping, always-visible nameplates (name, role up close, status dot) with a bubble showing the true current activity (task ref, activity or blocker; none before the first snapshot, none for available or offline people; manual events tagged "(test)"), High/Low quality toggle (remembered) with automatic fallback when the median frame is over 25 ms.
- Verified: unit tests for nav, motion, targets, labels, quality and the Office quality toggle (web suite 144/144, `tsc` clean, build clean). Visual check in real WebGL (headless Chrome, harness with 24 fake people and fake live states, not the real stack): names, bubbles ("T-100 - Implementing login flow", "Blocked: Needs staging API key"), faded offline person, four people walking to and sitting at the conference table in under 9 s through the doors.
- Frame time (RTX 3050 Ti laptop, headless Chrome on a 144 Hz display, so frames come in 6.9 ms steps): High median at most 20.9 ms, Low at most 13.9 ms; both under the 25 ms fallback line. 60 fps in High is not proven. Plate styling (no box-shadow, no translucency) was the biggest win; DOM overlays remain the main cost.
- Rulings: wall grid + A* instead of hand-placed corridor nodes (works for any layout); a second door on a room when the opposite side faces the interior; seat yaw 0 means facing +z with the desk in front (the old scene put desks behind people); no bloom (would add a dependency); idle people stand beside the desk and never wander.
- Final review fixes (each with a failing test first where testable): head-on walkers no longer deadlock (separation is sideways only, skipped near the destination, never into a wall); the "available" standing spot is always inside the person's own room and off the walls; the scene is memoised instead of rebuilt on every live event; an explicit choice of High is not overridden by the automatic fallback; the nameplate tooltip can show and long names truncate (not unit-testable, DOM overlay inside the canvas); the position registry is pruned when someone leaves. Web suite 149/149. The reviewer saw one unidentified failing test once; six reruns were all green, so it is unreproduced.
- Deferred minors: materials are not disposed or shared across characters; meeting seats re-shuffle when someone joins or leaves, separate meetings share one table, more than about 12 participants overlap; `gl.antialias` only applies at canvas creation, so the quality toggle does not change it; the `dot` detail level is unreachable at the maximum zoom-out (45 m); default zoom shows the bubble level, so role text is hidden until you zoom in.
- Not done: live check against the real API/stack with real events (the harness used fake data); chairs at the conference table (people sit on nothing); crowded rooms still overlap nameplates; side panel, filters and minimap (12d); the old per-view styling (12b).

## Phase 11a - Backups and restore (status)
Branch `phase-11a-backups`. `scripts\backup.ps1`, `backup-verify.ps1`, `restore.ps1` over `scripts\lib\Backup.psm1`; spec `docs/superpowers/specs/2026-11-10-phase11a-backups-design.md`.
- Verified: Pester `scripts\tests\Backup.Tests.ps1` 21/21 (bundle contents, no password in manifest, empty vault, retention, truncated/missing-manifest detection, guarded restore, scratch-database row-count round trip, tampered-manifest detection). Live: backup of the real stack (45 tables) verified by restoring into scratch database `aico_verify`; live row counts unchanged.
- Ruling: restoring over the live database needs an extra `-AllowLive` flag on top of `-Confirm`.
- Final review fixes (each RED then GREEN): a failed backup leaves no folder (built in `.partial-*`, renamed when complete; retention and verify only count finished bundles); module errors are fatal; vault zip handles `[ ]` names and hidden files; table counts are taken around the dump and retried if writers changed data; config refuses missing DB settings; target database names are strictly validated and system databases refused.
- Deferred minors: `--AllowLive` restore is not single-transaction and does not stop the API/workers (stop them first); `-OverwriteVault` merges rather than replaces; verify does not inspect vault contents; `DbPassword` is loaded into the config object but unused.
- Not done: scheduling (Windows service project), offsite copy, encryption, Redis, point-in-time recovery. Credentials files are excluded and must be backed up separately.
- Phase 11 exit criterion (acceptance scenarios 1-14 and A-H) cannot be checked yet: those scenarios are not written down in the repository.

## Test results (2026-11-10, Phase 10 run)
| Suite | Result |
|---|---|
| `php artisan test` (apps/api) | 484/484 pass |
| `pnpm -r test`: events 26/26, office-state 35/35 (real Redis), web 98/98, execution-engine 59/59 (+1 live test skipped), worker-manager 76/76 (real Redis) | pass |
| `pnpm -r typecheck`, `pnpm -r build` | pass |
| Offline SDK smoke: real `claude.exe` via `pathToClaudeCodeExecutable` with an empty config dir (logged out) -> `started`, then `finished failed/auth`, no cost event, no model call | verified |
| Live Phase 5 scenario with scripted runner (see Completed), crash + recovery | verified |
| `pnpm -r build` | pass |
| `scripts/health.ps1` | exit 0 |
| Live smoke (Phase 2): roster = 24 all `simulated`, layout, invalid hire = 422, unauthenticated = 401 | verified |
| Live Phase 4 scenario through the Vite proxy: unauthenticated socket closed (4401, nothing sent), snapshot, deltas for started/blocked/unblocked/completed (origin manual), seq monotonic, unknown employee 422, HTTP snapshot 401/200, lease expiry with no event, service killed + event published while down + restart => state and the missed event recovered | 14/14 checks passed |
| Live multi-project scenario (Phase 3) against the running API (3 projects/3 repos/3 orgs, isolation matrix, worktree locks, independent budgets, dependency cycle refusal, audited denials) | 30/30 checks passed; dev DB reseeded afterwards |

## Not verified
- **No real model has answered a chat or meeting turn.** `WorkerTurnResponder` and `POST /turns` are tested with fakes and live only with the scripted demo runner; real answers need a working execution profile (Claude login, or an OmniRoute model/combo built from providers that hold keys, with `chat` in its `allowedTaskClasses`). Quality of facilitator JSON from a real model is also unknown (malformed output becomes an editable draft by design).
- The Chat and Meetings tabs and the green speaking marker have unit tests but have **not been opened in a browser**.
- **Plane against a real instance.** The webhook format follows Plane's docs (signature header, `delivery_id`, `workitem.*`, `data: {}` on delete) and was exercised with synthetic signed payloads only. `HttpPlaneClient` REST paths (`.../work-items/{id}/`) are unverified until a Plane instance and token exist; `PLANE_PROJECT_MAP`, `PLANE_STATE_MAP`, `PLANE_WEBHOOK_SECRET`, `PLANE_BASE_URL`, `PLANE_WORKSPACE_SLUG`, `PLANE_API_KEY` are empty by default.
- The Tasks tab has unit tests with a stubbed API but has **not been opened in a browser**.
- **No real model run yet.** The live test (`AICO_LIVE_AGENT_TEST=1`) is written and skipped until a dedicated profile exists. Steps (the CEO does these in a terminal; no token is ever pasted into chat or stored by the platform): `set CLAUDE_CONFIG_DIR=E:\AI-COMPANY\.profiles\claude-aico`, `claude auth login`, copy `config/profiles.example.json` to `config/profiles.json`, then `scripts/live-agent-test.ps1`. Optionally the same for Codex with `CODEX_HOME`.
- **Codex JSON event names** (`thread.started`, `item.completed`, `turn.completed`, ...) follow the Codex docs but were not seen from a real run (no Codex login); only the `--json`/`-C`/`-s` flags were confirmed with `codex exec --help`.
- The default Claude Code login expires **2026-11-10**; the preflight refuses work inside 2 h of expiry.
- The 3D scene has **not been visually inspected in a browser** (only build, unit tests and API data checks).
- GitHub against the real API (see Phase 10 limits). Plane live, OpenAI: not started.

## Bug found by live check and fixed
Unauthenticated requests without `Accept: application/json` returned 500 (login-route redirect). Fixed with a regression test (`redirectGuestsTo(null)`).

## Known issues / deferred
- Worker-manager is now the real event producer; with no profile configured, jobs wait and the office shows everyone available. `AICO_FAKE_RUNNER=1` (scripted, no model) exists for the offline scenario and must never be set in real use.
- Subscription use: platform runs share the plan limit with the CEO's own interactive Claude Code (Pro is small). Default is 1 session per subscription profile; `total_cost_usd` is an API-equivalent estimate, not a bill. Anthropic's SDK docs say third parties may not offer claude.ai login to others: this stays single-user and local.
- Cost reports arrive at the end of a run (the SDK result), so mid-run `budget_exceeded` relies on the SDK's own `maxBudgetUsd` (20% headroom) plus the next cost report.
- BullMQ keeps finished jobs 7 days because recovery needs the original job data. Recovery attempts per task are capped at 2 (`recovery_count`).
- The command guard is text-based and fails closed: a `git commit -m "... push ..."` on one command line can be refused.
- Sessions/logs are API-only (`GET /sessions`, `/sessions/{id}/logs`); no staff panel yet.
- 3D motion/poses (typing arms, walking, markers, fade) are **not visually verified** in a browser; logic is covered by unit tests and the live feed was verified at the protocol level.
- Walking is a straight line between desk and idle spot (no pathfinding); meeting events only show a marker, no movement to the conference room (Phase 7).
- Office state history table (`office_state_events`) not built; Redis stream retention (MAXLEN ~10000) is the only history.
- office-state is started manually (`scripts/office-state.ps1`); Windows service wrapper is Phase 11.
- Web dev proxy (`/ws/office`, `/office-state`) is dev-only; production reverse proxy not designed yet.
- API roster still returns `status:"simulated"`; the web ignores it once the feed is loaded (remove in a later cleanup).
- **Human users are not project-scoped:** any authenticated role can read every project (including `instructions`) and the roster. Needed before client projects are confidential.
- `GET /employees/{id}` returns the active system prompt to any authenticated role.
- Concurrent hire requests with the same idempotency key could hit the unique index and return 500.
- A project with no budget row is never blocked; consider a mandatory-budget policy.
- Budget periods (monthly reset) not implemented.
- Budget-increase approvals reuse `HireController` (rename to `ApprovalController`).
- `POST /api/v1/_probe/write` test route exists in all environments - remove before deployment.
- Web bundle >500 kB (three.js); code-split later.
- 3D scene not visually inspected in a browser.
- Skill scores, availability, performance, training tables deferred until real task data exists.
- Single-manager hierarchy (`manager_id`); matrix orgs need a join table.
- `apps/api/CLAUDE.md` asks to install `laravel/boost`; skipped (auto-mode blocked it) - owner decision.
- Dev `.env` holds a generated CEO password (gitignored). Rotate and enable MFA before real use.
- **Vault write access (Phase 8 trust boundary):** coding agents have Bash/Write, so the vault must live OUTSIDE any agent worktree and be protected with an NTFS ACL that denies the worker account write access. Until then a prompt-injected agent could plant a note file, including an approved org note that every employee would retrieve. Every note the indexer adds from a file is audited (`memory.note.added_by_file`), CEO file edits are audited as `memory.approve.file_edit` / `memory.reject.file_edit`.
- **Memory read endpoints are open to every authenticated role, including `viewer`:** `GET /memory` and `/memory/{id}` return employee-private notes, `proposed` and `rejected` notes and their bodies (consistent with the other read endpoints; part of the "human users are not project-scoped" issue above).

- **Phase 9 reviews are advisory model output** on task metadata, not evidence of tested or scanned code; findings are labelled by source (`simulated`, `model`, `human`).
- **Mark fixed is an attestation** by any CEO/admin/manager (recorded in `fixed_by`, audited, not verified); only the CEO can waive.
- **Findings can be added to done/cancelled tasks** and the findings list is capped at 200.

## Blockers / open decisions
- V1 partly closed (Agent SDK verified in Phase 5); still open: Plane instance URL + token support.
- Phase 5b is implemented for API-key gateways (OmniRoute); live verification needs the running gateway and a key.

## Next actions
1. Create the dedicated login profile and run `scripts/live-agent-test.ps1` (first real model run).
2. Start OmniRoute, create a gateway key, `set OMNIROUTE_API_KEY` (root `.env`), enable `omniroute-claude` in `config/profiles.json`, and confirm the preflight passes; then run a tiny live task through it. Direct OpenAI API (without OmniRoute) is not built; add it only if wanted.
3. Open the Chat and Meetings tabs (demo mode) and the Virtual Office while a meeting runs.
4. Make one real execution profile work (Claude login or a valid OmniRoute model), then try a real chat reply and a short real meeting.
5. Point `AICO_VAULT_PATH` at a folder (default `<repo>/vault`, created by `scripts/dev.ps1`), open it in Obsidian, and run `php artisan memory:reindex` after bulk edits.
6. Hire or define a security engineer; real test/scan execution for reviews; SQA/SEC office rooms. Plane live check whenever an instance and token exist.
