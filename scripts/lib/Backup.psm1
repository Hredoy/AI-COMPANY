Set-StrictMode -Version 2
# A module keeps its own preference scope: without this, errors from Compress-Archive, New-Item, etc. are not fatal.
$ErrorActionPreference = 'Stop'

$script:BundleName = '^\d{8}-\d{6}(-\d+)?$'

$script:Excluded = @('.env', 'apps/api/.env', 'config/profiles.json')

function Get-BackupConfig {
    $repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    $envFile = if ($env:AICO_ENV_FILE) { $env:AICO_ENV_FILE } else { Join-Path $repo '.env' }
    $vars = @{}
    if (Test-Path $envFile) {
        foreach ($line in Get-Content $envFile) {
            if ($line -match '^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$') {
                $v = $Matches[2].Trim()
                if ($v -match '^"([^"]*)"') { $v = $Matches[1] }
                elseif ($v -match "^'([^']*)'") { $v = $Matches[1] }
                else { $v = ($v -replace '\s+#.*$', '').Trim() }
                $vars[$Matches[1]] = $v
            }
        }
    }
    foreach ($need in 'DB_DATABASE', 'DB_USERNAME') {
        if (-not $vars.ContainsKey($need) -or -not $vars[$need]) { throw "$need is not set in $envFile; refusing to continue." }
    }
    $vault = if ($env:AICO_VAULT_PATH) { $env:AICO_VAULT_PATH } else { Join-Path $repo 'vault' }
    [pscustomobject]@{
        RepoRoot   = $repo
        DbName     = $vars['DB_DATABASE']
        DbUser     = $vars['DB_USERNAME']
        DbPassword = if ($vars.ContainsKey('DB_PASSWORD')) { $vars['DB_PASSWORD'] } else { '' }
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
    $dirs = @(Get-ChildItem -LiteralPath $BackupRoot -Directory | Where-Object { $_.Name -match $script:BundleName } | Sort-Object Name -Descending)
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
    $final = Join-Path $Config.BackupRoot $stamp
    $n = 0
    while (Test-Path $final) { $n++; $final = Join-Path $Config.BackupRoot "$stamp-$n" }
    # Built in a hidden partial folder and renamed only when complete, so a failed run never leaves a bundle-looking folder.
    $bundle = Join-Path $Config.BackupRoot ('.partial-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $bundle -Force | Out-Null
    try {
        Write-BundleContents -Config $Config -Bundle $bundle
        Move-Item -LiteralPath $bundle -Destination $final
    }
    catch {
        if (Test-Path -LiteralPath $bundle) { Remove-Item -LiteralPath $bundle -Recurse -Force -ErrorAction SilentlyContinue }
        throw
    }
    Invoke-Retention -BackupRoot $Config.BackupRoot -Retain $Retain -Keep $final
    return $final
}

function Write-BundleContents {
    param([pscustomobject]$Config, [string]$Bundle)

    # Database: dump inside the container (matching pg_dump version), copy out as a file.
    # Row counts are taken before and after the dump; if writers changed anything in between, try again.
    $counts = $null
    for ($attempt = 1; $attempt -le 3 -and $null -eq $counts; $attempt++) {
        $before = Get-TableCounts $Config $Config.DbName
        $tmp = "/tmp/aico-backup-$([guid]::NewGuid().ToString('N')).dump"
        Invoke-Compose $Config @('exec', '-T', 'postgres', 'pg_dump', '-Fc', '-U', $Config.DbUser, '-f', $tmp, $Config.DbName) | Out-Null
        try {
            Invoke-Compose $Config @('cp', "postgres:$tmp", (Join-Path $Bundle 'db.dump')) | Out-Null
        }
        finally {
            Invoke-Compose $Config @('exec', '-T', 'postgres', 'rm', '-f', $tmp) | Out-Null
        }
        $after = Get-TableCounts $Config $Config.DbName
        if ($before.Count -eq $after.Count -and @(Compare-TableCounts -Expected $before -Actual $after).Count -eq 0) { $counts = $after }
    }
    if ($null -eq $counts) { throw 'The database kept changing during the dump (3 attempts). Pause the workers and try again.' }

    # Vault: zip (handles brackets in names and hidden files); an empty or missing vault yields a valid empty zip.
    $zip = Join-Path $Bundle 'vault.zip'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if ((Test-Path -LiteralPath $Config.VaultPath) -and @(Get-ChildItem -LiteralPath $Config.VaultPath -Force).Count -gt 0) {
        [IO.Compression.ZipFile]::CreateFromDirectory($Config.VaultPath, $zip)
    }
    else {
        [IO.Compression.ZipFile]::Open($zip, 'Create').Dispose()
        Write-Warning 'Vault is missing or empty; wrote an empty vault.zip.'
    }

    $commit = ''
    try { Push-Location $Config.RepoRoot; $commit = (& git rev-parse --short HEAD) } catch { } finally { Pop-Location }

    $files = foreach ($f in 'db.dump', 'vault.zip') {
        $fp = Join-Path $Bundle $f
        [ordered]@{ name = $f; bytes = (Get-Item -LiteralPath $fp).Length; sha256 = (Get-Sha256 $fp) }
    }
    $manifest = [ordered]@{
        created     = (Get-Date).ToUniversalTime().ToString('o')
        gitCommit   = "$commit"
        files       = @($files)
        tableCounts = $counts
        excluded    = $script:Excluded
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Bundle 'manifest.json') -Encoding UTF8
}

function Test-Bundle {
    param([string]$Bundle)
    $problems = New-Object System.Collections.Generic.List[string]
    $mf = Join-Path $Bundle 'manifest.json'
    if (-not (Test-Path -LiteralPath $mf)) {
        $problems.Add('manifest.json is missing')
    }
    else {
        try {
            $m = Get-Content -LiteralPath $mf -Raw | ConvertFrom-Json
            foreach ($f in @($m.files)) {
                $p = Join-Path $Bundle $f.name
                if (-not (Test-Path -LiteralPath $p)) { $problems.Add("$($f.name) is missing"); continue }
                if ((Get-Item -LiteralPath $p).Length -ne $f.bytes) { $problems.Add("$($f.name) size differs from manifest"); continue }
                if ((Get-Sha256 $p) -ne $f.sha256) { $problems.Add("$($f.name) checksum differs from manifest") }
            }
            foreach ($need in 'db.dump', 'vault.zip') {
                if (-not (@($m.files) | Where-Object { $_.name -eq $need })) { $problems.Add("$need is not listed in manifest") }
            }
        }
        catch { $problems.Add("manifest.json is unreadable: $($_.Exception.Message)") }
    }
    [pscustomobject]@{ Ok = ($problems.Count -eq 0); Problems = $problems.ToArray() }
}

function Restore-Backup {
    param(
        [pscustomobject]$Config, [string]$Bundle, [string]$TargetDatabase, [string]$VaultTarget,
        [switch]$OverwriteVault, [switch]$AllowLive, [switch]$Confirm
    )
    if (-not $Confirm) { throw 'Restore is guarded: pass -Confirm to proceed.' }
    if ($TargetDatabase -cnotmatch '\A[a-z_][a-z0-9_]*\z') { throw "Invalid database name '$TargetDatabase' (lowercase letters, digits, underscore; not starting with a digit)." }
    if ($TargetDatabase -in 'postgres', 'template0', 'template1') { throw "Refusing to restore into system database '$TargetDatabase'." }
    if ($TargetDatabase -eq $Config.DbName -and -not $AllowLive) {
        throw "Refusing to restore over the live database '$TargetDatabase' (pass -AllowLive to override)."
    }
    $check = Test-Bundle -Bundle $Bundle
    if (-not $check.Ok) { throw ("Bundle failed verification: " + ($check.Problems -join '; ')) }
    if ((Test-Path -LiteralPath $VaultTarget) -and (@(Get-ChildItem -LiteralPath $VaultTarget -Force).Count -gt 0) -and -not $OverwriteVault) {
        throw "Vault target '$VaultTarget' is not empty (pass -OverwriteVault)."
    }

    $exists = Invoke-Compose $Config @('exec', '-T', 'postgres', 'psql', '-U', $Config.DbUser, '-d', 'postgres', '-Atc', "select 1 from pg_database where datname='$TargetDatabase'")
    if (-not $exists) {
        Invoke-Compose $Config @('exec', '-T', 'postgres', 'psql', '-U', $Config.DbUser, '-d', 'postgres', '-c', "CREATE DATABASE $TargetDatabase") | Out-Null
    }
    $tmp = "/tmp/aico-restore-$([guid]::NewGuid().ToString('N')).dump"
    Invoke-Compose $Config @('cp', (Join-Path $Bundle 'db.dump'), "postgres:$tmp") | Out-Null
    try {
        Invoke-Compose $Config @('exec', '-T', 'postgres', 'pg_restore', '--no-owner', '--clean', '--if-exists', '-U', $Config.DbUser, '-d', $TargetDatabase, $tmp) | Out-Null
    }
    finally {
        Invoke-Compose $Config @('exec', '-T', 'postgres', 'rm', '-f', $tmp) | Out-Null
    }

    New-Item -ItemType Directory -Path $VaultTarget -Force | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zipPath = Join-Path $Bundle 'vault.zip'
    $zip = [IO.Compression.ZipFile]::OpenRead($zipPath)
    $entries = $zip.Entries.Count
    $zip.Dispose()
    if ($entries -gt 0) { Expand-Archive -LiteralPath $zipPath -DestinationPath $VaultTarget -Force }
}

function Compare-TableCounts {
    param([hashtable]$Expected, [hashtable]$Actual)
    $bad = New-Object System.Collections.Generic.List[string]
    foreach ($k in $Expected.Keys) {
        if (-not $Actual.ContainsKey($k) -or [int64]$Actual[$k] -ne [int64]$Expected[$k]) { $bad.Add($k) }
    }
    return $bad.ToArray()
}

# Restores the bundle into scratch database aico_verify and a temp vault dir, compares row counts
# with the manifest, and always cleans both up. Throws on any problem.
function Assert-BackupRestorable {
    param([pscustomobject]$Config, [string]$Bundle)
    $scratch = 'aico_verify'
    $vt = Join-Path ([IO.Path]::GetTempPath()) ("aico-verify-" + [guid]::NewGuid().ToString('N'))
    $drop = { Invoke-Compose $Config @('exec', '-T', 'postgres', 'psql', '-U', $Config.DbUser, '-d', 'postgres', '-c', "DROP DATABASE IF EXISTS $scratch") | Out-Null }
    & $drop
    try {
        Restore-Backup -Config $Config -Bundle $Bundle -TargetDatabase $scratch -VaultTarget $vt -Confirm
        $m = Get-Content -LiteralPath (Join-Path $Bundle 'manifest.json') -Raw | ConvertFrom-Json
        $expected = @{}
        foreach ($p in $m.tableCounts.PSObject.Properties) { $expected[$p.Name] = [int64]$p.Value }
        $bad = @(Compare-TableCounts -Expected $expected -Actual (Get-TableCounts $Config $scratch))
        if ($bad.Count -gt 0) { throw ("Row counts differ from manifest for: " + ($bad -join ', ')) }
    }
    finally {
        & $drop
        if (Test-Path -LiteralPath $vt) { Remove-Item -LiteralPath $vt -Recurse -Force }
    }
}

Export-ModuleMember -Function Get-BackupConfig, Get-Sha256, Get-TableCounts, Invoke-Retention, New-Backup, Invoke-Compose, Test-Bundle, Restore-Backup, Compare-TableCounts, Assert-BackupRestorable
