# Asks the supervisor to stop every service it started (it removes nothing else). Postgres/Redis keep running; use scripts\down.ps1.
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
New-Item -ItemType Directory -Path (Join-Path $root 'logs') -Force | Out-Null
Set-Content -LiteralPath (Join-Path $root 'logs\stop.flag') -Value 'stop'
Write-Host 'Stop requested; the supervisor stops the services within a few seconds.'
