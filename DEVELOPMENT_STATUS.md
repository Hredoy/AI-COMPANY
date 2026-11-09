# Development Status

_Last updated: 2026-11-09_

## Current phase
**Phase 2 — Organisation & workforce: implemented on branch `phase-2-workforce`, awaiting CEO review/merge.** Phase 1 is merged into `main`. Phase 3 not started.

## Completed (verified by running)
- **Phase 1:** infra stack, auth (Argon2id, Sanctum, TOTP MFA), RBAC, append-only audit log, throttling, web shell.
- **Phase 2:**
  - Departments (create/rename/deactivate; 409 if active employees), employees with manager hierarchy (`employees.manager_id`, cycle-checked).
  - Employee templates in the DB (7 roles); versioned prompts (propose → CEO approve → previous superseded; active prompt never mutated in place).
  - Hire-from-template flow: generates job description, skills, tools, KPIs, model/permission profile, cost estimate; employee stays `pending` until the CEO approves; idempotent approve; idempotency keys; race-safe IDs (per-prefix advisory lock).
  - Seeded 24 engineering employees with exact IDs (SE-001..004, BE-001..004, FE-001..004, UX-001..002, APP-001..004, DEVOPS-001..002, QA-001..004) with distinct role/focus prompts.
  - Office: rooms (ported floor-plan coordinates), workstations, deterministic avatar parameters; `/office/layout`, `/office/roster`.
  - Web: rooms + seated avatars from API data in 3D, 2D Directory fallback, empty states; status shown as `simulated`.

## Test results (2026-11-09)
| Suite | Result |
|---|---|
| `php artisan test` (apps/api) | 62/62 pass |
| `pnpm -r test` (apps/web) | 11/11 pass |
| `pnpm -r build` | pass |
| `scripts/health.ps1` | exit 0 |
| Live smoke (curl via Vite proxy): login, roster = 24 all `simulated`, layout rooms/desk counts, invalid hire = 422, unauthenticated = 401 | verified |

## Not verified
- The 3D scene has **not been visually inspected in a browser** (only build, unit tests and API data checks).
- Plane, GitHub, Claude Agent SDK, OpenAI: not started.

## Bug found by live check and fixed
Unauthenticated requests without `Accept: application/json` returned 500 (login-route redirect). Fixed with a regression test (`redirectGuestsTo(null)`).

## Known issues / deferred
- `GET /employees/{id}` returns the active system prompt to any authenticated role; restrict to ceo/admin/manager before multi-user use.
- Concurrent hire requests with the same idempotency key could hit the unique index and return 500 instead of the existing request.
- `POST /api/v1/_probe/write` test route exists in all environments — remove or env-gate before deployment.
- Web bundle >500 kB (three.js); code-split later.
- Skill scores, availability, performance, training tables deferred until real task data exists.
- Reporting hierarchy is single-manager (`manager_id`); matrix orgs would need a join table.
- `apps/api/CLAUDE.md` asks to install `laravel/boost`; skipped (auto-mode blocked the self-modifying install) — owner decision.
- Dev `.env` holds a generated CEO password (gitignored). Rotate and enable MFA before real use.

## Blockers / open decisions
- V1 still open: Agent SDK capabilities, Plane instance URL + token support, real-time transport.

## Next actions
1. CEO review/merge of `phase-2-workforce`; ideally open the app and look at the 3D office.
2. Phase 3: projects, repositories, budgets, isolation, cross-project dependencies.
