# Development Status

_Last updated: 2026-11-09_

## Current phase
**Phase 3 � Multi-project management: implemented on branch `phase-3-projects`, awaiting CEO review/merge.** Phases 1-2 are merged into `main`. Phase 4 not started.

## Completed (verified by running)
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

## Test results (2026-11-09)
| Suite | Result |
|---|---|
| `php artisan test` (apps/api) | 109/109 pass |
| `pnpm -r test` (apps/web) | 17/17 pass |
| `pnpm -r build` | pass |
| `scripts/health.ps1` | exit 0 |
| Live smoke (Phase 2): roster = 24 all `simulated`, layout, invalid hire = 422, unauthenticated = 401 | verified |
| Live multi-project scenario against the running API (3 projects/3 repos/3 orgs, isolation matrix, worktree locks, independent budgets, dependency cycle refusal, audited denials) | 30/30 checks passed; dev DB reseeded afterwards |

## Not verified
- The 3D scene has **not been visually inspected in a browser** (only build, unit tests and API data checks).
- Plane, GitHub, Claude Agent SDK, OpenAI: not started.

## Bug found by live check and fixed
Unauthenticated requests without `Accept: application/json` returned 500 (login-route redirect). Fixed with a regression test (`redirectGuestsTo(null)`).

## Known issues / deferred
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

## Blockers / open decisions
- V1 still open: Agent SDK capabilities, Plane instance URL + token support, real-time transport.

## Next actions
1. CEO review/merge of `phase-3-projects`.
2. Phase 4: event bus + office-state service (real events drive avatar poses; snapshot/reconnect; stale badge).
