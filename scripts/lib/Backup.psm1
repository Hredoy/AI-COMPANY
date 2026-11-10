Set-StrictMode -Version 2

$script:Excluded = @('.env', 'apps/api/.env', 'config/profiles.json')

function Get-BackupConfig {
    $repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    $envFile = Join-Path $repo '.env'
    $vars = @{}
    if (Test-Path $envFile) {
        foreach ($line in Get-Content $envFile) {
            if ($line -match '^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$') {
                $vars[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
            }
        }
    }
    $vault = if ($env:AICO_VAULT_PATH) { $env:AICO_VAULT_PATH } else { Join-Path $repo 'vault' }
    [pscustomobject]@{
        RepoRoot   = $repo
        DbName     = $vars['DB_DATABASE']
        DbUser     = $vars['DB_USERNAME']
        DbPassword = $vars['DB_PASSWORD']
        VaultPath  = $vault
        BackupRoot = Join-Path $repo 'backups'
    }
}

# Runs `docker compose exec/cp ...` from the repo root; returns stdout lines, throws on non-zero exit.
function Invoke-Compose {
    param([pscustomobject]$Config, [string[]]$Arguments)
    Push-Location $Config.RepoRoot
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $errFile = [IO.Path]::GetTempFileName()
        $out = & docker compose --env-file .env @Arguments 2>$errFile
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prev
        $err = (Get-Content -LiteralPath $errFile -Raw)
        Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue
        if ($code -ne 0) { throw "docker compose $($Arguments[0]) failed (exit $code): $err" }
        return $out
    }
    finally { Pop-Location }
}

function Get-Sha256 {
    param([string]$Path)
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLower()
}

function Get-TableCounts {
    param([pscustomobject]$Config, [string]$Database)
    $sql = "select table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
    $lines = Invoke-Compose $Config @('exec', '-T', 'postgres', 'psql', '-U', $Config.DbUser, '-d', $Database, '-Atc', $sql)
    $counts = @{}
    foreach ($l in @($lines)) {
        if ($l -match '^(.+)\|(\d+)$') { $counts[$Matches[1]] = [int64]$Matches[2] }
    }
    return $counts
}

function Invoke-Retention {
    param([string]$BackupRoot, [int]$Retain, [string]$Keep)
    if (-not (Test-Path $BackupRoot)) { return }
    $keepFull = if ($Keep) { [IO.Path]::GetFullPath($Keep).TrimEnd('\') } else { '' }
    $dirs = @(Get-ChildItem -LiteralPath $BackupRoot -Directory | Sort-Object Name -Descending)
    $i = 0
    foreach ($d in $dirs) {
        $i++
        if ($i -le $Retain) { continue }
        if ($d.FullName.TrimEnd('\') -eq $keepFull) { continue }
        Remove-Item -LiteralPath $d.FullName -Recurse -Force
    }
}

function New-Backup {
    param([pscustomobject]$Config, [int]$Retain = 14)
    $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss')
    $bundle = Join-Path $Config.BackupRoot $stamp
    $n = 0
    while (Test-Path $bundle) { $n++; $bundle = Join-Path $Config.BackupRoot "$stamp-$n" }
    New-Item -ItemType Directory -Path $bundle -Force | Out-Null

    # Database: dump inside the container (matching pg_dump version), copy out as a file.
    $tmp = "/tmp/aico-backup-$([guid]::NewGuid().ToString('N')).dump"
    Invoke-Compose $Config @('exec', '-T', 'postgres', 'pg_dump', '-Fc', '-U', $Config.DbUser, '-f', $tmp, $Config.DbName) | Out-Null
    try {
        Invoke-Compose $Config @('cp', "postgres:$tmp", (Join-Path $bundle 'db.dump')) | Out-Null
    }
    finally {
        Invoke-Compose $Config @('exec', '-T', 'postgres', 'rm', '-f', $tmp) | Out-Null
    }

    # Vault: zip; an empty or missing vault yields a valid empty zip.
    $zip = Join-Path $bundle 'vault.zip'
    $items = @()
    if (Test-Path -LiteralPath $Config.VaultPath) { $items = @(Get-ChildItem -LiteralPath $Config.VaultPath -Force) }
    if ($items.Count -gt 0) {
        Compress-Archive -Path ($items | ForEach-Object { $_.FullName }) -DestinationPath $zip -Force
    }
    else {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::Open($zip, 'Create').Dispose()
        Write-Warning 'Vault is missing or empty; wrote an empty vault.zip.'
    }

    $commit = ''
    try { Push-Location $Config.RepoRoot; $commit = (& git rev-parse --short HEAD) } catch { } finally { Pop-Location }

    $files = foreach ($f in 'db.dump', 'vault.zip') {
        $p = Join-Path $bundle $f
        [ordered]@{ name = $f; bytes = (Get-Item -LiteralPath $p).Length; sha256 = (Get-Sha256 $p) }
    }
    $manifest = [ordered]@{
        created     = (Get-Date).ToUniversalTime().ToString('o')
        gitCommit   = "$commit"
        files       = @($files)
        tableCounts = (Get-TableCounts $Config $Config.DbName)
        excluded    = $script:Excluded
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $bundle 'manifest.json') -Encoding UTF8

    Invoke-Retention -BackupRoot $Config.BackupRoot -Retain $Retain -Keep $bundle
    return $bundle
}

Export-ModuleMember -Function Get-BackupConfig, Get-Sha256, Get-TableCounts, Invoke-Retention, New-Backup, Invoke-Compose
