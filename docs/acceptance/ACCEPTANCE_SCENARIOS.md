# Acceptance scenarios (Phase 11 exit criterion)

The roadmap says Phase 11 is done when "acceptance scenarios 1-14 and A-H pass", but no such list existed anywhere in the repository. These 14 end-to-end scenarios (1-14) and 8 cross-cutting qualities (A-H) were **defined on 2026-11-10 from what the product promises** in `PROJECT_VISION.md`, `ARCHITECTURE.md` and the phase exit criteria. Review them: if the original list differs, this one should be replaced by it, and the evidence columns reused.

Evidence labels: **Auto** = an automated test that fails if the behaviour breaks; **Live** = observed against the real running stack (not only in a test); **Not verified** = no evidence yet.

## Scenarios 1-14 (the product, end to end)

| # | Scenario | Evidence | Status |
|---|---|---|---|
| 1 | The stack starts with one command; the health endpoint reports database and Redis healthy | Auto `HealthTest`; Live: `scripts\stack-supervisor.ps1` started all four services and `/health` returned `database: true, redis: true` | Verified |
| 2 | A user signs in (with a 6-digit code when MFA is on), roles gate what they can do, and every sensitive action is audited | Auto `AuthTest`, `MfaTest`, `AuditTest`; web `Login.test.tsx`; Live: CEO sign-in on the real stack | Verified |
| 3 | The company has 24 seeded employees in the right departments, visible in the 3D office and in the 2D directory | Auto `WorkforceSeedTest`, `OfficeTest`, web `Directory.test.tsx`, `layout.test.ts` | Verified (3D with fake data in a browser; real data not eyeballed) |
| 4 | Hiring an employee from a template needs the CEO's approval before they become active | Auto `HireTest`, `EmployeeTest` | Verified |
| 5 | Three projects are isolated: an employee cannot touch a project they are not a member of | Auto `ProjectAccessTest`, `ProjectTest` | Verified |
| 6 | The office shows live state; if the socket drops it shows "stale" and recovers on reconnect | Auto web `useOfficeState.test.tsx`, `OfficeEventTest`; Live (earlier phases): kill/recover scenario | Verified |
| 7 | A task runs in its own git worktree, the avatar reflects the real session, and a crashed worker recovers without losing work | Auto `SessionLifecycleTest`, `WorktreeLockTest`, worker `lifecycle`, `recovery`, `startup` tests; Live (Phase 5, scripted runner): worker killed mid-session, restarted, sessions completed, uncommitted file preserved | Verified with the scripted runner; **not verified with a real model** (see note below) |
| 8 | Tasks are assigned (CEO over manager over auto) and dispatched to the runtime; the status follows the real session | Auto `AssignmentTest`, `DispatchTest`, `TaskTest`, `TaskSessionSyncTest` | Verified |
| 9 | A meeting produces a decision report, and only the CEO's approval turns its action items into tasks | Auto `MeetingTest`, `MeetingReportTest`, web `Meetings.test.tsx` | Verified (scripted replies; real-model turns pending) |
| 10 | The Second Brain captures lessons, shares them with approval, retrieves them with source references, and keeps scopes isolated | Auto `MemoryExitCriteriaTest` and the other `Memory*Test` files | Verified (no semantic search yet) |
| 11 | A critical or high QA/security finding blocks approval; only the CEO can waive, with a reason | Auto `QualityExitCriteriaTest`, `ReleaseGateTest`, `QualityFlowTest` | Verified |
| 12 | Merging into a protected branch needs a single-use CEO approval bound to the exact commit | Auto `GitHubExitCriteriaTest`, `PullRequestMergeTest` | Verified against a fake GitHub; **not verified against real GitHub** |
| 13 | The database and the vault can be backed up and restored, and the restore is proven usable | Auto Pester `Backup.Tests.ps1`; Live: real backup of the running database (45 tables) restored into a scratch database, counts equal | Verified |
| 14 | The stack keeps itself running: services restart after a crash and start at logon | Auto Pester `Service.Tests.ps1`; Live: a service killed under the supervisor came back in about 2 s; stop leaves nothing running | Verified for the supervisor; **the Scheduled Tasks themselves were never registered** (needs your install) |

## Qualities A-H (cross-cutting)

| | Quality | Evidence | Status |
|---|---|---|---|
| A | **Secrets never leak**: keys never reach the browser, API database, logs or audit rows; internal calls fail closed | Auto `LlmTest` (redaction, whitelist), worker `profile-catalog` / `preflight` key-echo tests, `GitHubExitCriteriaTest` token sweep, `InternalSessionTest` (empty key refuses); Live: LLM screen output checked to contain no key | Verified |
| B | **The office only shows what is true**: nothing looks busy without evidence; simulated work is labelled | Auto web `pose`, `labels`, `attention`, `filter`, `mapmodel`, `EmployeePanel` tests; Live: with live data the panel and map matched the snapshot | Verified |
| C | **The 3D office is fast enough**: usable frame rate with 24 people, automatic fallback on slow machines | Measured on an RTX 3050 Ti laptop: High at most 20.9 ms per frame, Low at most 13.9 ms; auto fallback above 25 ms (`quality` tests) | Partly: 60 fps in High is not proven; no low-end machine tested |
| D | **Accessible**: keyboard reachable, labelled controls, visible focus, reduced motion, readable contrast in both themes | Auto web `App`, `CommandPalette`, `Attachments`, `Llms`, `ui/contrast` tests | Partly: **no screen reader, no phone, no automated audit tool** |
| E | **Uploaded files are safe**: typed by content, private storage, forced downloads, never executed, link-safe copy into worktrees | Auto `AttachmentTest`, `AttachmentAgentTest`, worker `attachments.test.ts` (traversal, symlinks, junctions); Live: txt accepted, exe refused, headers and random storage name confirmed, delete works | Verified |
| F | **Model connections are visible and testable**: real status, guided fix, a live test | Auto `LlmTest`, worker catalogue/test/login tests, web `Llms.test.tsx`; Live: real status "connected"; live Test **failed (504)**, cause below | Partly: the screen works; a real model reply was **not obtained** |
| G | **A modern, consistent UI**: themes, app shell, palette, sign-out | Auto web `App`, `theme`, `kit`, `CommandPalette`, `Login` tests; Browser checks of Tasks, LLMs, Login, palette in both themes | Partly: older views not yet moved onto the new components; not every view checked in the light theme |
| H | **Data is protected and recoverable**: verified restore, retention, no secrets in bundles, guarded restore | Auto Pester `Backup.Tests.ps1`; Live restore (scenario 13) | Verified (no schedule registered, no offsite copy, no encryption) |

## Evidence runs on `main` (2026-11-10)

| Suite | Result |
|---|---|
| Web (`pnpm --filter @aico/web test`) | 351 passed, 44 files |
| Worker-manager | 138 passed |
| Execution engine | 61 passed, 1 skipped (live SDK test) |
| Pester (backup and service scripts) | 33 passed |
| API (`php artisan test`, run alone) | 521 passed, 3298 assertions |

## Open finding from the live check: no model reply through OmniRoute yet

On 2026-11-10 the LLMs screen reported the `omniroute-claude` connection as connected, and the one-word live Test returned a 504 timeout, twice. Investigation:
- The gateway itself answers: `GET /v1/models` accepts the key, and tiny requests in both the OpenAI and the Anthropic streaming formats succeed in about 4-15 seconds on `auto/coding`, `auto/best-coding`, `cfp/moonshotai/kimi-k2.7-code` and `cfp/zai-org/glm-5.2`. `auto/coding` sometimes fails with a 401 from one provider in its pool ("public beta is closed"), so it is intermittent.
- The `claude` command-line tool, run directly against the gateway, starts, prints its init message, logs `unrecognized_model`, and never produces an answer within 45-90 seconds, with `auto/coding`, a Kimi route and `auto/best-coding`. Pointing every model slot at one route and turning off non-essential traffic did not help.
- So the worker and the LLMs screen behave correctly (they report the timeout honestly); the stall is in the Claude Code to OmniRoute path, most likely because Claude Code's large request (system prompt plus tool definitions) is too much for the free provider pool behind the gateway.

What would settle it, and needs you: a route in OmniRoute backed by a provider you pay for or can log into; or a logged-in Claude Code subscription profile (`claude auth login` from the LLMs screen's Sign in button); or the Codex profile. Until one of these returns a reply, scenarios 7, 9 and F are verified with scripted runners only.
