# Starts the office-state service (127.0.0.1:15103). Reads Redis settings from the repo-root .env.
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\..\services\office-state"
pnpm exec tsx src/main.ts
