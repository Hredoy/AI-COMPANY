# Setup and daily use

Run these in PowerShell from `E:\AI-COMPANY`.

1. Secrets (already done on this PC): `bash docker/setup-env.sh` adds missing `CO_*` values to `.env`.
2. Start: `docker compose up -d --build`
3. Create your login (once): `docker compose exec web php artisan company:owner`
4. Sign in to Codex (once): `docker compose exec -e CODEX_HOME=/profiles/codex runner codex login --device-auth`
   Device code sign-in must be enabled in ChatGPT security settings.
5. Sign in to Claude (once, optional): `docker compose exec -e CLAUDE_CONFIG_DIR=/profiles/claude-personal runner claude auth login`
6. Open http://127.0.0.1:18080. The first login shows a key for your authenticator app.

Copy `CO_BACKUP_KEY` from `.env` to somewhere safe outside this PC.

## Checks

- App tests: `docker compose --profile test run --rm --build test`
- Runner checks: `docker compose run --rm --no-deps runner php /runner/test.php`
- Back up now: `docker compose exec backup /scripts/backup.sh`
- Restore test: `docker compose exec backup /scripts/restore-test.sh`

A backup is written when the `backup` container starts and every 24 hours after that, into
`backups/company/`. The newest 14 are kept. CLI sign-ins and `.env` are not in them.

Compose warns about two config files because the old `docker-compose.yml` is still here.
It uses `compose.yaml`.

## Voice

Open the app in **Google Chrome**, pick a language on the Chat screen and hold "Hold to talk".
No key or account. Chrome sends the audio to Google to recognise it. Spoken replies use the voices
your browser and Windows have; without a Bangla voice, Bangla replies stay as text.

The server also has an unused Azure Speech path (`AZURE_SPEECH_*`), kept for later.
