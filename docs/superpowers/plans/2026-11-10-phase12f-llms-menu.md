# Phase 12f LLMs Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CEO/admin LLMs tab showing real status of every execution profile, a guided connect (including starting the vendor login), and a live test per profile.

**Architecture:** The worker-manager (Node) gets a profile catalogue, an on-demand preflight, a pinned one-turn test and a login launcher; Laravel proxies these under role-gated, audited, rate-limited routes; the web app adds one view. No secret ever crosses any boundary.

**Tech Stack:** TypeScript (vitest) in `services/worker-manager` and `services/execution-engine`; Laravel 12 feature tests (Pest/PHPUnit as the repo uses) with `Http::fake`; React + vitest in `apps/web`.

**Spec:** `docs/superpowers/specs/2026-11-10-phase12f-llms-menu-design.md`

## Global Constraints
- No API key, token or password in any response, log line, audit row or error text. `apiKeyEnv` is a variable NAME; only a boolean `apiKeyPresent` is reported.
- Roles: `ceo` and `admin` only. Test and login routes throttled (6 per minute per user) and audited with actor, profile id, outcome.
- Profile lookup only in the loaded profile list; unknown id is 404. Login command and arguments are fixed in code: Claude `auth login`, Codex `login`, run with the scrubbed env from `childEnv(profile, baseEnv)`.
- Live test: fixed prompt `Reply with the single word: ready`, 60 s timeout, one at a time across the worker-manager (409 `busy` otherwise), refused with 409 `cooling` while the profile is cooling down.
- Login: one per profile (409 `already_running`), killed after 10 minutes, keeps at most the first 4 KB of output, reports a URL only if it matches `https://`.
- All worker-manager routes keep requiring `X-Internal-Key`; worker-manager binds 127.0.0.1 only.

## Review Focus
- A profile whose key variable is unset, whose CLI is missing, or whose gateway is down: clear reason, no stack trace, no crash of the whole list (one failing preflight must not hide the others).
- Concurrent Re-check clicks and a test during real work: no exceeded `maxConcurrent`, no second test, no hung request (timeouts honoured).
- Login process outliving the page; double Sign in; Sign in on an api_key profile (must be refused).
- Secrets in the response of a failing gateway (a gateway echoing the Authorization header in its error body must never reach the user).
- Non-CEO/admin user, unauthenticated user, worker-manager down (API returns a readable 502, the screen shows it).

## File Structure
- Create `services/worker-manager/src/profile-catalog.ts` (+ test): `describeProfile`, fix-step text.
- Create `services/worker-manager/src/profile-test.ts` (+ test): pinned live test with single-flight and cooling check.
- Create `services/worker-manager/src/profile-login.ts` (+ test): login launcher.
- Modify `services/worker-manager/src/turns.ts` (extract `executeTurn`), `controller.ts`, `server.ts`, `main.ts` (wiring), and their tests.
- Create `apps/api/app/Http/Controllers/LlmController.php`, `apps/api/app/Services/WorkerClient.php` (small proxy), routes in `routes/api.php`, feature tests `apps/api/tests/Feature/LlmTest.php`.
- Create `apps/web/src/views/Llms.tsx` (+ test); modify `App.tsx`, `store/app.ts` (View union), `api/client.ts`, `packages/shared-types`.
- Modify `DEVELOPMENT_STATUS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`.

### Task 1: Profile catalogue and on-demand status (worker-manager)

**Files:** Create `profile-catalog.ts`, `profile-catalog.test.ts`; Modify `controller.ts`, `server.ts`, `main.ts`.

**Interfaces:**
- Produces: `interface ProfileView { id: string; name: string; kind: 'claude-code'|'codex'; authMode: 'subscription'|'api_key'; enabled: boolean; fallbackOnly: boolean; baseUrl: string|null; model: string|null; models: Record<string,string>; apiKeyEnv: string|null; apiKeyPresent: boolean|null; configDir: string|null; maxConcurrent: number; allowedTaskClasses: string[]; active: number; coolingUntil: number|null; status: 'connected'|'problem'; ok: boolean; reason: string|null; loginExpiresAt: string|null; plan: string|null; checkedAt: string; fix: string[]; canSignIn: boolean }`; `describeProfile(p: Profile, pre: PreflightResult, live: {active:number; coolingUntil:number|null}, env: Record<string,string|undefined>, now: number): ProfileView`; `Controller.profiles(refresh: boolean): Promise<ProfileView[]>`; route `GET /profiles`.

- [ ] **Step 1: Write failing tests** (`profile-catalog.test.ts`): `reports connected with no fix steps when preflight is ok`; `subscription profile not logged in gets a fix that names the config directory and canSignIn true`; `api_key profile reports apiKeyPresent true/false from env and never includes the key value` (assert JSON string does not contain the secret); `api_key profile with missing variable gets a fix naming the variable and canSignIn false`; `gateway unreachable reason is passed through`; `expiring login shows loginExpiresAt and fix`; `one failing preflight does not hide the others` (Controller.profiles with a preflight that throws for one profile returns a problem view for it and normal views for the rest). Add to `server.test.ts`: `GET /profiles requires the internal key (401 without)`.
- [ ] **Step 2: Run** `pnpm --filter @aico/worker-manager test -- profile-catalog`. Expected: FAIL.
- [ ] **Step 3: Implement** `describeProfile` and `Controller.profiles` (preflights run in parallel with `Promise.allSettled`, each timeout-bounded by the existing 5 s/20 s limits; `refresh=false` may reuse the scheduler cache); wire the new `preflight` function into `ControllerDeps`.
- [ ] **Step 4: Run** the worker-manager suite. Expected: PASS.
- [ ] **Step 5: Commit** `feat(worker): profile catalogue with on-demand status`.

### Task 2: Pinned live test (worker-manager)

**Files:** Modify `turns.ts` (extract `executeTurn(profile, req, deps, id)` used by `runTurn`), Create `profile-test.ts`, `profile-test.test.ts`; Modify `controller.ts`, `server.ts`.

**Interfaces:**
- Produces: `runProfileTest(profile: Profile, deps: TurnDeps & { cooling: (id: string) => number | null; flight: { busy: boolean } }): Promise<{ ok: true; text: string; ms: number; cents: number; simulated: boolean; model: string | null; profile: string }>`; throws `TurnError` with reasons `busy` (409), `cooling` (409), `timeout` (504), others as `runTurn`; `Controller.testProfile(id: string)`; route `POST /profiles/:id/test`.

- [ ] **Step 1: Write failing tests** with `FakeRunner`: `answers through exactly the requested profile even if another is higher priority`; `a disabled profile can be tested`; `second concurrent test is refused with busy`; `cooling profile is refused with cooling`; `timeout returns 504 and releases the single-flight lock`; `result carries model name, latency and simulated flag`; `unknown profile id is 404 at the HTTP layer`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the suite. Expected: PASS (existing `turns.test.ts` unchanged and green).
- [ ] **Step 5: Commit** `feat(worker): live test of a specific profile`.

### Task 3: Sign-in launcher (worker-manager)

**Files:** Create `profile-login.ts`, `profile-login.test.ts`; Modify `controller.ts`, `server.ts`.

**Interfaces:** Produces `class LoginManager { constructor(spawn: SpawnFn, now: () => number); start(profile: Profile, baseEnv): { started: true } ; status(profileId: string): { running: boolean; startedAt: number | null; url: string | null; exitCode: number | null } ; stopAll(): void }`; throws `LoginError` (`not_subscription` 422, `already_running` 409); routes `POST /profiles/:id/login`, `GET /profiles/:id/login`.

- [ ] **Step 1: Write failing tests** with an injected fake spawn: `refuses an api_key profile`; `starts the fixed command with the profile env`; `second start while running is refused`; `captures at most 4 KB and extracts an https URL`; `kills the process after 10 minutes`; `stopAll kills running logins`; `the command line never contains anything from the request`.
- [ ] **Step 2-4:** run (FAIL), implement, run (PASS). **Step 5: Commit** `feat(worker): guided vendor login launcher`.

### Task 4: API proxy, roles, audit, throttle (Laravel)

**Files:** Create `LlmController.php`, `WorkerClient.php`; Modify `routes/api.php`; Test `tests/Feature/LlmTest.php`.

**Interfaces:** Produces `GET /api/v1/llms[?refresh=1]`, `POST /api/v1/llms/{id}/test`, `POST /api/v1/llms/{id}/login`, `GET /api/v1/llms/{id}/login` (all `auth:sanctum` + `role:ceo,admin`; test/login `throttle:6,1`); audit actions `llm.test`, `llm.login.start` with `profile` and `outcome` only.

- [ ] **Step 1: Write failing feature tests** with `Http::fake`: `ceo and admin can list; manager and unauthenticated get 403/401`; `list passes through worker data and adds nothing secret`; `worker down returns 502 with a readable message`; `test is audited and never stores the reply text`; `test and login are throttled after 6 calls a minute`; `a worker error body that echoes an Authorization header is not forwarded` (assert the response lacks the header value); `unknown profile id maps the worker 404 to 404`.
- [ ] **Step 2-4:** run (FAIL), implement, run the full API suite (PASS). **Step 5: Commit** `feat(api): LLM connection endpoints`.

### Task 5: Web LLMs view

**Files:** Create `apps/web/src/views/Llms.tsx`, `Llms.test.tsx`; Modify `App.tsx` (tab visible only for ceo/admin), `store/app.ts`, `api/client.ts`, `packages/shared-types`.

**Interfaces:** Consumes the API above. Produces `LlmsView` showing one card per profile: status badge (Connected / Problem), reason, fix steps, plan and login expiry, model names, concurrency and cooling, buttons Re-check, Sign in (only when `canSignIn` and not connected), Test; test result panel with Real/Simulated label, model, latency, cost.

- [ ] **Step 1: Write failing tests:** `renders connected and problem profiles with reasons and fix steps`; `Re-check calls the API with refresh and updates`; `Test shows the reply, latency and a Real label; a simulated reply shows Simulated`; `Sign in is hidden for api_key profiles and for connected ones`; `errors are shown verbatim (worker down)`; `tab is not shown to a manager`; `no secret-like value is rendered` (fixture contains a fake key in an unexpected field; the view must not render unknown fields).
- [ ] **Step 2-4:** run (FAIL), implement, run web suite, `tsc`, build (PASS). **Step 5: Commit** `feat(web): LLMs tab`.

### Task 6: Live check and docs

- [ ] **Step 1:** With the real stack: open the tab, confirm real statuses against `claude auth status`, press Re-check, run one Test on a connected profile if any (a real call, tell the user before), try Sign in on a safe profile only with the user's go-ahead.
- [ ] **Step 2:** Update `DEVELOPMENT_STATUS.md`, roadmap row; commit `docs: Phase 12f status`.

## Self-Review
Spec coverage: status (T1), live test (T2), connect via vendor login (T3) and guidance (T1 fix steps, T5), role/audit/throttle (T4), UI (T5), live proof (T6). Names consistent across tasks. Out of scope: editing profiles, storing keys, usage analytics.
