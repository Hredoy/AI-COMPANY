# Development Status

_Last updated: 2026-11-09_

## Current phase
**Phase 1 — Foundation: implemented on branch `phase-1-foundation`, awaiting CEO review/merge.** Phase 2 not started.

## Completed (verified by running, 2026-11-09)
- Infra: Compose project `aico` — Postgres 16 + pgvector (127.0.0.1:15432, `aico` + `aico_test`), Redis 7 (127.0.0.1:15379). `scripts/health.ps1` exit 0.
- API (Laravel 13.40, PHP 8.4): `/api/v1/health`, login (Argon2id, Sanctum, 8 h expiry), logout, `me`, TOTP MFA with replay protection, role middleware, append-only audit log (Postgres trigger), structured JSON errors, login throttling (5/min per email+IP, 20/min per IP).
- Web (Vite + React + TS + Tailwind + R3F): login, view switcher (Office / Command Center / Communication) preserving project context, empty 3D scene, WebGL-unavailable fallback, health card from the real endpoint.
- Shared types package.

## Test results
| Suite | Result |
|---|---|
| `php artisan test` (apps/api) | 23/23 pass |
| `pnpm -r test` (apps/web) | 5/5 pass |
| `pnpm -r build` | pass |
| Live smoke via Vite proxy: health, valid login, invalid login | verified with curl |

## Not verified
- The 3D scene was **not visually inspected in a browser** (no WebGL check run here); only build/tests/typecheck.
- Plane, GitHub, Claude Agent SDK, OpenAI: not started; no live verification.

## Known issues / deferred
- `POST /api/v1/_probe/write` test route exists in all environments (role-gated, no-op) — remove or env-gate before any deployment.
- Web bundle >500 kB (three.js); code-split later.
- Audit immutability is a trigger; DB-role hardening pending.
- `apps/api/CLAUDE.md` asks to install `laravel/boost`; auto-mode blocked the self-modifying `boost:install`, so it was skipped — owner decision.
- Dev `.env` holds a generated CEO password (`CEO_PASSWORD`, gitignored). Rotate/enable MFA before real use.

## Blockers / open decisions
- V1 still open: Agent SDK capabilities, Plane instance URL + token support, real-time transport (Reverb vs own WS).

## Next actions
1. CEO review of branch; merge to `main`.
2. Phase 2: org tables, 24-employee seed, hire-with-approval, rooms/avatars from API (simulated roster labelled as such).
