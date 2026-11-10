param([int]$Retain = 14)
$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "lib\Backup.psm1") -Force
$cfg = Get-BackupConfig
$bundle = New-Backup -Config $cfg -Retain $Retain
Write-Host "Backup written: $bundle"
Get-ChildItem $bundle | ForEach-Object { Write-Host ("  {0}  {1:N0} bytes" -f $_.Name, $_.Length) }
