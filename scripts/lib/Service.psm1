Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

# The four services scripts\dev.ps1 starts in windows; here they run hidden with logs. All bind to 127.0.0.1 only.
function Get-ServiceDefinitions {
    param([string]$Root)
    @(
        [pscustomobject]@{ Name = 'api'; Dir = (Join-Path $Root 'apps\api'); Exe = 'php'; Arguments = @('artisan', 'serve', '--host=127.0.0.1', '--port=15080', '--no-reload'); Port = 15080 }
        [pscustomobject]@{ Name = 'office-state'; Dir = (Join-Path $Root 'services\office-state'); Exe = 'cmd.exe'; Arguments = @('/c', 'pnpm exec tsx src/main.ts'); Port = 15103 }
        [pscustomobject]@{ Name = 'worker-manager'; Dir = (Join-Path $Root 'services\worker-manager'); Exe = 'cmd.exe'; Arguments = @('/c', 'pnpm exec tsx src/main.ts'); Port = 15104 }
        [pscustomobject]@{ Name = 'web'; Dir = (Join-Path $Root 'apps\web'); Exe = 'cmd.exe'; Arguments = @('/c', 'pnpm exec vite --host 127.0.0.1 --port 15173'); Port = 15173 }
    )
}

# 2, 4, 8, 16, 32, then 60 seconds.
function Get-RestartDelay {
    param([int]$Failures)
    $n = [Math]::Max(1, $Failures)
    if ($n -ge 6) { return 60 }
    return [int][Math]::Pow(2, $n)
}

# A run that lasted 120 s or more counts as stable: the next failure starts the backoff over.
function Get-NextFailureCount {
    param([int]$Failures, [double]$RanSeconds)
    if ($RanSeconds -ge 120) { return 1 }
    return $Failures + 1
}

# Moves `x.log` to `x.log.1` (older copies shift up, anything past -Keep is deleted) when it is larger than -MaxBytes.
function Invoke-LogRotation {
    param([string]$Path, [long]$MaxBytes = 5MB, [int]$Keep = 3)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    if ((Get-Item -LiteralPath $Path).Length -le $MaxBytes) { return }
    $oldest = "$Path.$Keep"
    if (Test-Path -LiteralPath $oldest) { Remove-Item -LiteralPath $oldest -Force }
    for ($i = $Keep - 1; $i -ge 1; $i--) {
        $from = "$Path.$i"
        if (Test-Path -LiteralPath $from) { Move-Item -LiteralPath $from -Destination "$Path.$($i + 1)" -Force }
    }
    Move-Item -LiteralPath $Path -Destination "$Path.1" -Force
}

function Test-PortListening {
    param([int]$Port)
    if ($Port -le 0) { return $false }
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return [bool]($listeners | Where-Object { $_.Port -eq $Port })
}

# Pure description of the two per-user scheduled tasks (registered by service-install.ps1; nothing is registered here).
function Get-TaskSpecs {
    param([string]$Root, [string]$BackupTime = '03:00')
    if ($BackupTime -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw "BackupTime must be HH:mm (24 hour), got '$BackupTime'." }
    $common = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File'
    @(
        [pscustomobject]@{ Name = 'AICO Stack'; Execute = 'powershell.exe'; Argument = "$common `"$Root\scripts\stack-supervisor.ps1`""; Trigger = 'Logon'; At = $null; Description = 'Starts the AI Virtual Company services at logon and restarts them if they stop.' }
        [pscustomobject]@{ Name = 'AICO Backup'; Execute = 'powershell.exe'; Argument = "$common `"$Root\scripts\backup.ps1`""; Trigger = 'Daily'; At = $BackupTime; Description = 'Daily backup of the database and vault (scripts\backup.ps1).' }
    )
}

function Stop-Tree {
    param($Process)
    if ($Process -and -not $Process.HasExited) { & taskkill.exe /PID $Process.Id /T /F *> $null }
}

# Keeps each service running: starts it hidden with logs, restarts with backoff when it exits, never starts a second
# copy when its port is already taken, and stops everything when -StopFile appears. -DelayOverride is for tests.
function Invoke-Supervisor {
    param($Definitions, [string]$LogDir, [string]$StopFile, [int]$PollMs = 1000, [int]$DelayOverride = -1)
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
    $log = Join-Path $LogDir 'supervisor.log'
    $say = { param($m) Add-Content -LiteralPath $log -Value ("{0:u} {1}" -f (Get-Date), $m) }
    $state = @{}
    foreach ($d in $Definitions) { $state[$d.Name] = [pscustomobject]@{ Proc = $null; Failures = 0; StartedAt = Get-Date; NextStart = Get-Date } }
    try {
        while (-not (Test-Path -LiteralPath $StopFile)) {
            foreach ($d in $Definitions) {
                $s = $state[$d.Name]
                if ($s.Proc -and -not $s.Proc.HasExited) { continue }
                if ($s.Proc) {
                    $ran = ((Get-Date) - $s.StartedAt).TotalSeconds
                    $s.Failures = Get-NextFailureCount -Failures $s.Failures -RanSeconds $ran
                    $delay = if ($DelayOverride -ge 0) { $DelayOverride } else { Get-RestartDelay -Failures $s.Failures }
                    $s.NextStart = (Get-Date).AddSeconds($delay)
                    & $say "$($d.Name) exited (code $($s.Proc.ExitCode)) after $([int]$ran)s; restart in ${delay}s"
                    $s.Proc = $null
                }
                if ((Get-Date) -lt $s.NextStart) { continue }
                if (Test-PortListening -Port $d.Port) {
                    & $say "$($d.Name): port $($d.Port) already in use, assuming it is running; not starting a second copy"
                    $s.NextStart = (Get-Date).AddSeconds(30)
                    continue
                }
                $out = Join-Path $LogDir "$($d.Name).out.log"; $err = Join-Path $LogDir "$($d.Name).err.log"
                Invoke-LogRotation -Path $out -MaxBytes 0 -Keep 3
                Invoke-LogRotation -Path $err -MaxBytes 0 -Keep 3
                $s.Proc = Start-Process -FilePath $d.Exe -ArgumentList $d.Arguments -WorkingDirectory $d.Dir -WindowStyle Hidden `
                    -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
                $s.StartedAt = Get-Date
                & $say "$($d.Name) started (pid $($s.Proc.Id))"
            }
            Start-Sleep -Milliseconds $PollMs
        }
    }
    finally {
        foreach ($d in $Definitions) { Stop-Tree $state[$d.Name].Proc }
        & $say 'supervisor stopped'
    }
}

Export-ModuleMember -Function Get-ServiceDefinitions, Get-RestartDelay, Get-NextFailureCount, Invoke-LogRotation, Test-PortListening, Get-TaskSpecs, Invoke-Supervisor
