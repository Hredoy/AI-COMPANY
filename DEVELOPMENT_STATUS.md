# Development Status

_Last updated: 2026-11-09_

## Current phase
**Phase 4 - Event bus + office-state service: implemented on branch `phase-4-office-state`, awaiting CEO review/merge.** Phases 1-3 are merged into `main`. Phase 5 not started.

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

- **Phase 4:**
  - `packages/events`: event envelope v1, validator, pure reducer (duplicate/out-of-order safe, heartbeat cannot resurrect, completed => available + "awaiting review", never "done"), lease expiry.
  - `services/office-state` (Node/TS, 127.0.0.1:15103): Redis-stream consumer with resume cursor and event-id dedupe, Redis-backed state, authenticated WebSocket (snapshot then deltas, monotonic seq, 4401 on bad/no auth, payload cap, ping/pong) and HTTP `/snapshot`, lease sweeper. Run with `scripts/office-state.ps1`.
  - Laravel: `EventPublisher` (raw, unprefixed XADD with MAXLEN), flagged `POST /api/v1/office/events` (ceo/admin, `OFFICE_ALLOW_MANUAL_EVENTS`, origin forced to `manual`), contract test keeping PHP and TS event types identical.
  - Web: `useOfficeState` (live / reconnecting with HTTP polling / stale, backoff, 4401 stops retries), truthful poses (only `working` types), blocked/meeting markers, offline fade, walk between desk and idle spot, connection badge, Directory shows real status with a "manual test" badge.

## Test results (2026-11-09)
| Suite | Result |
|---|---|
| `php artisan test` (apps/api) | 118/118 pass |
| `pnpm -r test`: events 24/24, office-state 35/35 (real Redis), web 35/35 | pass |
| `pnpm -r build` | pass |
| `scripts/health.ps1` | exit 0 |
| Live smoke (Phase 2): roster = 24 all `simulated`, layout, invalid hire = 422, unauthenticated = 401 | verified |
| Live Phase 4 scenario through the Vite proxy: unauthenticated socket closed (4401, nothing sent), snapshot, deltas for started/blocked/unblocked/completed (origin manual), seq monotonic, unknown employee 422, HTTP snapshot 401/200, lease expiry with no event, service killed + event published while down + restart => state and the missed event recovered | 14/14 checks passed |
| Live multi-project scenario (Phase 3) against the running API (3 projects/3 repos/3 orgs, isolation matrix, worktree locks, independent budgets, dependency cycle refusal, audited denials) | 30/30 checks passed; dev DB reseeded afterwards |

## Not verified
- The 3D scene has **not been visually inspected in a browser** (only build, unit tests and API data checks).
- Plane, GitHub, Claude Agent SDK, OpenAI: not started.

## Bug found by live check and fixed
Unauthenticated requests without `Accept: application/json` returned 500 (login-route redirect). Fixed with a regression test (`redirectGuestsTo(null)`).

## Known issues / deferred
- **No real event producer yet:** only the flagged manual endpoint publishes events. Worker-manager (Phase 5) will be the first real producer. Until then the office honestly shows everyone as available.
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

## Blockers / open decisions
- V1 still open: Agent SDK capabilities, Plane instance URL + token support, real-time transport.

## Next actions
1. CEO review/merge of `phase-4-office-state`; open the app and watch the office react to manual events (set `OFFICE_ALLOW_MANUAL_EVENTS=true`).
2. Phase 5: AI gateway + first real Agent SDK session in a git worktree, emitting real events. Needs the open V1 verification (Agent SDK capabilities, credentials via env).
