# Registers two per-user Scheduled Tasks (no admin needed for the daily task):
#   "AICO Stack"  at logon: scripts\stack-supervisor.ps1 (starts and keeps the services running)
#   "AICO Backup" daily:    scripts\backup.ps1
# If Windows refuses the logon trigger without admin rights, the stack task falls back to a script in your Startup folder.
#   scripts\service-install.ps1 [-BackupTime 03:00] [-WhatIf]     install
#   scripts\service-install.ps1 -Uninstall                         remove both (and the Startup fallback)
[CmdletBinding(SupportsShouldProcess)]
param([string]$BackupTime = '03:00', [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Import-Module (Join-Path $PSScriptRoot 'lib\Service.psm1') -Force
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'AICO Stack.cmd'

if ($Uninstall) {
    foreach ($n in 'AICO Stack', 'AICO Backup') {
        if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) {
            if ($PSCmdlet.ShouldProcess($n, 'Unregister scheduled task')) { Unregister-ScheduledTask -TaskName $n -Confirm:$false; Write-Host "Removed task '$n'." }
        }
    }
    if (Test-Path $startup) { if ($PSCmdlet.ShouldProcess($startup, 'Delete')) { Remove-Item $startup -Force; Write-Host 'Removed Startup fallback.' } }
    return
}

$user = "$env:USERDOMAIN\$env:USERNAME"
foreach ($spec in (Get-TaskSpecs -Root $root -BackupTime $BackupTime)) {
    $action = New-ScheduledTaskAction -Execute $spec.Execute -Argument $spec.Argument -WorkingDirectory $root
    $trigger = if ($spec.Trigger -eq 'Logon') { New-ScheduledTaskTrigger -AtLogOn -User $user } else { New-ScheduledTaskTrigger -Daily -At $spec.At }
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    if (-not $PSCmdlet.ShouldProcess($spec.Name, "Register scheduled task ($($spec.Trigger) $($spec.At))")) { continue }
    try {
        Register-ScheduledTask -TaskName $spec.Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description $spec.Description -Force | Out-Null
        Write-Host "Registered '$($spec.Name)' ($($spec.Trigger) $($spec.At))."
    }
    catch {
        if ($spec.Trigger -eq 'Logon') {
            $line = "@echo off`r`npowershell.exe $($spec.Argument)`r`n"
            Set-Content -LiteralPath $startup -Value $line -Encoding ASCII
            Write-Warning "Could not register '$($spec.Name)' without admin rights ($($_.Exception.Message)). Installed a Startup-folder script instead: $startup"
        }
        else { throw }
    }
}
Write-Host 'Done. Check with scripts\service-status.ps1. Remove with scripts\service-install.ps1 -Uninstall.'
