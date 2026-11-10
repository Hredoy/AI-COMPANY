# Keeps the AI Virtual Company stack running: Docker services (Postgres, Redis), then the API, office-state,
# worker-manager and web app as hidden processes with logs in logs\. Restarts a service that exits (backoff 2s to 60s).
# Run by the "AICO Stack" scheduled task (scripts\service-install.ps1), or by hand. Stop with scripts\service-stop.ps1.
# It does NOT run database migrations: run `php artisan migrate` yourself after an upgrade.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Import-Module (Join-Path $PSScriptRoot 'lib\Service.psm1') -Force
$logDir = Join-Path $root 'logs'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$stopFile = Join-Path $logDir 'stop.flag'

# One supervisor per user session.
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\AICO-Stack-Supervisor', [ref]$created)
if (-not $created) { Add-Content (Join-Path $logDir 'supervisor.log') ("{0:u} another supervisor is already running; exiting" -f (Get-Date)); exit 0 }
try {
    if (Test-Path $stopFile) { Remove-Item $stopFile -Force }
    Set-Location $root

    # Docker services must be healthy first (Docker Desktop may still be starting at logon).
    $ok = $false
    for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
        & "$PSScriptRoot\health.ps1" *> $null
        if ($LASTEXITCODE -eq 0) { $ok = $true; break }
        try { & "$PSScriptRoot\up.ps1" *> $null } catch { }
        Start-Sleep -Seconds 10
    }
    if (-not $ok) { Add-Content (Join-Path $logDir 'supervisor.log') ("{0:u} Postgres/Redis never became healthy; starting services anyway" -f (Get-Date)) }

    Invoke-Supervisor -Definitions (Get-ServiceDefinitions -Root $root) -LogDir $logDir -StopFile $stopFile
}
finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
