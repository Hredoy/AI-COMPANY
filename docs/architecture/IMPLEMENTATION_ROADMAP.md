# Implementation Roadmap

The 3D office is a parallel track, not a last phase. Every phase has exit criteria that must be demonstrated before the next begins. No time estimates are promised until Phase 1 produces a measured velocity.

## First vertical slice (the target before any breadth)
One department (Engineering) · several real employee sessions · office reflecting them live · one real conference meeting ending in a CEO-approved decision · persistent chat · provider fallback demonstrated.

## Phases
| # | Phase | Office track | Exit criteria |
|---|---|---|---|
| 0 | Docs & decisions (now) | prototype cloned | docs reviewed; V1 items verified |
| 1 | Foundation: monorepo, Compose (pg+pgvector, redis), Laravel API, auth/MFA/RBAC/audit, web shell | R3F app scaffold renders empty office | stack boots with one command; auth + audit tests pass; health endpoint |
| 2 | Organisation & workforce: departments, templates, 24 employees seeded, hire-with-approval | rooms/avatars/desks from API; **simulated** roster labelled as such | 24 employees in DB and visible in 3D and 2D; hire flow needs CEO approval |
| 3 | Multi-project: projects, repos, budgets, isolation, dependencies | project filter in office | three projects isolated in tests |
| 4 | Event bus + office-state service | real events drive poses; snapshot/reconnect | killing the socket shows stale badge then recovers |
| 5 | Agent runtime: sessions, worktrees, scheduler, heartbeats, recovery, execution profiles (Claude Code, Codex) | working/blocked/idle from real transitions | a task runs in a worktree; avatar reflects it truthfully; crash + recovery preserves work (live model run pending a logged-in profile) |
| 5b | API-key gateway profiles (OmniRoute): per-class model routing, gateway preflight, explicit retry-safe fallback | none | gateway profile passes preflight; coding/QA use their configured models; fallback only for retry-safe jobs (live check pending a running gateway) |
| 6 | Tasks, assignment (CEO > manager > auto), dispatch to the runtime, Plane boundary (LLM CTO planning deferred) | Tasks tab; office shows real sessions per task | direct + auto assignment; task status follows real sessions; Plane **live check pending until instance configured** |
| 7 | Chat + turn-based meetings, decision report, CEO approval gates task creation (employee-to-employee chat deferred) | Chat/Meetings tabs; `in_meeting` + speaker marker from events | meeting → decision report → CEO approval gates task creation (real-model turns pending a working profile) |
| 8 | Second Brain & learning | memory panels | cross-employee retrieval with source refs; isolation test. **Implemented (branch `phase-8-second-brain`):** Obsidian vault + index, outcome/decision/lesson capture, CEO approval line, scoped retrieval into task prompts and meeting turns, Memory tab; demonstrated by `MemoryExitCriteriaTest` (capture, approval, retrieval, isolation, edit/delete). **Pending:** semantic (embedding) search; lessons from a real model (only scripted/log-block paths tested) |
| 9 | QA + cybersecurity + release gates | SQA/SEC rooms | Critical finding blocks approval. **Implemented (branch `phase-9-quality-gates`):** findings, release gate in `TaskService::move`, advance/approve, CEO-only waive, independent scripted/model review run, findings panel; demonstrated by `QualityExitCriteriaTest`. **Pending:** real test/scan execution, automatic rework loop, dedicated security department, SQA/SEC rooms |
| 10 | GitHub, approvals hardening | PR/approval panels | protected merge needs CEO approval **Implemented (branch `phase-10-github-merge-approval`):** GitHub client (null/fake/HTTP, token env), `pull_requests`, open/refresh/merge, protected-base rule (default branch always protected), single-use `pr_merge` approvals bound to head sha and base, ambiguous-outcome handling, PR panel with CEO approve/reject; demonstrated by the GitHub merge-approval exit-criteria test. **Pending:** live verification of GitHub REST paths, automated branch push, webhooks, CI gating, auto-merge, GitHub App, worker-manager use of protected branches, separate approvals screen |
| 11 | More departments, CLI, analytics, Windows service, backups, hardening | room layout config | acceptance scenarios 1–14 and A–H pass. **Implemented 11a (branch `phase-11a-backups`):** backup, verify and guarded restore of Postgres and the vault, proven by a scratch-database round trip. **Pending:** departments, CLI, analytics, Windows service, hardening, scheduled backups; the acceptance scenarios themselves are not yet written |

## Risk register
| Risk | Mitigation |
|---|---|
| Shared PC RAM (~11 GB free) | concurrency ceiling 4, idle shutdown, defer optional services |
| Agent SDK / Plane behaviour differs from assumptions | verify (V1) before building dependent phases |
| Provider ToS / account rules | official login flows only; no token handling; no limit evasion |
| Scope creep from 22+ docs | write each doc against built behaviour; drift is the real cost |
| 3D perf with 24+ avatars | frame-time test at Phase 2 gate |
