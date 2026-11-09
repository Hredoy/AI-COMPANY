# Stops the dev services started by scripts\dev.ps1 (API 15080, office-state 15103, worker-manager 15104, web 15173).
# Postgres/Redis keep running; stop them with scripts\down.ps1.
foreach ($port in 15080, 15103, 15104, 15173) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    Write-Host "stopped port $port"
  }
}
