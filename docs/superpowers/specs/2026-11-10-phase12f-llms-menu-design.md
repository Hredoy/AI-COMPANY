# Phase 12f: LLMs menu (connection status, connect, live test) (design)

Part of `2026-11-10-phase12-office-experience-roadmap.md`. Requested by the user: "a LLMs menu to see my LLMs connection status, and if not connected do connection there, and live test".

## Intent
One screen that answers: which model connections do I have, which work right now, why not, how do I fix it, and does it really answer. Today this is only visible in `GET /status` of the worker-manager and in logs.

## Goals
- A new **LLMs** tab (CEO and admin only) listing every execution profile from `config/profiles.json` (enabled or not): name, vendor CLI (Claude Code / Codex), how it authenticates (subscription login or API key via gateway), gateway address, models per task class, fallback-only flag, concurrency, and what it is doing now (active sessions, cooling down after a rate limit).
- **Real status** per profile from a fresh preflight (the same check that gates real work): connected, not logged in, login expiring (with time), gateway unreachable, key rejected, key variable missing, CLI not installed; with the reason text. A "Re-check" button re-runs it.
- **Connect**: for each problem the screen shows the exact fix. For subscription profiles, a **Sign in** button starts the vendor's own login flow (`claude auth login` / `codex login`) on this machine with the profile's own config directory, which opens the user's browser; the user finishes it there; the screen then re-checks. For API-key profiles it shows the variable name to set and the one command to run, and checks whether the variable is present in the worker-manager's environment. The menu never asks for, receives, shows or stores a secret.
- **Live test**: a **Test** button sends one short tool-less prompt through that specific profile and shows the reply, model name, latency and cost. Clearly labelled as a real call; a scripted demo profile is labelled Simulated.

## Non-goals
Editing `profiles.json` from the web (profile definitions stay in the file, CEO-edited), storing API keys, per-employee model assignment, usage analytics (Phase 11), non-Claude/Codex vendors.

## Anti-goals
Any path by which a key or token reaches the browser, the API database, logs, audit rows or error text; a test that silently uses a different profile than the one clicked; the Sign in button becoming a general way to run commands; a stuck login process left running.

## Constraints
- Worker-manager owns profiles and preflight; Laravel never reads `profiles.json`. The API proxies to the worker-manager with the internal key (loopback), like chat turns do.
- Routes: worker-manager `GET /profiles[?refresh=1]`, `POST /profiles/:id/test`, `POST /profiles/:id/login`, `GET /profiles/:id/login`; API `GET /api/v1/llms`, `POST /api/v1/llms/{id}/check`... exact shape in the plan. All role-gated to ceo/admin, test and login rate-limited and audited (who, profile, outcome; never content).
- Profile ids in routes are looked up in the loaded profile list only; the login command and arguments come from code, never from the request; the config directory comes from the profile.
- A live test counts as a real model call: one at a time across the whole worker-manager, refused while the profile is cooling down after a rate limit, timeout 60 s, cost recorded in the response (not charged to a project).
- Login process: at most one per profile, killed after 10 minutes, only the first lines of its output are kept to surface the login URL if the browser could not open.

## Decided here (my calls, to be checked)
- Status is computed on demand (page open and Re-check), not on a timer.
- A disabled profile can be checked and tested (so you can verify it before enabling); enabling stays an edit of `profiles.json`.
- Sign in is offered only for `subscription` profiles; for `api_key` profiles the fix is guidance plus a presence check of the variable.
- The test prompt is fixed text ("Reply with the single word: ready"); the user cannot send arbitrary prompts from this screen.

## Left to the builder
Layout and styling (matches the current look until 12b), exact wording of fix steps, how login output is parsed for a URL.
