# Architecture

Revision 1 (design only; nothing below is built yet).

## 1. Host constraints (inspected)
Windows 11, i5-11400H 6C/12T, 31.8 GB RAM (~11 GB free under existing load), Docker 29.6 (VM: 12 CPU / ~15.5 GB), WSL2 Ubuntu, Node 24.18, PHP 8.4, Composer 2.10, Git 2.45. About 20 unrelated containers already run, and ports 80, 8080 and 6379 are taken.
**Consequences:** isolated Compose project `aico`; all host ports in the 15000–15999 range; default agent concurrency 4 (ceiling, not target); no host Postgres install needed.

## 2. System overview
```mermaid
flowchart LR
  CEO([CEO]) --> WEB[apps/web<br/>React+R3F: Office · Command Center · Comms]
  CEO --> CLI[apps/cli company-ai]
  WEB -->|REST /api/v1| API[apps/api Laravel<br/>auth · RBAC · org · approvals · audit]
  CLI --> API
  WEB <-->|WebSocket| OFFICE[office-state-service]
  API <--> PG[(PostgreSQL + pgvector)]
  API <--> RD[(Redis / BullMQ)]
  API -->|signed internal calls| ORCH[orchestrator<br/>AI CTO · planning · assignment]
  ORCH --> GW[ai-provider-gateway<br/>routing · fallback · budgets]
  ORCH --> MEET[meeting-orchestrator]
  ORCH --> CHAT[chat-orchestrator]
  ORCH --> WM[worker-manager]
  WM --> EX[execution-engine<br/>Agent SDK sessions · git worktrees · docker]
  GW --> ANT[Anthropic] & OAI[OpenAI]
  ORCH <--> PLANE[plane-integration]:::ext
  EX <--> GH[github-integration]:::ext
  ORCH <--> MEM[memory-service<br/>pgvector retrieval · governance]
  ORCH --> SEC[cybersecurity-service]
  EX & MEET & CHAT & WM --> EVT{{event bus<br/>Redis streams}}
  EVT --> OFFICE
  PLANE -.-> PLN[(Plane, self-hosted)]
  classDef ext stroke-dasharray: 4 3
```

## 3. Service boundaries (kept deliberately few)
| Unit | Tech | Owns | Separate process? |
|---|---|---|---|
| `apps/api` | Laravel | users, org, employees, projects, approvals, audit, config, REST | yes |
| `services/orchestrator` | Node/TS | CTO logic, planning, assignment, routing decisions | yes |
| `services/worker-manager` | Node/TS | session lifecycle, leases, heartbeats, recovery | yes (isolation, Windows service) |
| `services/execution-engine` | Node/TS | Agent SDK runs, worktrees, sandbox | spawned by worker-manager |
| `services/ai-gateway` | Node/TS | provider adapters, profiles, health, fallback, usage | yes (holds credentials) |
| `services/office-state` | Node/TS | authoritative employee state, WebSocket fan-out | yes |
| `services/meeting` + `chat` | Node/TS | meetings, conversations | modules inside orchestrator initially |
| `services/memory` | Node/TS | embeddings, retrieval, curation | module initially, split if needed |
| `services/plane-integration`, `github-integration` | Node/TS | webhooks, sync, dedup | yes (secret boundary) |
| `services/cybersecurity` | Node/TS | audit pipelines, findings | module initially |

Analytics, notification, accounting/CRM/payroll/asset services from the master spec are **deferred**: no proven need for separate deployables, and they would consume RAM on a shared PC. They start as modules and get split only on a documented reason.

## 4. Organisation model
```mermaid
flowchart TD
  CEO --> CTO --> M1[Dept Manager] & M2[Dept Manager]
  M1 --> TL1[Team Lead] --> E1[AI Employee] & E2[AI Employee]
  M2 --> E3[AI Employee]
```
Hierarchy lives in `reporting_lines` (a DAG-checked tree), not code, so alternate structures are possible.

## 5. Multi-project isolation
```mermaid
flowchart LR
  subgraph PA[Project A] ; RA[repos] --- MA[memory ns] --- BA[budget] --- SA[secrets] ; end
  subgraph PB[Project B] ; RB[repos] --- MB[memory ns] --- BB[budget] --- SB[secrets] ; end
  SCH[scheduler] --> W1[session: BE-001 → A] & W2[session: FE-001 → B]
  W1 -. no access .- PB
  W2 -. no access .- PA
```
Rules: every query and retrieval is filtered by `project_id` plus caller authorisation; a worktree lock (unique per repo+path) prevents two sessions on one working directory; secrets are resolved at session start from the credential store and scoped to that project only.

## 6. Task lifecycle
```mermaid
stateDiagram-v2
  [*] --> Created
  Created --> Planned: CTO/senior plan
  Planned --> Assigned: explicit > manager > auto
  Assigned --> Running
  Running --> Blocked
  Blocked --> Running
  Running --> InReview
  InReview --> QA: independent agent
  QA --> SecurityReview
  SecurityReview --> AwaitingApproval
  AwaitingApproval --> Done: CEO approves
  QA --> Running: defects
  SecurityReview --> Running: findings
```
Assignment precedence: explicit CEO > explicit manager/senior > automatic. An implementer can never move its own task past QA.

## 7. Worker lifecycle and recovery
```mermaid
stateDiagram-v2
  [*] --> Scheduled --> Starting --> Running --> Waiting
  Waiting --> Running
  Running --> Completed
  Running --> Failed
  Running --> Interrupted: crash / reboot / lease expiry
  Interrupted --> Recovering: inspect worktree, keep uncommitted changes, load checkpoint
  Recovering --> Running: resume
  Recovering --> Reassigned: unrecoverable
  Completed --> Stopped
  Failed --> Stopped
```
Leases + 30 s heartbeats. Recovery never restarts blindly: it inspects the worktree and last checkpoint first, and tool calls carry idempotency keys so a resume cannot duplicate commits, PRs or deployments.

## 8. Event flow to the virtual office
```mermaid
sequenceDiagram
  participant WM as worker-manager
  participant BUS as event bus
  participant OS as office-state
  participant UI as 3D client
  WM->>BUS: session.started {employee, task, project}
  BUS->>OS: consume (idempotent by event id)
  OS->>OS: update authoritative state, location target, pose
  OS-->>UI: state_delta (WebSocket)
  UI->>UI: walk to desk, play typing
  Note over UI,OS: client never decides status; on reconnect it pulls a full snapshot
```

## 9. Provider gateway and fallback
Adapters: Anthropic (API / Agent SDK), OpenAI (Responses API), plus a user-operated Claude Code profile type (separate config dirs, logged in by the user through the official flow; the platform stores no tokens). Routing picks the cheapest suitable profile by task class under admin limits. Failover only for transient or capacity errors and only when the operation is idempotent or checkpointed; circuit breaker + cooldown per profile; every request records provider attribution and usage.

## 10. Security baseline
Argon2id passwords + TOTP MFA; RBAC plus resource-level project policy; internal services use signed (HMAC/JWT) calls on an internal Docker network, no public worker APIs; secrets in Windows Credential Manager (dev: env); webhooks verified; audit log append-only; agents run with per-project filesystem mounts, never the whole host.

## 11. Ports (host-published, all loopback)
Postgres 15432 · Redis 15379 · API 15080 · Web 15173 · Orchestrator 15101 · Gateway 15102 · Office-state 15103 (WS) · Worker-manager 15104 (internal only).

## 12. Decisions and open items
| # | Decision | Status |
|---|---|---|
| D1 | pnpm workspaces monorepo for TS; Laravel under `apps/api` | proposed |
| D2 | Postgres + pgvector first; no separate vector DB | proposed |
| D3 | Redis streams as event bus, BullMQ for jobs | proposed |
| D4 | Procedural avatars first, GLB optional later | **approved** (CEO) |
| D5 | Reception/visitor flow dropped | **approved** (CEO) |
| V1 | Claude Agent SDK capabilities/pricing, Reverb vs own WS, Plane token support | **to verify against live docs/instance before building** |

## 13. Event bus and office-state (implemented in Phase 4)
Stream `aico:events` (Redis, entries `event=<json envelope v1>`), consumer `services/office-state` on 127.0.0.1:15103. WebSocket: client sends `{type:"auth",token}` within 5 s (token verified against Laravel `/api/v1/auth/me`); server sends `{type:"snapshot",seq,server_time,employees}` then `{type:"delta",seq,employee}`; `GET /snapshot` (Bearer) is the polling fallback. Dev proxy: `/ws/office` and `/office-state` on the Vite server. Contract: `packages/events` (TS) mirrored by `EventPublisher::TYPES` (PHP, enforced by a test).

## 14. Agent runtime (implemented in Phase 5)
Laravel is the source of truth for `agent_sessions` and every state transition; it publishes the office events from accepted transitions only. `services/worker-manager` (127.0.0.1:15104, header `X-Internal-Key`) pulls jobs from the BullMQ queue `aico-jobs`, the scheduler picks an execution profile (limits: global 4, coding 3, QA 2, per-profile `maxConcurrent`), and `runSession` drives one session: start (budget/access/lock preconditions) -> git worktree -> `Runner` (Claude Agent SDK, Codex CLI, or the scripted `FakeRunner`) -> heartbeat every 30 s against a 90 s lease -> cost/logs -> terminal transition. Lease expiry marks a silent session `interrupted` (worktree and lock kept); recovery (boot and every 60 s) inspects the worktree and resumes, restarts with changes preserved, reassigns or fails, and records every decision in `execution_recovery_events`.
Execution profiles hold no secrets: a vendor CLI, an auth mode (subscription login in a dedicated config directory, or an API key read from a named environment variable), limits and enabled flags. The platform never reads credential files; the CEO logs in with the vendor command. A rate-limited profile cools down and its sessions wait; they are never moved to another account.
Safety: the SDK subprocess gets only PATH essentials plus the profile variable, `settingSources: []`, `permissionMode: dontAsk`, a PreToolUse guard that denies paths outside the worktree and `git push/merge/branch -d/--force`, and a budget with 20% headroom.

## 15. API gateways (Phase 5b)
A profile with `baseUrl` sends the vendor CLI through an OpenAI/Anthropic-compatible gateway such as OmniRoute (default `http://localhost:20128`) using an API key read from a named environment variable. The gateway does its own provider routing and fallback (combos); the platform chooses only the model/combo name per task class (`models: { coding, qa }`). The platform-level fallback is separate and explicit: a `fallbackOnly` profile receives only retry-safe jobs when no primary profile can start them. Subscription profiles and gateway profiles share the same lifecycle, guard, budget and event rules.

## 16. Tasks, assignment and Plane (Phase 6)
Laravel owns the task model (`tasks`, `task_events`, `task_assignments`) and its state machine; actor rules keep agents from moving a task past `in_review` and reserve `done` for the CEO. Assignment precedence is CEO > manager > auto, and auto-assign is rules-based and records its reason. `POST /tasks/{id}/dispatch` sends an assigned task to the worker-manager (`X-Internal-Key`, stable idempotency key, repository facts inline so the worker never calls back); from then on the task follows the real session through `TaskSessionSync` (running, blocked, `in_review` on completion, back to `assigned` with `last_failure` on failure).
Plane stays the source of truth for tasks that originate there: signed webhooks (HMAC-SHA256 of the raw body, `delivery_id` dedupe, `PLANE_PROJECT_MAP`) update title, description and priority only; status and assignee are never taken from Plane; delete/archive (`data: {}`) only cancels unstarted tasks. Status is pushed back best-effort through `PlaneClient` (fake / null / HTTP). There is no separate orchestrator service yet: it becomes one when LLM planning (Phase 7+) needs it.

## 17. Chat and meetings (Phase 7)
Every employee utterance comes from an `EmployeeResponder`: `WorkerTurnResponder` asks the worker-manager (`POST /turns`, `X-Internal-Key`) for one tool-less model turn that borrows an execution profile through the same dispatcher, limits and cooldowns as coding sessions (task class `chat`, scratch directory, never a worktree); `ScriptedResponder` is for tests and demo mode. Each stored message carries `source = human | model | simulated`, and the UI badges anything that is not a model answer. Failures are stored as failed messages with a readable reason.
A meeting is a sequence of turns: `advance` runs exactly one (round-robin over the participants, then the facilitator's JSON report turn), so it is resumable and visible. Presence is event-driven: `employee.meeting.joined` on start, `employee.meeting.turn` (with `speaking`) as the floor passes, `employee.meeting.left` when the meeting completes, is cancelled or goes stale; employees with an active agent session cannot be invited. The report is validated strictly, editable, and only the CEO's approval creates tasks (once, origin `meeting`).

## 18. Memory / second brain (Phase 8)
The vault (`AICO_VAULT_PATH`, plain markdown with YAML frontmatter and `[[links]]`, opens in Obsidian) is the source of truth; `memory_records` in Postgres is a rebuildable index (content hash, scope, status, full-text search) kept in sync by `MemoryIndexer` (sync-on-search with a short TTL, plus `php artisan memory:reindex`). All writes go through the API (`MemoryService`), which scans for secrets and enforces the approval line: org-wide or contradicting lessons wait as `memory_note` approval requests, everything else saves directly. Retrieval is SQL-scoped first (approved org notes, approved/unreviewed notes of the employee's own project or own scope; never proposed, rejected or broken), then ranked by full-text; the top few are injected into task prompts and meeting turns as quoted, capped reference data. Employees never touch the filesystem; capture failures never block task or meeting flow.

Details that matter when changing this code:
- **One lock for every vault writer.** Sync, capture (file + row), an approval decision and `memory:reindex` all run under the cache lock `memory:index:sync` (`MemoryIndexer::locked`, wait `memory.lock_wait_seconds`). A capture that cannot get it fails closed (`memory.capture.failed`), a decision answers 409 `memory_busy`, reindex reports that a sync is running. A sync also deletes a row only if the row existed before its file listing and the file is still missing at delete time.
- **No sync inside a long transaction.** Meeting turns run inside `advance()`'s transaction (which spans the LLM call), so they call `MemoryPrompt::section(..., sync: false)` and read the current index; task dispatch syncs.
- **The indexer rewrites a CEO file in one case only:** a scope-only edit of a `proposed` note is the CEO's approval, so the indexer flips the file's `status:` line to `approved` (nothing else changes) and stores the new hash, keeping the vault a complete source for rebuilding the index.
- **Notes added by a file** are audited (`memory.note.added_by_file`); a `proposed` one gets (or re-links) a pending `memory_note` approval request. Secret masking is audited as `memory.secret.redacted` (count and path, never the text).
- **Usage granularity:** a meeting turn's usage row has `subject_type = meeting_turn` and `subject_id` = the meeting id, so usage is per meeting, not per individual turn. Task usage uses `subject_type = task`.
- **Trust boundary:** coding agents have Bash/Write tools. The vault must live outside every agent worktree and be protected with an NTFS ACL so the worker account cannot write it; until then a prompt-injected agent could plant a note file (for example an approved org note). File-born notes are audited so this is at least visible.

## 19. Quality gates (Phase 9)
Findings (`findings` table: task, stage `qa|security`, severity `critical|high|medium|low|info`, status `open|fixed|waived`, source `human|model|simulated`, reporter, waive reason) hang off tasks. The release gate lives in `TaskService::move`, inside the task row lock: any exit from `qa`, `security_review` or `awaiting_approval` (except back to `running` or to `cancelled`) with an open critical/high finding throws `ReleaseBlocked`, surfaced as 409 `release_blocked` with the findings listed; there is no path around it, including direct service calls by the CEO. `advance` (staff) steps in_review -> qa -> security_review -> awaiting_approval (optional `from` guards against stale double clicks); `approve` and `waive` are CEO-only and audited (`task.approve`, `finding.waive` with the reason). Only the CEO can waive. Marking a finding fixed (`finding.fix`) is open to CEO/admin/manager and is an unverified attestation: it records `fixed_by` (user id) and is audited, but nothing checks the fix, so any of them can clear a critical/high finding at the qa/security stages (only `done` needs the CEO). Under the finding row lock `markFixed` and `waive` accept only an `open` finding (re-waiving a waived one is idempotent); otherwise `FindingStateConflict` becomes 409 `invalid_state`.
A review run (`POST /tasks/{id}/review`, `ReviewService`) picks a reviewer from the qa department among project members who is never the assignee, a prior assignee or a prior session worker (409 `no_reviewer` otherwise), sends a sanitised, capped prompt of task metadata, and `FindingParser` strictly validates the JSON reply. Stage and source are set by the server, never the reply; garbage, failed or stage-changed runs store nothing and record `review_failed` (valid runs record `review_completed`); re-runs dedupe against open findings. Scripted-responder findings are marked `[Simulated]`.

## 20. GitHub and merge approval (Phase 10)
**Client boundary.** `GitHubClient` has three implementations: `NullGitHubClient` (no token: every call throws `GitHubUnavailable`, the API answers 503 `github_unavailable`), `FakeGitHubClient` (tests only; there is no demo or runtime binding for it, so `source = simulated` arises only in tests) and `HttpGitHubClient` (REST, `X-GitHub-Api-Version: 2022-11-28`, 5 s connect and 15 s total timeout). The token comes only from `AICO_GITHUB_TOKEN`; `AICO_GITHUB_API_URL` optionally overrides `https://api.github.com` (GitHub Enterprise). The token is never stored or returned; messages from the HTTP client are redacted before they reach an API response.

**Data.** `pull_requests` (task, repository, branch, `base_branch` as stored when opened, `number`, `url`, `head_sha`, `status open|merge_pending|merged|closed` (`merge_pending` exists only inside the execution transaction and is never visible to other readers), `opened_by`, `merged_by`, `merge_approval_id`, `merge_error`, `source github|simulated`). At most one active (open or merge_pending) PR per task and repository.

**Flow.** `POST /tasks/{task}/pull-requests` (staff) opens a PR from the branch of the latest agent session for that task and repository into the repository `default_branch`; the task must be `awaiting_approval` or `done`; a repeat call returns the existing active PR. `POST /pull-requests/{pr}/refresh` takes the PR row lock and then syncs state and head sha from GitHub (merged and closed are recorded; a changed sha voids approvals for the old sha; pending requests of a merged or closed PR are auto-rejected). `POST /pull-requests/{pr}/merge` asks for a merge: on an unprotected base it first records GitHub's current head sha and base (so a push since Open does not fail the first merge; a retarget onto a protected branch turns it into an approval request) and then merges, on a protected base it returns 202 `approval_required` with a pending `pr_merge` approval.

**Protected rule.** A base is protected if it matches the repository `protected_branches` or the repository `default_branch`, which is always protected whatever the list says. Names are compared case-sensitively after trimming and removing a `refs/heads/` prefix; glob patterns are rejected on input, not interpreted. The rule is evaluated against the stored base and again against the base GitHub reports at request and execute time; if GitHub's base differs, the stored base is updated, every usable approval is voided and the call is refused (`base_changed`); a missing base from GitHub is `base_unknown` and refuses.

**Approvals.** A `pr_merge` approval is bound to the PR, the head sha and the base. One pending approval exists per PR and sha; its idempotency key is `pr-merge:{pr_id}:{n}` with `n` the number of `pr_merge` approvals already created for that PR. It is single use: any failure after it was approved (head or base change, release block, GitHub error, unavailability) voids it (`void_reason` in the payload, audit `pr.merge_approval.void`) and a retry needs a new request and a new CEO decision. Approvals for another sha are voided on request, refresh and execute. Only a CEO decision counts: execution re-checks that `decided_by` is a CEO user.

**Execution.** `executeMerge` is the only path that calls GitHub's merge. It runs in one transaction holding the PR row lock then the task row lock (finding creation takes the same task lock, so the release gate cannot change underneath it), re-checks task state, the approval, head sha, base and the Phase 9 gate (open critical/high findings give 409 `release_blocked`), re-reads the PR from GitHub, then merges passing the sha so GitHub refuses a moved head. The CEO approves in the PR panel: approving a `pr_merge` request decides it under the approval row lock and merges in the same call. There is no separate approvals screen.

**Ambiguous outcome.** If GitHub cannot be reached, gives no answer or answers 5xx, the merge may or may not have happened. The PR returns to `open` with `merge_error = merge_unknown: ...`, the approval is voided, `pr.merge.unknown` is audited and the API answers 503. The operator uses Refresh to learn the real state; a merged PR is then recorded as merged. Definite GitHub refusals set `merge_error`, return the PR to `open` and give 502 `github_error`.

**Audit actions.** `pr.open`, `pr.open_unrecorded`, `pr.refresh`, `pr.head_sync`, `pr.merge.request`, `pr.merge` (allowed or denied with a reason), `pr.merge.unknown`, `pr.merge_approval.void`, `pr.merge_approval.auto_reject`, plus the generic `approval.approve|reject`.

**Limits (stated plainly).**
- The GitHub REST paths and payloads in `HttpGitHubClient` are **unverified against live GitHub**; tests use `Http::fake` and `FakeGitHubClient` only.
- **Branch push is not automated.** Agents and the API never push (the command guard forbids it); an operator pushes the session branch, or a later phase adds it. Opening a PR for an unpushed branch fails at GitHub.
- No webhooks (state changes only via Refresh), no CI or status-check gating, no auto-merge, no GitHub App; access is one token.
- If GitHub opens the PR but the local insert fails, the PR is orphaned: `pr.open_unrecorded` is audited with number and URL and nothing is adopted automatically.
- PR and task row locks are held across the GitHub HTTP calls (up to 15 s each).
- Every PR targets `default_branch`, which is always protected, so a direct merge without approval is possible only after the PR is retargeted on GitHub to an unprotected branch.
- worker-manager does not yet consume `protected_branches`.
- Phase 9 "mark fixed" is an unverified attestation, so findings can be cleared before an unprotected merge; the gate only counts open critical/high findings.
- No separate approvals screen: the CEO decides in the PR panel.
- The PR panel shows only while the task is `awaiting_approval` or `done`. A pending merge approval on a task moved back cannot be decided in the UI; it is still listed by `GET /approvals`, and execution would refuse it (task state is re-checked).
- Merges and closes done outside the platform are recorded by Refresh without `merged_by` or an approval link, and are not labelled as external.
- After an unknown-outcome merge that actually succeeded, the approval shows voided (`github_unavailable`) although the code was merged; Refresh records the PR as merged.
- Recovery for an orphaned or closed PR: close it on GitHub, then Open PR again. Refresh does not pick up a PR reopened on GitHub (closed is terminal locally).
