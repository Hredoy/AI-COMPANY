# Progress

_Updated 2026-12-22. Branch `company-v2`, not pushed. Last commit `cc5a49e`._

## State
Milestone 1 is built. Plan: [milestone-1.md](milestone-1.md). Use: [setup.md](setup.md).

Real Codex run through the app on 2026-12-22: done in 13 s, 10834 tokens in, 90 out.

Verified: 19 app tests (99 assertions), runner checks, restore test, runner cannot reach
Postgres or Redis, browser run from sign-in to reply **with a stand-in for the model**.

Not verified: a real Claude run (not signed in), Codex's read-only sandbox
inside Docker, the real usage-limit message, the Claude button in the browser.

**Next:** Milestone 3 is built (33 tests; memory screen checked in a browser). JARVIS proposals now wait for a Keep click (security review fix). Emon confirmed keeping a memory works. Emon writes the 30 questions in [memory-questions.md](../evals/memory-questions.md) and runs them over two days; not done yet. Committed in `cc5a49e`.

**Milestone 4** is built ([milestone-4.md](milestone-4.md)): gateway, approvals, sandbox, CTO/COO teams. All tests pass. Any JARVIS reply can be read aloud (Emon, 2026-12-22). No real team run yet. Not committed.

**Milestone 5** ([milestone-5.md](milestone-5.md)) is built: versioned skills, skill tests, nightly and weekly jobs, Skills screen. Committed in `6c7fe2b`. Still to do: one real skill improved and rolled back with Emon (needs 6 Codex runs); the new job formats are untried with the real model.

**Milestone 6** plan ([milestone-6.md](milestone-6.md)) waits for the first department.

**Milestone 2 is left open by Emon (2026-12-22):** voice works, but only line 1 and a greeting were voice-tested; see [voice-commands.md](../evals/voice-commands.md). The task list in JARVIS's prompt is added and tested (25 tests), not committed.

## Known limits
- Live output shows the CLI's raw JSON lines.
- CTO and COO are records only.
- The runner can reach the internet and other services this PC exposes to Docker (n8n).
- `users` and `workspaces` have no row-level security (read before a workspace is known).

## Decisions
- Start fresh. Emon removed the old app files on purpose (2026-12-22); copy useful parts from git history (commit `38bd548`). The deletions are not committed yet.
- Use the local n8n (compose project `E:\n8nDev\brand-ops`, 127.0.0.1:5678). Not used before Milestone 4.

## Open
- Three office jobs: needed before Milestone 4.
- The n8n stack runs internet tunnels; check what they expose before connecting.
- Is "CODERSTUFF" (old app's design reference) an employer? Until answered, copy no branding or design.

## Spec (from Emon)
Laravel 13, React, PostgreSQL (pgvector, pg_trgm), Redis, Horizon, Docker Compose, n8n; Windows + WSL2.
Codex CLI for background jobs, Claude Code one run per click; isolated runner, no DB access, one job at a time; named profiles, never auto-switched, no employer accounts; no daily cap on Codex runs (was 20; Emon removed it 2026-12-22, set CO_CODEX_DAILY_CAP to restore).
Agents: JARVIS, CTO, COO first. Permission levels L0 to L4; approvals are clicks bound to exact arguments; kill switch; RLS on every business table; 127.0.0.1 only; 2FA; encrypted nightly backups.
Milestones: 1 foundation, 2 voice, 3 memory, 4 workforce, 5 growth, 6 departments, 7 clients. Stop and report after each. No push.

## Computer helper (2026-12-22)
Built: `helper/helper.py`, Computer screen, `/helper` API. One real step on a test image was right. Emon confirmed it works, including automatic mode (2026-12-22), which he chose with the risk stated.

## Milestone 6: finance (2026-12-22)
Built: CFO team (bookkeeper, finance analyst), finance skill, finance-only memory, totals must come from code. One real made-up invoice was correct (2700 taka). Done when three of Emon's own requests are right. Marketing, sales and legal not started. Not committed.

## Milestone 6: marketing (2026-12-22)
Built: CMO team (content writer, designer, marketing strategist), marketing skill and memory. Drafts only; nothing is published. Sales and legal not started. Finance still waits for three real requests. Not committed.

## Milestone 6: sales (2026-12-22)
Built: Sales Director team (sales development, sales engineer), sales skill and memory, quoted totals must come from code. Drafts only. Legal not started. Not committed.

## Milestone 6: legal (2026-12-22)
Built: Legal and Compliance team (compliance researcher, legal researcher), legal skill and memory, a not-legal-advice line added by the app. All four departments are built; finance still waits for three real requests. A long contract in an uploaded document is only partly read (2,000 token limit): paste the clauses into the request. 

## Milestone 3 test (2026-12-22)
Passed with sample facts: 30/30, no outdated answer, run in a throwaway copy. Real facts and a large memory are not tested.

## Milestone 5 real test (2026-12-22)
Shorter `replies` version 3 passed on the chat model (fixes 1 case, breaks none; version 2 withdrawn for answering English in Bangla). Waits for Emon to click Approve, then Roll back.

Milestone 5 passed (2026-12-22): Emon approved `replies` version 3 on screen; the rollback was run from the server on request (no rollback request from the screen reached the app, cause unknown). Version 1 is active.

## Standing jobs (2026-12-22)
Design approved: docs/superpowers/specs/2026-12-22-standing-jobs-design.md. Step 1 (guard rails) built in helper/jobs.py, self-test passes. Step 2 (direct tools) built in helper/tools.py and connected; not tried with the real model or a real project. Steps 3 and 4 not started. Not committed.
