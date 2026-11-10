$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Import-Module (Join-Path $here '..\lib\Service.psm1') -Force

function New-TempDir { $d = Join-Path ([IO.Path]::GetTempPath()) ("aico svc " + [guid]::NewGuid().ToString('N').Substring(0, 8)); New-Item -ItemType Directory -Path $d | Out-Null; $d }
function Get-FreePort { $l = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 0); $l.Start(); $p = $l.LocalEndpoint.Port; $l.Stop(); $p }

Describe 'Get-ServiceDefinitions' {
    $defs = Get-ServiceDefinitions -Root 'C:\repo'
    It 'lists the four stack services with their ports and working directories' {
        ($defs | ForEach-Object Name) -join ',' | Should Be 'api,office-state,worker-manager,web'
        ($defs | ForEach-Object Port) -join ',' | Should Be '15080,15103,15104,15173'
        $defs[0].Dir | Should Be 'C:\repo\apps\api'
        $defs[1].Dir | Should Be 'C:\repo\services\office-state'
    }
    It 'binds every service to localhost only' {
        foreach ($d in $defs) { ($d.Arguments -join ' ') -match '0\.0\.0\.0' | Should Be $false }
    }
}

Describe 'Get-RestartDelay and Get-NextFailureCount' {
    It 'backs off 2, 4, 8 ... capped at 60 seconds' {
        (1..8 | ForEach-Object { Get-RestartDelay -Failures $_ }) -join ',' | Should Be '2,4,8,16,32,60,60,60'
    }
    It 'treats zero or negative failures as the minimum delay' {
        Get-RestartDelay -Failures 0 | Should Be 2
    }
    It 'resets the failure count after a stable run of 120 seconds or more' {
        Get-NextFailureCount -Failures 5 -RanSeconds 130 | Should Be 1
        Get-NextFailureCount -Failures 5 -RanSeconds 10 | Should Be 6
    }
}

Describe 'Invoke-LogRotation' {
    It 'rotates a log over the size limit and keeps only N old copies' {
        $d = New-TempDir
        $log = Join-Path $d 'api.log'
        1..4 | ForEach-Object {
            Set-Content -LiteralPath $log -Value ('x' * 200)
            Invoke-LogRotation -Path $log -MaxBytes 100 -Keep 2
        }
        Test-Path (Join-Path $d 'api.log.1') | Should Be $true
        Test-Path (Join-Path $d 'api.log.2') | Should Be $true
        Test-Path (Join-Path $d 'api.log.3') | Should Be $false
        Test-Path $log | Should Be $false
    }
    It 'leaves a small log alone' {
        $d = New-TempDir
        $log = Join-Path $d 'a.log'
        Set-Content -LiteralPath $log -Value 'small'
        Invoke-LogRotation -Path $log -MaxBytes 100 -Keep 2
        Test-Path $log | Should Be $true
    }
}

Describe 'Get-TaskSpecs' {
    $specs = Get-TaskSpecs -Root 'C:\my repo' -BackupTime '03:30'
    It 'defines a logon stack task and a daily backup task' {
        ($specs | ForEach-Object Name) -join ',' | Should Be 'AICO Stack,AICO Backup'
        $specs[0].Trigger | Should Be 'Logon'
        $specs[1].Trigger | Should Be 'Daily'
        $specs[1].At | Should Be '03:30'
    }
    It 'runs hidden through PowerShell with the script path quoted (spaces in the repo path)' {
        foreach ($s in $specs) {
            $s.Execute | Should Be 'powershell.exe'
            $s.Argument -match '-WindowStyle Hidden' | Should Be $true
            $s.Argument -match '"C:\\my repo\\scripts\\' | Should Be $true
        }
    }
    It 'rejects a malformed backup time' {
        { Get-TaskSpecs -Root 'C:\r' -BackupTime '25:99' } | Should Throw
        { Get-TaskSpecs -Root 'C:\r' -BackupTime 'noon' } | Should Throw
    }
}

Describe 'Invoke-Supervisor' {
    It 'restarts a service that keeps exiting, then stops cleanly when asked' {
        $d = New-TempDir
        $counter = Join-Path $d 'starts.txt'
        $def = [pscustomobject]@{ Name = 'flaky'; Dir = $d; Exe = 'cmd.exe'; Arguments = @('/c', "echo x>>`"$counter`" & exit 1"); Port = 0 }
        $stop = Join-Path $d 'stop.flag'
        $job = Start-Job -ArgumentList $here, $def, $d, $stop -ScriptBlock {
            param($here, $def, $d, $stop)
            Import-Module (Join-Path $here '..\lib\Service.psm1') -Force
            Invoke-Supervisor -Definitions @($def) -LogDir $d -StopFile $stop -PollMs 100 -DelayOverride 0
        }
        Start-Sleep -Seconds 4
        Set-Content $stop 'stop'
        Wait-Job $job -Timeout 15 | Out-Null
        $job.State | Should Be 'Completed'
        Remove-Job $job -Force
        @(Get-Content $counter).Count -ge 2 | Should Be $true
        Test-Path (Join-Path $d 'flaky.out.log') | Should Be $true
    }

    It 'does not start a service whose port is already in use' {
        $d = New-TempDir
        $port = Get-FreePort
        $listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $port)
        $listener.Start()
        try {
            $marker = Join-Path $d 'started.txt'
            $def = [pscustomobject]@{ Name = 'busy'; Dir = $d; Exe = 'cmd.exe'; Arguments = @('/c', "echo x>`"$marker`""); Port = $port }
            $stop = Join-Path $d 'stop.flag'
            $job = Start-Job -ArgumentList $here, $def, $d, $stop -ScriptBlock {
                param($here, $def, $d, $stop)
                Import-Module (Join-Path $here '..\lib\Service.psm1') -Force
                Invoke-Supervisor -Definitions @($def) -LogDir $d -StopFile $stop -PollMs 100 -DelayOverride 0
            }
            Start-Sleep -Seconds 2
            Set-Content $stop 'stop'
            Wait-Job $job -Timeout 15 | Out-Null
            Remove-Job $job -Force
            Test-Path $marker | Should Be $false
        }
        finally { $listener.Stop() }
    }
}
