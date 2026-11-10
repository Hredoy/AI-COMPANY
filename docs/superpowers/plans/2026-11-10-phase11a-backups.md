# Phase 11a Backups and Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-command backup of Postgres and the vault, and a verified, guarded restore.

**Architecture:** A shared PowerShell module `scripts/lib/Backup.psm1` holds all logic (config loading, bundle create/verify/restore, retention). Three thin entry scripts call it. Tests are Pester 3.4 (installed; use `Should Be` syntax) and run against scratch databases in the existing `aico-postgres-1` container, never the live `aico` database.

**Tech Stack:** PowerShell 5.1, Pester 3.4, `docker compose exec postgres pg_dump/pg_restore/psql` (pgvector/pgvector:pg16), `Compress-Archive`.

**Spec:** `docs/superpowers/specs/2026-11-10-phase11a-backups-design.md`

## Global Constraints
- Bundle dir: `backups/<yyyyMMdd-HHmmss>/` containing `db.dump` (pg_dump `-Fc`), `vault.zip`, `manifest.json`. `backups/` is git-ignored.
- Manifest fields: `created` (ISO 8601 UTC), `gitCommit`, `files` (name, bytes, sha256), `tableCounts` (table name to row count), `excluded` (`.env`, `apps/api/.env`, `config/profiles.json`).
- DB settings (`DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`) read from root `.env`; password passed only through the container env (`-e PGPASSWORD`), never printed or put in the manifest.
- Vault path: `$env:AICO_VAULT_PATH` if set, else `<repo>/vault`.
- Retention default 14, newest kept, the bundle just written is never deleted.
- Restore refuses to run without `-Confirm`; verifies checksums first; vault restores to a new directory unless `-OverwriteVault`.
- Redis, scheduling, encryption, offsite copies are out of scope.

## Review Focus
- Vault directory missing or empty: backup still succeeds with an empty zip and says so; restore of it does not fail.
- Corrupted or truncated `db.dump` / edited `vault.zip`: checksum verification fails before any database change.
- Bundle path with spaces or a bundle missing `manifest.json`: clear error, nothing touched.
- `-TargetDatabase` equal to the live database name: refused unless `-Confirm`.
- Password appearing in manifest, console output or error text: must never.

## File Structure
- Create `scripts/lib/Backup.psm1`: functions below.
- Create `scripts/backup.ps1`, `scripts/restore.ps1`, `scripts/backup-verify.ps1`: parameter parsing only.
- Create `scripts/tests/Backup.Tests.ps1`: Pester tests.
- Modify `.gitignore`: add `/backups/`. Modify `README.md`, `DEVELOPMENT_STATUS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`.

### Task 1: Module core, bundle creation, retention

**Files:** Create `scripts/lib/Backup.psm1`, `scripts/backup.ps1`, `scripts/tests/Backup.Tests.ps1`; Modify `.gitignore`.

**Interfaces:**
- Produces: `Get-BackupConfig -> [pscustomobject]{RepoRoot, DbName, DbUser, DbPassword, VaultPath, BackupRoot}`; `New-Backup -Config <obj> [-Retain <int>=14] -> [string]` (bundle directory path); `Get-Sha256 -Path <string> -> [string]`; `Invoke-Retention -BackupRoot <string> -Retain <int> -Keep <string>`.

- [ ] **Step 1: Write failing tests** in `Backup.Tests.ps1`: `New-Backup creates db.dump, vault.zip and manifest.json` (temp vault with one note, temp BackupRoot; asserts the files exist and `manifest.files` has 2 entries with 64-char sha256); `manifest never contains the password`; `empty vault yields a valid zip and succeeds`; `Invoke-Retention keeps newest N and the just-written bundle` (4 dummy dirs, Retain 2, Keep the oldest, assert 3 remain).
- [ ] **Step 2: Run** `Invoke-Pester scripts/tests/Backup.Tests.ps1`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the four functions. `New-Backup` runs `docker compose --env-file .env exec -T -e PGPASSWORD=... postgres pg_dump -Fc -U <user> <db>` redirected to `db.dump` as raw bytes (use `cmd /c ... > file`; the PowerShell pipeline corrupts binary); zips the vault with `Compress-Archive` (create an empty zip when the vault is empty or missing); records `tableCounts` via `psql -Atc` over `information_schema.tables` (schema `public`) with `count(*)` per table.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Add `scripts/backup.ps1`** (`param([int]$Retain=14)`; imports the module; prints the bundle path and sizes). Add `/backups/` to `.gitignore`. Run it once against the live stack and confirm the bundle exists.
- [ ] **Step 6: Commit** `feat(ops): backup script with manifest and retention`.

### Task 2: Verify and restore

**Files:** Modify `scripts/lib/Backup.psm1`, `scripts/tests/Backup.Tests.ps1`; Create `scripts/restore.ps1`.

**Interfaces:**
- Consumes: Task 1 functions.
- Produces: `Test-Bundle -Bundle <string> -> [pscustomobject]{Ok:bool; Problems:string[]}`; `Restore-Backup -Config <obj> -Bundle <string> -TargetDatabase <string> -VaultTarget <string> [-OverwriteVault] [-Confirm]` (throws unless `-Confirm`).

- [ ] **Step 1: Write failing tests:** `Test-Bundle passes on a fresh bundle`; `Test-Bundle fails when db.dump is truncated` (Problems names `db.dump`); `Test-Bundle fails without manifest.json`; `Restore-Backup throws without -Confirm and changes nothing`; `Restore-Backup refuses TargetDatabase equal to the live DbName`; `restore into scratch database reproduces manifest tableCounts` (scratch db `aico_restore_test`, dropped afterwards); `vault restores to a new directory and refuses a non-empty one without -OverwriteVault`; `bundle path with spaces works`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** both functions. `Restore-Backup` calls `Test-Bundle` first and throws on any problem; creates the target database; copies the dump into the container's `/tmp` with `docker compose cp`, runs `pg_restore --no-owner --clean --if-exists -d <target>`, removes the temp copy; expands the vault zip.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Add `scripts/restore.ps1`** (`-Bundle`, `-TargetDatabase`, `-VaultTarget`, `-OverwriteVault`, `-Confirm`); it prints what it will touch before acting.
- [ ] **Step 6: Commit** `feat(ops): verified guarded restore`.

### Task 3: Verify script, docs, exit proof

**Files:** Create `scripts/backup-verify.ps1`; Modify module, tests, `README.md`, `DEVELOPMENT_STATUS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`.

**Interfaces:**
- Consumes: `New-Backup`, `Test-Bundle`, `Restore-Backup`.
- Produces: `Compare-TableCounts -Expected <hashtable> -Actual <hashtable> -> string[]` (mismatched table names); `scripts/backup-verify.ps1 [-Bundle <path>]` exits 0 only when the latest (or given) bundle restores into scratch database `aico_verify` with counts equal to the manifest; always drops the scratch database.

- [ ] **Step 1: Write failing test** `Compare-TableCounts names the table whose count differs`, plus `backup-verify exits non-zero when a manifest count is tampered`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the helper and the script.
- [ ] **Step 4: Run all tests.** Expected: PASS. Then run `scripts\backup.ps1; scripts\backup-verify.ps1` live. Expected: exit 0, and live `aico` row counts identical before and after.
- [ ] **Step 5: Docs:** README usage (backup, verify, restore, exclusions and why), DEVELOPMENT_STATUS entry with verified results and limits (no schedule, no offsite, no encryption), roadmap row note for 11a.
- [ ] **Step 6: Commit** `docs(ops): backups usage and Phase 11a status`.

## Self-Review
Spec coverage: bundle, manifest, retention (Task 1); checksum-verified guarded restore and vault options (Task 2); verify script and exclusions note (Task 3). Names are consistent across tasks. Out-of-scope items stay out.
