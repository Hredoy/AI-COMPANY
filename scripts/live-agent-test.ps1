# One tiny, read-only live request through the Claude Agent SDK in a temp worktree.
# Prerequisite (done by the CEO in a terminal, never pasted into chat):
#   set CLAUDE_CONFIG_DIR=E:\AI-COMPANY\.profiles\claude-aico
#   claude auth login
# Usage: scripts\live-agent-test.ps1 [-ConfigDir <dir>] [-ClaudeExe <path to claude.exe>]
param(
  [string]$ConfigDir = 'E:\AI-COMPANY\.profiles\claude-aico',
  [string]$ClaudeExe = ''
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $ConfigDir)) { throw "Config directory not found: $ConfigDir. Log in first: set CLAUDE_CONFIG_DIR=$ConfigDir ; claude auth login" }
$env:CLAUDE_CONFIG_DIR = $ConfigDir
claude auth status | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Not logged in for $ConfigDir. Run: set CLAUDE_CONFIG_DIR=$ConfigDir ; claude auth login" }
$env:AICO_LIVE_AGENT_TEST = '1'
$env:AICO_LIVE_CONFIG_DIR = $ConfigDir
if ($ClaudeExe -ne '') { $env:AICO_CLAUDE_EXE = $ClaudeExe }
Set-Location "$PSScriptRoot\..\services\execution-engine"
pnpm exec vitest run src/sdk-live.test.ts
