# Starts the worker-manager (127.0.0.1:15104). Reads Redis and INTERNAL_API_KEY from the repo-root .env.
# Set AICO_FAKE_RUNNER=1 first to run scripted sessions with no model (offline scenario only).
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\..\services\worker-manager"
pnpm exec tsx src/main.ts
