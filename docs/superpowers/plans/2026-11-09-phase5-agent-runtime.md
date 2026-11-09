# Phase 5 Agent Runtime Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A durable runtime that runs one employee task as an isolated Claude Agent SDK session in a git worktree, with Laravel as the source of truth for session state, truthful office events produced from validated transitions, budget/access/lock preconditions, heartbeats and lease recovery.

**Architecture:** Laravel owns `agent_sessions` and every state transition (state machine, preconditions, audit) and publishes the office events. `services/execution-engine` (library) provides git worktrees, a path guard, the SDK option builder, a message mapper and a `Runner` interface (real `AgentSdkRunner`, test `FakeRunner`). `services/worker-manager` (Node + BullMQ) schedules jobs under concurrency limits, drives one session lifecycle at a time, heartbeats, reports cost, and recovers interrupted sessions on startup. The AI provider gateway (OpenAI, routing, fallback) is deliberately **Phase 5b**, after this runtime works.

**Tech Stack:** Laravel 13 + PHPUnit; Node 24 + TypeScript + Vitest; `@anthropic-ai/claude-agent-sdk`; BullMQ + ioredis; real `git` in tests (temp directories).

**Spec:** `docs/architecture/ARCHITECTURE.md` §6-7, master prompt §9 (execution, recovery), §14 (Git), §15; verified SDK facts below.

## Verified SDK facts (docs fetched 2026-11-09)
- Package `@anthropic-ai/claude-agent-sdk`; `query({prompt, options})` returns an async generator of `SDKMessage`; Node 18.14+; bundles a native binary via npm optional dependencies (`pathToClaudeCodeExecutable` if skipped).
- Options used: `cwd`, `allowedTools`, `disallowedTools` (scoped rules like `Bash(rm *)` deny in every mode), `permissionMode` (`default|acceptEdits|bypassPermissions|plan|dontAsk|auto`), `canUseTool`, `hooks` (`PreToolUse`, ...), `systemPrompt`, `model`, `maxTurns`, `maxBudgetUsd` (client-side estimate; leave headroom), `abortController`, `resume`, `forkSession`, `env` (replaces the subprocess env), `settingSources: []` (ignore user/project settings), `additionalDirectories`, `sandbox`.
- Messages: `system`/`init` (has `session_id`, `apiKeySource`, `model`, `tools`), `assistant`, `result` with `subtype` `success | error_max_turns | error_during_execution | error_max_budget_usd | error_max_structured_output_retries`, `total_cost_usd` (an estimate), `modelUsage`, `num_turns`, `duration_ms`, `is_error`, `session_id`, `permission_denials`.
- Auth (Claude Code, docs fetched 2026-11-09): precedence is cloud flags, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper`, `CLAUDE_CODE_OAUTH_TOKEN`, profiles, then **subscription login from `claude auth login`** (Pro/Max/Team/Enterprise). A non-interactive `claude -p` / Agent SDK run with none of the earlier credentials set uses that stored subscription login. Credentials live under the config directory (`CLAUDE_CONFIG_DIR`), so a separate directory = a separate login. `--bare` never reads the subscription login. `claude auth status` prints login state as JSON (method, plan, expiry).
- **Policy statement to respect (quoted from the SDK docs):** "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." The CEO has chosen to run his own single-user local company on his own subscription login (not offering it to anyone else). This plan keeps to that shape and does not make it a legal opinion: see "Subscription profiles" below.
- OpenAI Codex CLI (docs fetched 2026-11-09, `codex-cli 0.153.4` installed): supports "Sign in with ChatGPT" (`codex login`, credentials in `$CODEX_HOME/auth.json` or the OS store) and API keys; OpenAI says API keys are "still the recommended default for automation" and that ChatGPT access for automation is for "trusted scripts, schedulers, and private CI runners". `codex exec` runs non-interactively with `-C <dir>` (working root), `-s read-only|workspace-write|danger-full-access`, `-m <model>`, `-c key=value`. Exact JSON output flags to be read from `codex exec --help` in Task 5b.
- **Not yet verified (check docs when implementing Task 5):** exact names for an in-process custom tool (for a `report_blocker` tool) and `SandboxSettings`.
- **Machine state (checked 2026-11-09):** no `ANTHROPIC_API_KEY`/Bedrock/Vertex/`OPENAI_API_KEY`; Claude Code is logged in with a claude.ai **Pro** subscription whose login expires **2026-11-10**; Codex CLI is installed but `~/.codex/config.toml` has a syntax error at line 147 (the platform will use its own `CODEX_HOME`, not touch that file). Gemini CLI is not installed.

## Subscription profiles (execution profiles)
An **execution profile** says which official CLI runs a session and how it authenticates. It holds no secrets: only a kind, an auth mode, a directory, limits and enabled flag.
| Field | Meaning |
|---|---|
| `id`, `name` | e.g. `claude-aico` |
| `kind` | `claude-code` or `codex` (adapter interface allows more later, e.g. Gemini CLI) |
| `authMode` | `subscription` (official CLI login stored in the profile directory) or `api_key` (env var **name**, never the value) |
| `configDir` | `CLAUDE_CONFIG_DIR` / `CODEX_HOME` for this profile; the user logs in there with the vendor's own `login` command |
| `maxConcurrent` | default 1 for subscription profiles, 3 for API-key profiles |
| `allowedTaskClasses` | e.g. `coding`, `qa`, `research` |
| `enabled`, `priority` | CEO controls |
Rules:
- The platform **never reads, copies, prints or stores** credential files or tokens. Login/renewal is always done by the CEO in a terminal with the vendor's command. No `setup-token`, no `auth.json` copying, no `--bare` workaround.
- For `subscription` mode the child process environment omits `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, and cloud flags so the stored login is used, and sets only `CLAUDE_CONFIG_DIR`; the run uses the user's installed, unmodified `claude` executable (`pathToClaudeCodeExecutable`).
- **Preflight** before accepting work on a profile: run `claude auth status` (with that config dir) and refuse to start if not logged in or if the login expires within 2 hours; surface "login expires <time>" in status so the CEO can renew.
- **No account rotation.** If a subscription profile hits its usage limit the profile enters a cooldown and its jobs wait (session `waiting`, reason `rate_limited`), they are not silently moved to another Claude account to dodge the limit. Moving to a different *provider* is allowed only as an explicit CEO-configured fallback (Phase 5b), and only for work that is safe to retry. The CEO's other Claude config directories are not used.
- Subscription usage is not billed per token. `total_cost_usd` is recorded as an **API-equivalent estimate** (`cost_basis = estimate`), used as a relative usage guard against project budgets, never as a bill. The real constraint is the plan's own usage limit (Pro is small; defaults keep 1 concurrent session per subscription profile, and platform runs compete with the CEO's own interactive Claude Code on the same plan).

## Global Constraints
- Internal service endpoints require header `X-Internal-Key` equal to `INTERNAL_API_KEY` (constant-time compare); if the env var is empty every internal call is refused (fail closed). Internal endpoints are never exposed through the web proxy.
- A session may start only if: employee is `active`; `ProjectAccess::check` passes; `BudgetService::canStart` is true; the worktree lock is acquired. Same `idempotency_key` returns the existing session (never a second one).
- Session states: `starting, running, waiting, blocked, completed, failed, interrupted, stopped`. Terminal: `completed, failed, stopped`. `interrupted` is recoverable. Invalid transitions return 409. Terminal states release the worktree lock; `interrupted` keeps it (the worktree must be inspected, never discarded).
- Office events are published only by Laravel from accepted transitions/heartbeats (origin `worker-manager`); nothing else may claim an employee is working.
- The SDK subprocess environment contains only `PATH`, `SystemRoot`/temp essentials and the single provider credential variable(s); no other secrets. `settingSources: []`. `cwd` is the worktree. A `PreToolUse` guard denies any file path outside the worktree and any git push/merge/branch-delete/force operation; protected branches are never touched by agents.
- Defaults (configurable): max concurrent sessions 4 overall but each profile's own `maxConcurrent` applies first (subscription profiles default 1), coding 3, QA 2, heartbeat 30 s, lease 90 s, retries 2, `maxTurns` 40, `maxBudgetUsd = min(task cap, project remaining) with 20% headroom`.
- A job names a task class, never a credential. The scheduler picks the highest-priority enabled profile that allows the class, has capacity, is not cooling down and passes preflight.
- Interrupted work is never blindly restarted: recovery first inspects the worktree (`git status --porcelain`, last commit) and records a `execution_recovery_events` row with the chosen action (`resume` via SDK `resume` id, `restart` with preserved changes noted in the prompt, `reassign`, `fail`).
- No test may require network access to Anthropic. Live-model tests run only when `AICO_LIVE_AGENT_TEST=1` and a credential exists.

## Review Focus
- Same idempotency key twice (e.g. retry after a network blip) → one session, one worktree lock.
- Employee who is not a member / budget exactly at limit / worktree path already locked → session refused with the right status and an audit row, nothing created.
- Heartbeat or transition for a terminal or unknown session → 409/404, no event published.
- Worker crash mid-session (no heartbeat) → lease expiry marks it `interrupted`, office shows offline, worktree and uncommitted changes preserved.
- Dirty worktree on recovery → changes preserved, never reset/cleaned.
- Agent tries to read or write outside the worktree, or to `git push`/`git branch -D` → denied by the guard.
- SDK fails to start (no credential/binary missing) → session `failed` with a clear reason, lock released, no stuck `running` row.
- Budget exceeded mid-run → run stopped, session `failed` (`budget_exceeded`), spend recorded once.

## File Structure
```
apps/api/database/migrations/*  (agent_sessions, execution_logs, execution_recovery_events, project_repositories.local_path)
apps/api/app/Models/{AgentSession,ExecutionLog,ExecutionRecoveryEvent}.php
apps/api/app/Services/{SessionService,SessionStateMachine}.php
apps/api/app/Http/Middleware/InternalKey.php
apps/api/app/Http/Controllers/{InternalSessionController,SessionController}.php
services/execution-engine/src/{git,guard,options,mapper,runner,sdk-runner,fake-runner}.ts (+tests)
services/worker-manager/src/{api,scheduler,lifecycle,recovery,queue,server,config,main}.ts (+tests)
scripts/worker-manager.ps1, scripts/live-agent-test.ps1
```

---

### Task 1: Internal auth and session create/transition (Laravel)
**Files:** `InternalKey` middleware (alias `internal`), migrations `agent_sessions`, `project_repositories.local_path`; `SessionStateMachine`, `SessionService`; `InternalSessionController` (`POST /internal/sessions`, `POST /internal/sessions/{session}/transition`); Test `InternalSessionTest.php`.
**Interfaces:** `SessionService::start(array $spec): array{0: AgentSession, 1: bool}` (spec: employee_id code, repository_id, task_ref, idempotency_key, worktree_path, branch, budget_cap_cents?); transitions `starting→running`, `running↔waiting`, `running→blocked→running`, `running|waiting|blocked→completed|failed|interrupted`, `interrupted→running|failed|stopped`; each accepted transition publishes the matching office event via `EventPublisher` and writes an audit row.
- [ ] Failing tests: `internal_key_required_and_empty_server_key_fails_closed`, `start_creates_session_locks_worktree_and_is_idempotent`, `non_member_refused_403_audited_nothing_created`, `budget_at_limit_refused_409`, `busy_worktree_refused_409`, `inactive_employee_422`, `valid_transitions_publish_matching_events` (stream read raw), `invalid_transition_409_no_event`, `terminal_transition_releases_lock_interrupted_keeps_it`, `unknown_session_404`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 2: Heartbeat, logs, cost, lease expiry, recovery records (Laravel)
**Files:** migrations `execution_logs`, `execution_recovery_events`; endpoints `POST /internal/sessions/{session}/heartbeat`, `/logs`, `/cost`, `/recovery`, `POST /internal/sessions/expire-leases`, `GET /internal/sessions?status=`; staff reads `GET /sessions`, `GET /sessions/{session}/logs` (ceo/admin/manager); Test `SessionLifecycleTest.php`.
**Interfaces:** heartbeat extends `lease_expires_at` by `config('agents.lease_seconds')` and publishes `employee.session.heartbeat`; cost uses `BudgetService::record` with key `session:{id}:{idempotency_key}`, response `{can_continue: bool}`; expire-leases marks overdue active sessions `interrupted`, writes a `lease_expired` recovery event, publishes `employee.session.interrupted`.
- [ ] Failing tests: `heartbeat_extends_lease_and_publishes_event`, `heartbeat_on_terminal_session_409_no_event`, `expire_leases_interrupts_only_overdue_active_sessions_idempotently`, `cost_recorded_once_per_key_and_can_continue_false_at_limit`, `logs_append_in_order_and_capped_at_100_per_call`, `recovery_event_recorded_with_action`, `staff_endpoints_require_role_and_hide_internal_key_paths`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 3: Git worktree manager (`services/execution-engine`)
**Files:** package scaffold; `git.ts`; Test `git.test.ts` (real git, temp dirs, no network).
**Interfaces:** `GitWorktrees.create({repoPath, worktreePath, branch, base}): Promise<void>` (`git worktree add -b`); `inspect(worktreePath): Promise<{branch, head, dirty: boolean, changedFiles: string[]}>`; `remove(worktreePath, {force:false})` refuses when dirty; branch names validated (`^(feature|bugfix|security|task)/[A-Za-z0-9._-]+$`, never a protected name).
- [ ] Failing tests: `creates_worktree_on_new_branch_from_base`, `second_create_same_path_fails_without_touching_first`, `inspect_reports_dirty_and_changed_files`, `remove_refuses_dirty_worktree_and_keeps_files`, `remove_clean_succeeds`, `rejects_protected_or_malformed_branch_names`, `paths_with_spaces_work`.
- [ ] Run (FAIL) → implement (spawn `git` with argument arrays, never a shell string) → run (PASS) → commit.

### Task 4: Guard, option builder, message mapper, Runner interface
**Files:** `guard.ts`, `options.ts`, `mapper.ts`, `runner.ts`, `fake-runner.ts`; Tests.
**Interfaces:** `isInsideWorktree(path, worktree): boolean` (resolves `..`, symlink-free string check, case-insensitive on win32); `denyReason(tool, input, worktree): string|null` (file tools with out-of-tree paths; `Bash` commands containing `git push`, `git branch -D/-d`, `git reset --hard origin`, `--force`, `rm -rf /`-style patterns); `buildOptions(spec): Options` returns the exact SDK options (cwd, allowedTools by profile, disallowedTools, `permissionMode:"dontAsk"`, `settingSources:[]`, `maxTurns`, `maxBudgetUsd`, scrubbed `env`, `abortController`); `mapMessage(msg): RunnerEvent|null`; `interface Runner { run(spec, signal): AsyncIterable<RunnerEvent> }` with events `started{sdkSessionId}`, `progress{text}`, `blocked{reason}`, `cost{cents}`, `finished{outcome:"success"|"failed",reason?}`.
- [ ] Failing tests: `guard_denies_paths_outside_worktree_including_dotdot_and_sibling_prefix`, `guard_allows_inside_and_case_variants_on_windows`, `guard_denies_git_push_force_branch_delete_but_allows_git_status_commit`, `env_contains_only_path_essentials_and_credential`, `options_set_cwd_dontAsk_no_settings_and_budget_headroom`, `mapper_maps_init_assistant_and_each_result_subtype`, `mapper_cost_rounds_up_to_cents`, `fake_runner_scripts_events_and_honours_abort`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 5: `AgentSdkRunner` (real SDK)
**Files:** `sdk-runner.ts`; Test `sdk-runner.test.ts`.
**Interfaces:** `new AgentSdkRunner({query?})` — `query` injectable for tests; wires `hooks.PreToolUse` to `denyReason`; abort → `close()`; maps SDK messages with `mapMessage`; a missing credential or failed start yields `finished{outcome:"failed", reason:"auth"|"startup"}` never an exception.
- [ ] Failing tests with an injected fake `query`: `forwards_options_and_prompt`, `pretooluse_hook_denies_out_of_tree_write`, `abort_closes_query`, `thrown_error_becomes_failed_finished_event_with_reason`, `budget_subtype_maps_to_budget_exceeded_reason`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.
- [ ] Offline smoke: run the real `query` once against an **empty temporary config directory** (logged out, so no model call is made) and confirm it yields a clean `failed`/`auth` finish. This proves the user's installed `claude` executable starts via `pathToClaudeCodeExecutable` and that a real auth error maps correctly. Fetch docs for the in-process tool / sandbox names if used. Rate-limit messages (`SDKRateLimitEvent`, `api_retry` with `error: "rate_limit"`) map to a `rate_limited` runner event.
- [ ] The `AICO_LIVE_AGENT_TEST=1` live test is written but skipped until the CEO creates a dedicated logged-in profile (`CLAUDE_CONFIG_DIR=<dir> claude auth login`). It makes one tiny read-only request in a temp worktree.

### Task 5a: Execution profiles and preflight
**Files:** `services/execution-engine/src/profiles.ts`, `preflight.ts`; `config/profiles.example.json` (committed, no secrets), real `config/profiles.json` git-ignored; Tests.
**Interfaces:** `loadProfiles(json): Profile[]` (validates; rejects any field named like a secret, `apiKeyEnv` must be an env var **name**); `childEnv(profile, baseEnv): Record<string,string>` (subscription: strips Anthropic credential/cloud vars, sets `CLAUDE_CONFIG_DIR`; api_key: passes only the named variable); `preflight(profile, exec): Promise<{ok, reason?, loginExpiresAt?, plan?}>` where `exec` runs `claude auth status` (injectable).
- [ ] Failing tests: `rejects_profiles_containing_secret_like_fields_or_literal_keys`, `subscription_env_strips_api_key_auth_token_and_cloud_flags_and_sets_config_dir`, `api_key_env_passes_only_the_named_variable`, `preflight_ok_when_logged_in_and_not_expiring`, `preflight_refuses_logged_out`, `preflight_refuses_login_expiring_within_2h_with_clear_reason`, `preflight_treats_unparseable_status_as_not_ok`, `no_code_path_reads_credentials_files` (grep-style test over `src/` for `.credentials.json` / `auth.json` reads).
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 5b: Codex adapter
**Files:** `codex-runner.ts`; Test `codex-runner.test.ts`.
**Interfaces:** `CodexRunner implements Runner`: spawns `codex exec -C <worktree> -s workspace-write -m <model> <prompt>` with `CODEX_HOME=<profile.configDir>` and a scrubbed env (argument array, no shell); reads `codex exec --help` output at build time to choose the JSON-output flag; maps lines to `RunnerEvent`; maps exit codes/auth errors to `finished{failed, reason}`; abort kills the process tree.
- [ ] Failing tests with a fake spawn: `uses_workspace_write_sandbox_never_danger_flags`, `passes_worktree_as_working_root`, `env_is_scrubbed_and_sets_codex_home`, `nonzero_exit_becomes_failed_with_reason`, `abort_kills_process_tree`, `refuses_dangerous_flags_even_if_profile_requests_them`.
- [ ] Run (FAIL) → implement → run (PASS) → commit. Live run only with `AICO_LIVE_AGENT_TEST=1` and a logged-in dedicated `CODEX_HOME`.

### Task 6: Worker-manager core
**Files:** `api.ts` (internal client with retries on 5xx only, idempotent calls), `scheduler.ts`, `lifecycle.ts`, `recovery.ts`, `config.ts`; Tests with an in-process fake API server and `FakeRunner`.
**Interfaces:** `Scheduler` enforces global/per-class limits and orders waiting jobs by project priority, deadline, enqueue time; `runSession(job, deps)` = start → worktree → run → heartbeat every `heartbeatMs` → transitions/cost/logs → cleanup; `decideRecovery(session, inspect): {action, reason}` pure.
- [ ] Failing tests: `scheduler_never_exceeds_global_class_or_profile_limits`, `scheduler_skips_profiles_that_are_disabled_cooling_down_or_fail_preflight`, `rate_limited_profile_enters_cooldown_job_waits_and_is_not_moved_to_another_claude_account`, `scheduler_orders_by_priority_then_deadline_then_age`, `happy_path_reports_started_running_cost_completed_and_removes_clean_worktree`, `refused_start_never_creates_worktree`, `runner_failure_marks_failed_with_reason_and_releases`, `blocked_event_transitions_to_blocked_and_back`, `heartbeats_sent_while_running_and_stop_after_finish`, `budget_cannot_continue_aborts_runner_and_fails_budget_exceeded`, `decideRecovery_dirty_resumable_prefers_resume`, `decideRecovery_dirty_without_sdk_session_restarts_with_changes_preserved_never_cleans`, `decideRecovery_missing_worktree_reassigns_or_fails`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 7: Queue, local control API, startup recovery
**Files:** `queue.ts` (BullMQ queue `aico:jobs`, attempts 2, exponential backoff), `server.ts` (127.0.0.1:15104, `X-Internal-Key`), `main.ts`, `scripts/worker-manager.ps1`; Tests against real Redis with a random prefix.
**Interfaces:** `POST /jobs {employee_id, repository_id, task_ref, prompt, class:"coding"|"qa"}` → 202 `{job_id}` (idempotent by `idempotency_key`); `GET /status` (queue depth, active sessions, limits); `POST /pause` / `/resume`; on boot: call `expire-leases`, list `interrupted` sessions, run `decideRecovery`, record recovery events, requeue resumable ones.
- [ ] Failing tests: `jobs_endpoint_requires_internal_key`, `same_idempotency_key_enqueues_once`, `pause_stops_starting_new_sessions_but_lets_running_finish`, `startup_recovery_marks_overdue_interrupted_and_enqueues_resume_for_resumable`, `status_reports_limits_and_depth`.
- [ ] Run (FAIL) → implement → run (PASS) → commit.

### Task 8: Phase 5 gate and live scenario
- [ ] Run all suites, builds, typechecks, `scripts/health.ps1`.
- [ ] Live scenario with `FakeRunner` against the real API + Redis + office-state + worker-manager: create three projects, enqueue jobs for BE-001/FE-001/APP-001, observe office WebSocket deltas working→completed produced by real transitions, kill the worker-manager mid-session and confirm lease expiry shows offline, worktree preserved, restart resumes via recovery.
- [ ] Offline SDK smoke (Task 5) result recorded; live model run reported as **pending a dedicated logged-in profile** with exact steps: in a terminal run `set CLAUDE_CONFIG_DIR=<dedicated dir>` then `claude auth login` (and optionally `set CODEX_HOME=<dir>` then `codex login`), add the directory to `config/profiles.json`, then `scripts/live-agent-test.ps1`. No token is ever pasted into chat or stored by the platform.
- [ ] Update `DEVELOPMENT_STATUS.md`, `ARCHITECTURE.md` (ports: worker-manager 15104), roadmap (add Phase 5b gateway); commit.

## Self-Review
- Coverage: sessions, preconditions (isolation/budget/lock), truthful events, heartbeat/lease, recovery, concurrency, worktrees, guard, SDK wrapper. Out of scope here: provider gateway/fallback/OpenAI/routing (Phase 5b), Plane/task source (Phase 6), PR creation (Phase 10), QA independence checks (Phase 9), Windows service wrapper (Phase 11).
- Risk: first real SDK run depends on the CEO supplying a credential; everything else is verifiable offline.
