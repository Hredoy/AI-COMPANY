param([string]$Bundle)
$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "lib\Backup.psm1") -Force
$cfg = Get-BackupConfig
if (-not $Bundle) {
    $latest = Get-ChildItem $cfg.BackupRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d{8}-\d{6}(-\d+)?$' -and (Test-Path (Join-Path $_.FullName 'manifest.json')) } | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { Write-Error "No backups found in $($cfg.BackupRoot)"; exit 1 }
    $Bundle = $latest.FullName
}
try {
    Assert-BackupRestorable -Config $cfg -Bundle $Bundle
    Write-Host "OK: $Bundle restores cleanly and matches its manifest."
}
catch {
    Write-Host "FAILED: $($_.Exception.Message)"
    exit 1
}
