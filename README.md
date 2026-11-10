# AI Virtual Company

A local-first platform where the CEO (you) runs a virtual company of AI employees through a **3D virtual office**, a command-center dashboard, a chat/meeting center, and a CLI (`company-ai`).

> Status: **documentation phase**. No product code exists yet. See [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

## Document map
| Doc | Purpose |
|---|---|
| [PROJECT_VISION.md](PROJECT_VISION.md) | Why, goals, non-goals, principles |
| [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md) | Services, boundaries, diagrams, ports, decisions |
| [docs/architecture/VIRTUAL_OFFICE_DESIGN.md](docs/architecture/VIRTUAL_OFFICE_DESIGN.md) | 3D office, avatars, office-state service |
| [docs/architecture/DATABASE_DESIGN.md](docs/architecture/DATABASE_DESIGN.md) | Domain model and schema plan |
| [docs/architecture/IMPLEMENTATION_ROADMAP.md](docs/architecture/IMPLEMENTATION_ROADMAP.md) | Phases, vertical slice, exit criteria |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) | Living status, risks, open decisions |

## Backups

- `scripts\backup.ps1 [-Retain 14]` writes `backups\<timestamp>\` with `db.dump` (Postgres), `vault.zip` and `manifest.json` (checksums, row counts). Needs the Docker stack running.
- `scripts\backup-verify.ps1 [-Bundle <dir>]` restores the latest (or given) bundle into a scratch database and checks row counts against the manifest; exit 0 means the backup is usable.
- `scripts\restore.ps1 -Bundle <dir> -TargetDatabase <name> -VaultTarget <dir> -Confirm` verifies checksums, then restores. It refuses the live database unless `-AllowLive`, and a non-empty vault directory unless `-OverwriteVault`.
- Not included on purpose: `.env`, `apps\api\.env`, `config\profiles.json` (credentials) and Redis (rebuildable queue state). Back those up yourself, securely.

## Run at logon (Task Scheduler)

- `scripts\service-install.ps1 [-BackupTime 03:00] [-WhatIf]` registers two per-user tasks (no admin needed for the daily one): **AICO Stack** at logon runs `scripts\stack-supervisor.ps1` (starts Postgres/Redis, then the API, office-state, worker-manager and web app hidden, logs in `logs\`, restarts a service that exits with 2 s to 60 s backoff, never starts a second copy when a port is already in use) and **AICO Backup** daily runs `scripts\backup.ps1`. If Windows refuses the logon trigger without admin rights, a script in your Startup folder is used instead.
- `scripts\service-status.ps1` shows tasks and ports; `scripts\service-stop.ps1` stops what the supervisor started; `scripts\service-install.ps1 -Uninstall` removes everything.
- It runs as you, so it uses your Docker session and your logged-in model profiles. Nothing runs while you are logged out. It does not run database migrations: run `php artisan migrate` after an upgrade.
## Reference material
`apps/office-prototype/` is a **clone** of the live CODERSTUFF HQ site (`E:\coderstaff\site`, untouched). It is the visual/layout reference for the 3D office and will be ported to React + React Three Fiber.
