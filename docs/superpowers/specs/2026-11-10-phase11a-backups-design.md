# Phase 11a: Backups and restore (design)

Phase 11 bundles several independent projects (departments, CLI, analytics, Windows service, backups, hardening). They are done one at a time. This is the first. Choice of order is the builder's call: backups protect the data every later piece writes.

## Intent
The company's state lives in two places: Postgres (docker volume `aico_pg`) and the Obsidian `vault/` (markdown, CEO-editable). Losing either loses the company. Provide a one-command backup and a verified restore.

## Goals
- `scripts/backup.ps1`: timestamped bundle in `backups/` (git-ignored) containing a `pg_dump` (custom format, via `docker compose exec`) and a zip of `vault/`, plus a manifest (time, git commit, sizes, SHA-256 per file).
- `scripts/restore.ps1 -Bundle <path>`: verifies checksums first, refuses to run unless `-Confirm` is passed, restores into the running Postgres (or a named scratch database with `-TargetDatabase`) and restores the vault to a new directory unless `-OverwriteVault`.
- `scripts/backup-verify.ps1`: restores the latest bundle into a scratch database and checks table row counts against the manifest. This is the exit proof that a backup is usable.
- Retention: keep the newest N bundles (default 14), never delete the one just written.
- Secrets: `.env` files and `config/profiles.json` are NOT backed up (they hold credentials); the manifest says so.

## Non-goals
Offsite or cloud copies, encryption at rest, scheduled runs (Windows service project owns scheduling), Redis (queue state is rebuildable), point-in-time recovery.

## Anti-goals
A backup that reports success but cannot be restored; a restore that silently overwrites live data; credentials ending up in a bundle or in logs.

## Constraints
Windows 11, PowerShell scripts like the existing `scripts/*.ps1`; DB credentials read from the API `.env`, never echoed. Postgres runs in Docker (`pgvector/pgvector:pg16`), so dump with the container's `pg_dump` for version match.

## Left to the builder
Bundle layout, manifest format, test approach (Pester if available, otherwise a scripted scenario against a scratch database), README/status doc updates.
