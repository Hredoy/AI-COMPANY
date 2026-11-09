# Starts everything needed to see the platform: Postgres/Redis (Docker), API, office-state, worker-manager, web.
#   scripts\dev.ps1           real runner (needs a logged-in profile in config\profiles.json)
#   scripts\dev.ps1 -Demo     creates 3 demo projects and runs SIMULATED sessions: no AI model is called, nothing is written
#                             to your real repositories. The office will show employees "working" because a scripted
#                             runner reports sessions; that is a demo, not AI work.
# Stop with scripts\dev-stop.ps1. Each service opens in its own window so you can read its log.
param([switch]$Demo)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\.."
Set-Location $root

# 1. Docker services
& "$PSScriptRoot\health.ps1" *> $null
if ($LASTEXITCODE -ne 0) { Write-Host 'Starting Postgres and Redis...'; & "$PSScriptRoot\up.ps1"; Start-Sleep -Seconds 8 }

# 2. Shared secret between the API and the worker-manager (generated once, never printed)
$rootEnv = Join-Path $root '.env'; $apiEnv = Join-Path $root 'apps\api\.env'
$key = $null
foreach ($f in @($rootEnv, $apiEnv)) { if ((Test-Path $f) -and ((Get-Content $f -Raw) -match '(?m)^INTERNAL_API_KEY=(.+)$')) { $key = $Matches[1].Trim(); break } }
if (-not $key) { $key = -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }) }
foreach ($f in @($rootEnv, $apiEnv)) {
  if ((Test-Path $f) -and ((Get-Content $f -Raw) -notmatch '(?m)^INTERNAL_API_KEY=.+')) { Add-Content $f "`nINTERNAL_API_KEY=$key" }
}

# 2b. Second-brain vault folder (AICO_VAULT_PATH from .env, else <repo>\vault); the API creates notes, this just makes sure the folder exists
$vault = $null
foreach ($f in @($rootEnv, $apiEnv)) { if ((Test-Path $f) -and ((Get-Content $f -Raw) -match '(?m)^AICO_VAULT_PATH=(.+)$')) { $vault = $Matches[1].Trim(); break } }
if (-not $vault) { $vault = Join-Path $root 'vault' }
if (-not (Test-Path $vault)) { New-Item -ItemType Directory -Force $vault | Out-Null }

# 3. Database
Push-Location apps\api
php artisan migrate --force | Out-Null
if ($Demo) {
  foreach ($d in 'erp', 'hrm', 'mob') {
    $p = Join-Path $root ".demo\$d"
    if (-not (Test-Path "$p\.git")) {
      New-Item -ItemType Directory -Force $p | Out-Null
      git -C $p init -q -b main; git -C $p config user.email demo@example.com; git -C $p config user.name Demo
      Set-Content (Join-Path $p 'README.md') "# Demo $d"; git -C $p add .; git -C $p commit -q -m init
    }
  }
  php artisan demo:seed ((Join-Path $root '.demo') -replace '\\', '/')
}
Pop-Location

# 4. Services, one window each
function Start-Svc($title, $dir, $cmd) {
  Start-Process powershell -WorkingDirectory (Join-Path $root $dir) -ArgumentList '-NoExit', '-Command', "`$Host.UI.RawUI.WindowTitle='$title'; $cmd"
}
$chat = if ($Demo) { "`$env:CHAT_RESPONDER='scripted'; " } else { '' }
Start-Svc 'AICO api :15080' 'apps\api' "$chat`php artisan serve --host=127.0.0.1 --port=15080 --no-reload"
Start-Svc 'AICO office-state :15103' 'services\office-state' 'pnpm exec tsx src/main.ts'
$fake = if ($Demo) { "`$env:AICO_FAKE_RUNNER='1'; `$env:AICO_FAKE_RUNNER_MS='12000'; " } else { '' }
Start-Svc 'AICO worker-manager :15104' 'services\worker-manager' "$fake`pnpm exec tsx src/main.ts"
Start-Svc 'AICO web :15173' 'apps\web' 'pnpm exec vite --host 127.0.0.1 --port 15173'

Write-Host ''
Write-Host 'Open http://127.0.0.1:15173' -ForegroundColor Green
Write-Host 'Log in with CEO_EMAIL / CEO_PASSWORD from apps\api\.env (not printed here).'
if ($Demo) { Write-Host 'DEMO MODE: sessions are simulated (about 12 s each). No AI model is used.' -ForegroundColor Yellow }
Write-Host 'Stop everything with scripts\dev-stop.ps1'
