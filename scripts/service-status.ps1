# Shows the scheduled tasks, whether the supervisor is running, and each service port. Read-only.
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Import-Module (Join-Path $PSScriptRoot 'lib\Service.psm1') -Force
foreach ($n in 'AICO Stack', 'AICO Backup') {
    $t = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue
    if ($t) { $i = $t | Get-ScheduledTaskInfo; Write-Host ("{0,-12} {1}  last run {2}  result {3}" -f $n, $t.State, $i.LastRunTime, $i.LastTaskResult) }
    else { Write-Host ("{0,-12} not installed" -f $n) }
}
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'AICO Stack.cmd'
if (Test-Path $startup) { Write-Host "Startup fallback present: $startup" }
foreach ($d in (Get-ServiceDefinitions -Root $root)) {
    Write-Host ("{0,-15} port {1}  {2}" -f $d.Name, $d.Port, $(if (Test-PortListening -Port $d.Port) { 'listening' } else { 'down' }))
}
Write-Host "Logs: $root\logs"
