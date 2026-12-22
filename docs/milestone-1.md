# Milestone 1: Foundation (plan, waiting for approval)

**Done when:** a typed request to JARVIS becomes a task, runs through Codex, and is logged.

## In and out

In: Compose stack, login with two-factor, tasks, runner, run profiles, JARVIS chat, live
output with stop button, usage log, 20-a-day cap, pause on provider limit, kill switch,
row-level security, encrypted nightly backup with a restore test.

Out until later: voice (M2), memory (M3), CTO/COO teams, approvals, sandbox (M4), n8n
workflows (your local n8n is used from then), company name and design.

The CTO and COO exist as records in M1, but only JARVIS answers.

## Design

- `app/` is the Laravel 13 project; React is built by Vite inside it (`app/resources/js`).
- Containers: `web` (nginx + PHP-FPM), `horizon`, `scheduler`, `postgres`, `redis`, `runner`.
- Only `web` publishes a port: `127.0.0.1:18080`.
- The runner is on its own network. It reaches `web` and the internet, never Postgres or Redis.
- The runner is a small PHP loop. It asks Laravel for the next job, runs the CLI, sends
  output lines back, and is told to stop in the reply. One loop means one job at a time.
- The browser reads new output lines every second.
- `ModelDriver` has two drivers: `CodexDriver` and `ClaudeDriver`. An API-key driver can be added later.
- JARVIS runs Codex with `--output-schema`, so the reply is structured: answer, goal,
  success test, priority, deadline, category, or a question for you. Laravel validates it.
- Each profile is a folder on a volume (`CODEX_HOME` or `CLAUDE_CONFIG_DIR`). You sign in yourself.
- `claude-personal` runs only when you click Run on one task. It is never queued.

### Approaches considered for the runner

| Approach | Trade-off | Choice |
|---|---|---|
| Runner asks Laravel over HTTP | One language, no database access, simple stop | **Chosen** |
| Runner reads the Redis queue | Fewer requests, but gives the runner access to Redis | No |
| Node service, as in the old app | Reuses old code, but adds a second backend | No |

## Files

```
compose.yaml   .env.example   .gitignore
docker/app/{Dockerfile,nginx.conf}
docker/runner/{Dockerfile,runner.php,drivers.php}
docker/postgres/init.sh              non-superuser role, pg_trgm, vector
docker/backup/{backup.sh,restore-test.sh}
app/                                 Laravel 13 skeleton plus:
  app/Models/            User Workspace Agent Task Run RunEvent RunProfile Message AuditLog
  app/Http/Controllers/  Auth Mfa Chat Task Run RunProfile Usage KillSwitch Runner
  app/Http/Middleware/   SetWorkspace RunnerToken
  app/Services/          Jarvis RunQueue TaskStates Audit
  app/Jobs/              AskJarvis RecordResult
  database/migrations/   tables, with row-level security policies
  database/seeders/      owner, workspace, JARVIS/CTO/COO, two profiles
  resources/js/          Login Chat Tasks RunTerminal Usage Settings
  tests/Feature/         Auth Mfa Isolation TaskFlow Runner Cap KillSwitch
skills/  evals/  handoff/            empty, with a short README each
docs/progress.md
```

Copied and adapted from the old app: login and two-factor, task state rules, audit log,
backup script ideas. The old folders stay untouched.

## Build order (each step ends with tests run and shown)

1. Compose, images, Laravel skeleton, database role. Check: containers healthy.
2. Login, two-factor, workspaces, row-level security. Check: isolation tests.
3. Tasks, runs, runner with a fake driver. Check: queue, stop, cap, kill switch tests.
4. Codex driver, then your sign-in: `codex login --device-auth`. Check: one real run.
5. JARVIS chat and screens. Check: your typed request becomes a task and is logged.
6. Claude driver, backup and restore test.

## Installs

Nothing is installed on Windows. Approving this plan allows Docker to download images and
PHP, Composer, npm and CLI packages inside containers. Exact versions are checked and
pinned when added.

## Risks

- OpenAI recommends API keys for automation and calls ChatGPT sign-in for it an advanced
  option. Your Plus limits apply, and terms can change.
- Codex's own sandbox may not work inside Docker. Step 4 tests this first.
- The exact "limit reached" message is not documented. Pause detection is matched on
  errors and confirmed the first time it happens.
- Checked on this PC: `codex exec` 0.153.4 has `--json`, `--output-schema`, `-o`,
  `--sandbox`, `--skip-git-repo-check`. The runner image may carry a newer version.
