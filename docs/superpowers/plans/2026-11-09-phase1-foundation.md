# Phase 1 Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A one-command local stack (Postgres+pgvector, Redis, Laravel API, React web shell) with authenticated, audited, role-protected API access and an empty R3F office scene.

**Architecture:** pnpm workspace for TypeScript apps/packages; Laravel in `apps/api`; Docker Compose project `aico` runs only infrastructure (Postgres, Redis) plus optional containers for api/web; apps run natively in dev for speed. Everything binds to 127.0.0.1 on ports 15xxx.

**Tech Stack:** pnpm, Node 24, TypeScript strict, Vite, React, Tailwind, three + @react-three/fiber + @react-three/drei, Vitest; PHP 8.4, Laravel (latest stable at install time, version recorded in `docs/architecture/VERSIONS.md`), Sanctum, Pest, pragmarx/google2fa; PostgreSQL 16 + pgvector, Redis 7.

**Spec:** `docs/architecture/ARCHITECTURE.md`, `VIRTUAL_OFFICE_DESIGN.md`, `DATABASE_DESIGN.md`, `IMPLEMENTATION_ROADMAP.md` (Phase 1 row).

## Global Constraints
- Compose project name `aico`; host ports bind `127.0.0.1` only: Postgres 15432, Redis 15379, API 15080, Web 15173.
- Do not stop, modify or reuse any existing container; ports 80, 8080, 6379 are taken by others.
- Passwords Argon2id; TOTP MFA supported; no secret committed (`.env` ignored, `.env.example` committed).
- Audit log is append-only (no update/delete route or model method).
- Strict TypeScript; Laravel conventions; every request validated; structured errors `{error:{code,message,details?}}`.
- Existing `E:\coderstaff` is never modified. `apps/office-prototype` is reference only.
- No feature may be claimed complete without its test passing.

## Review Focus
- Login with wrong password repeated many times → throttled (429), not unlimited attempts.
- Expired/revoked token → 401 with structured error, never a 500.
- User with role `viewer` calling a write endpoint → 403 and an audit entry for the denial.
- MFA-enabled user logging in without a code → no token issued.
- Health endpoint when Postgres is down → reports `degraded`, does not crash.
- Web app with WebGL unavailable → shows the 2D fallback message, no blank screen.

## File Structure
```
.gitignore  .env.example  package.json  pnpm-workspace.yaml  tsconfig.base.json
docker-compose.yml
scripts/up.ps1  scripts/down.ps1  scripts/health.ps1
infrastructure/postgres/init/01-extensions.sql
apps/api/            (Laravel)
apps/web/            (Vite React TS)
packages/shared-types/   (ApiError, Role, HealthStatus types)
docs/architecture/VERSIONS.md
```

---

### Task 1: Repo, workspace and infrastructure stack

**Files:** Create `.gitignore`, `.env.example`, `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `docker-compose.yml`, `infrastructure/postgres/init/01-extensions.sql`, `scripts/{up,down,health}.ps1`, `docs/architecture/VERSIONS.md`.

**Interfaces:** Produces env vars `DB_HOST=127.0.0.1 DB_PORT=15432 DB_DATABASE=aico DB_USERNAME DB_PASSWORD REDIS_PORT=15379` consumed by Task 2.

- [ ] **Step 1:** `git init` in `E:\AI-COMPANY`; install pnpm (`npm i -g pnpm`) and record versions in `VERSIONS.md`.
- [ ] **Step 2:** Write `docker-compose.yml` with `name: aico`, service `postgres` (pgvector/pgvector:pg16 image, volume, healthcheck `pg_isready`, init script `CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pgcrypto;`) and `redis` (redis:7-alpine, `--requirepass`, healthcheck). Ports bound to `127.0.0.1`.
- [ ] **Step 3:** `scripts/health.ps1` exits non-zero unless both containers report healthy and `SELECT extname FROM pg_extension` lists `vector`.
- [ ] **Step 4:** Run `docker compose up -d` then `scripts/health.ps1`. Expected: exit 0; `docker ps` still shows all pre-existing containers.
- [ ] **Step 5:** Commit `chore: infrastructure stack and workspace`.

### Task 2: Laravel API skeleton with health endpoint

**Files:** Create `apps/api` (composer create-project), `routes/api.php`, `app/Http/Controllers/HealthController.php`; Test `tests/Feature/HealthTest.php`.

**Interfaces:** Produces `GET /api/v1/health` → `{status:"ok"|"degraded", checks:{database:bool, redis:bool}, version:string}`.

- [ ] **Step 1:** Create the project, configure `.env` for Postgres/Redis from Task 1, set Pest as test runner, test database `aico_test`.
- [ ] **Step 2:** Failing tests `health_ok_when_dependencies_up` (200, status ok) and `health_degraded_when_database_unreachable` (config a bad DB port; expects 200 with `status=degraded`, `checks.database=false`).
- [ ] **Step 3:** Run `php artisan test --filter=Health`; expect FAIL (404).
- [ ] **Step 4:** Implement `HealthController::__invoke(): JsonResponse` under prefix `/api/v1`; catch connection exceptions per check.
- [ ] **Step 5:** Run tests; expect PASS. Commit `feat(api): health endpoint`.

### Task 3: Users, roles, auth tokens, throttling

**Files:** Migrations for `users` (uuid pk, `role` enum `ceo|admin|manager|viewer`, argon2id hash) ; `app/Http/Controllers/AuthController.php`; `app/Http/Requests/LoginRequest.php`; Test `tests/Feature/AuthTest.php`.

**Interfaces:** Produces `POST /api/v1/auth/login {email,password,otp?}` → `{token,user}`; `POST /auth/logout`; `GET /auth/me`; Sanctum bearer middleware `auth:sanctum`; `Gate`/middleware `role:ceo,admin`.

- [ ] **Step 1:** Failing tests: `login_returns_token`, `wrong_password_returns_401_structured_error`, `sixth_failed_attempt_in_a_minute_returns_429`, `expired_token_returns_401_not_500`, `me_requires_token`.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement with Sanctum, hashing driver `argon2id`, rate limiter `login` = 5/min per email+IP, global exception renderer producing the `{error:{code,message}}` shape.
- [ ] **Step 4:** Run; expect PASS. Commit `feat(api): authentication`.

### Task 4: MFA (TOTP)

**Files:** Migration adding `mfa_secret` (encrypted cast), `mfa_enabled`; `MfaController` (`POST /auth/mfa/enroll`, `/auth/mfa/confirm`); Test `tests/Feature/MfaTest.php`.

**Interfaces:** Consumes Task 3 login; login with `mfa_enabled` and missing/invalid `otp` returns 401 `mfa_required` and issues no token.

- [ ] **Step 1:** Failing tests: `enroll_returns_otpauth_uri`, `login_without_otp_issues_no_token`, `login_with_valid_otp_succeeds`, `reused_otp_in_same_window_is_rejected`.
- [ ] **Step 2–4:** Run (FAIL) → implement with `pragmarx/google2fa` (store last used timestep to block replay) → run (PASS).
- [ ] **Step 5:** Commit `feat(api): totp mfa`.

### Task 5: RBAC and append-only audit log

**Files:** Migration `audit_logs` (uuid, actor_id nullable, action, subject_type, subject_id, outcome `allowed|denied`, ip, meta jsonb, created_at; DB trigger or revoked UPDATE/DELETE privilege preventing mutation); `app/Services/Audit.php`; `AuditLogController@index` (ceo/admin only); middleware `role`; Test `tests/Feature/AuditTest.php`.

**Interfaces:** Produces `Audit::record(string $action, ?Model $subject, string $outcome, array $meta = []): void`; `GET /api/v1/audit-logs`. Login success/failure, logout, and every 403 write a row.

- [ ] **Step 1:** Failing tests: `viewer_write_returns_403_and_records_denied_audit`, `login_failure_is_audited`, `audit_rows_cannot_be_updated_or_deleted` (raw UPDATE/DELETE throws), `only_ceo_and_admin_can_list_audit`.
- [ ] **Step 2–4:** Run (FAIL) → implement (add a protected probe route `POST /api/v1/_probe/write` for role tests, role-gated to manager+) → run (PASS).
- [ ] **Step 5:** Commit `feat(api): rbac and audit log`.

### Task 6: Shared types and web shell with empty R3F office

**Files:** `packages/shared-types/src/index.ts` (`ApiError`, `Role`, `HealthStatus`); `apps/web` (Vite React TS, Tailwind); `src/api/client.ts`; `src/views/{Office,CommandCenter,Comms}.tsx` with top-level switcher preserving selected context in a store; `src/office/OfficeCanvas.tsx` (floor plane, grid, orbit controls, WebGL check); Tests with Vitest/Testing Library.

**Interfaces:** Consumes `/api/v1/health`, `/auth/login`, `/auth/me`. Produces `apiGet<T>(path): Promise<T>` throwing typed `ApiError`; `hasWebGL(): boolean`.

- [ ] **Step 1:** Failing tests: `apiGet_throws_ApiError_with_code_on_401`, `view_switch_preserves_selected_project_context`, `Office_renders_fallback_message_when_hasWebGL_false`.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS). Command Center shows health from the real endpoint (no mock numbers); login form uses real auth.
- [ ] **Step 5:** Start API + web, log in as a seeded CEO user (seeder reads password from env), confirm health card and empty 3D scene render in the browser. Commit `feat(web): shell and empty office`.

### Task 7: Phase 1 gate and status

- [ ] **Step 1:** Run `php artisan test`, `pnpm -r test`, `pnpm -r build`, `scripts/health.ps1`; paste results into `DEVELOPMENT_STATUS.md`.
- [ ] **Step 2:** Update `DEVELOPMENT_STATUS.md` (Phase 1 complete only if all pass; list failures otherwise). Commit `docs: phase 1 status`.

## Self-Review
- Spec coverage: auth, MFA, RBAC, audit, Docker, Redis/Postgres+pgvector, web shell, empty office, port isolation all have tasks. Windows service, Reverb/WS, and org tables are Phase 2/4 by roadmap.
- Types: `HealthStatus` (Task 6) mirrors Task 2 payload; `Role` mirrors Task 3 enum; `ApiError` mirrors error shape.
- Proportion: plan contains signatures and test names only.
