param(
    [Parameter(Mandatory)][string]$Bundle,
    [Parameter(Mandatory)][string]$TargetDatabase,
    [Parameter(Mandatory)][string]$VaultTarget,
    [switch]$OverwriteVault,
    [switch]$AllowLive,
    [switch]$Confirm
)
$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "lib\Backup.psm1") -Force
$cfg = Get-BackupConfig
Write-Host "Bundle:          $Bundle"
Write-Host "Target database: $TargetDatabase (live database is '$($cfg.DbName)')"
Write-Host "Vault target:    $VaultTarget"
Restore-Backup -Config $cfg -Bundle $Bundle -TargetDatabase $TargetDatabase -VaultTarget $VaultTarget `
    -OverwriteVault:$OverwriteVault -AllowLive:$AllowLive -Confirm:$Confirm
Write-Host "Restore finished."
