$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Import-Module (Join-Path $here '..\lib\Backup.psm1') -Force

function New-TestConfig {
    param([switch]$EmptyVault)
    $cfg = Get-BackupConfig
    $root = Join-Path ([IO.Path]::GetTempPath()) ("aico bk " + [guid]::NewGuid().ToString('N').Substring(0, 8))
    $vault = Join-Path $root 'vault'
    New-Item -ItemType Directory -Path $vault -Force | Out-Null
    if (-not $EmptyVault) { Set-Content -Path (Join-Path $vault 'note.md') -Value '# hello' }
    $cfg.VaultPath = $vault
    $cfg.BackupRoot = Join-Path $root 'backups'
    return $cfg
}

Describe 'New-Backup' {
    $cfg = New-TestConfig
    $bundle = New-Backup -Config $cfg

    It 'creates db.dump, vault.zip and manifest.json' {
        Test-Path (Join-Path $bundle 'db.dump') | Should Be $true
        Test-Path (Join-Path $bundle 'vault.zip') | Should Be $true
        Test-Path (Join-Path $bundle 'manifest.json') | Should Be $true
        $m = Get-Content (Join-Path $bundle 'manifest.json') -Raw | ConvertFrom-Json
        @($m.files).Count | Should Be 2
        $m.files[0].sha256.Length | Should Be 64
        (Get-Item (Join-Path $bundle 'db.dump')).Length -gt 0 | Should Be $true
    }

    It 'never contains the password in the manifest' {
        $text = Get-Content (Join-Path $bundle 'manifest.json') -Raw
        $text.Contains($cfg.DbPassword) | Should Be $false
    }

    It 'succeeds with an empty vault' {
        $c2 = New-TestConfig -EmptyVault
        $b2 = New-Backup -Config $c2
        Test-Path (Join-Path $b2 'vault.zip') | Should Be $true
    }
}

Describe 'Invoke-Retention' {
    It 'keeps newest N and the just-written bundle' {
        $root = Join-Path ([IO.Path]::GetTempPath()) ("aico ret " + [guid]::NewGuid().ToString('N').Substring(0, 8))
        foreach ($n in '20200101-000000', '20200102-000000', '20200103-000000', '20200104-000000') {
            New-Item -ItemType Directory -Path (Join-Path $root $n) -Force | Out-Null
        }
        $keep = Join-Path $root '20200101-000000'
        Invoke-Retention -BackupRoot $root -Retain 2 -Keep $keep
        @(Get-ChildItem $root -Directory).Count | Should Be 3
        Test-Path $keep | Should Be $true
        Test-Path (Join-Path $root '20200104-000000') | Should Be $true
        Test-Path (Join-Path $root '20200103-000000') | Should Be $true
        Test-Path (Join-Path $root '20200102-000000') | Should Be $false
    }
}

function Copy-Bundle([string]$Bundle) {
    $dest = Join-Path ([IO.Path]::GetTempPath()) ("aico cp " + [guid]::NewGuid().ToString('N').Substring(0, 8))
    Copy-Item -LiteralPath $Bundle -Destination $dest -Recurse
    return $dest
}

function Remove-ScratchDb($cfg, [string]$name) {
    Invoke-Compose $cfg @('exec', '-T', 'postgres', 'psql', '-U', $cfg.DbUser, '-d', 'postgres', '-c', "DROP DATABASE IF EXISTS $name") | Out-Null
}

Describe 'Test-Bundle' {
    $cfg = New-TestConfig
    $bundle = New-Backup -Config $cfg

    It 'passes on a fresh bundle' {
        (Test-Bundle -Bundle $bundle).Ok | Should Be $true
    }
    It 'fails when db.dump is truncated and names it' {
        $c = Copy-Bundle $bundle
        $fs = [IO.File]::Open((Join-Path $c 'db.dump'), 'Open', 'ReadWrite')
        $fs.SetLength(10); $fs.Close()
        $r = Test-Bundle -Bundle $c
        $r.Ok | Should Be $false
        ($r.Problems -join ' ') -match 'db\.dump' | Should Be $true
    }
    It 'fails without manifest.json' {
        $c = Copy-Bundle $bundle
        Remove-Item (Join-Path $c 'manifest.json')
        (Test-Bundle -Bundle $c).Ok | Should Be $false
    }
}

Describe 'Restore-Backup' {
    $cfg = New-TestConfig
    $bundle = New-Backup -Config $cfg
    $manifest = Get-Content (Join-Path $bundle 'manifest.json') -Raw | ConvertFrom-Json
    $vt = Join-Path ([IO.Path]::GetTempPath()) ("aico vt " + [guid]::NewGuid().ToString('N').Substring(0, 8))

    It 'throws without -Confirm and creates nothing' {
        { Restore-Backup -Config $cfg -Bundle $bundle -TargetDatabase 'aico_restore_test' -VaultTarget $vt } | Should Throw
        Test-Path $vt | Should Be $false
    }
    It 'refuses the live database name' {
        { Restore-Backup -Config $cfg -Bundle $bundle -TargetDatabase $cfg.DbName -VaultTarget $vt -Confirm } | Should Throw
    }
    It 'does not touch the database when the bundle is corrupt' {
        $c = Copy-Bundle $bundle
        $fs = [IO.File]::Open((Join-Path $c 'db.dump'), 'Open', 'ReadWrite'); $fs.SetLength(10); $fs.Close()
        { Restore-Backup -Config $cfg -Bundle $c -TargetDatabase 'aico_restore_test' -VaultTarget $vt -Confirm } | Should Throw
        Test-Path $vt | Should Be $false
    }
    It 'reproduces manifest table counts in a scratch database and restores the vault' {
        Remove-ScratchDb $cfg 'aico_restore_test'
        try {
            Restore-Backup -Config $cfg -Bundle $bundle -TargetDatabase 'aico_restore_test' -VaultTarget $vt -Confirm
            $actual = Get-TableCounts $cfg 'aico_restore_test'
            foreach ($p in $manifest.tableCounts.PSObject.Properties) {
                $actual[$p.Name] | Should Be $p.Value
            }
            Test-Path (Join-Path $vt 'note.md') | Should Be $true
        }
        finally { Remove-ScratchDb $cfg 'aico_restore_test' }
    }
    It 'refuses a non-empty vault target without -OverwriteVault' {
        Remove-ScratchDb $cfg 'aico_restore_test'
        try {
            { Restore-Backup -Config $cfg -Bundle $bundle -TargetDatabase 'aico_restore_test' -VaultTarget $vt -Confirm } | Should Throw
        }
        finally { Remove-ScratchDb $cfg 'aico_restore_test' }
    }
}

Describe 'Compare-TableCounts' {
    It 'names the table whose count differs' {
        $r = Compare-TableCounts -Expected @{ a = 1; b = 2; c = 3 } -Actual @{ a = 1; b = 5 }
        ($r | Sort-Object) -join ',' | Should Be 'b,c'
    }
    It 'returns nothing when equal' {
        @(Compare-TableCounts -Expected @{ a = 1 } -Actual @{ a = 1 }).Count | Should Be 0
    }
}

Describe 'Assert-BackupRestorable' {
    $cfg = New-TestConfig
    $bundle = New-Backup -Config $cfg

    It 'passes for a good bundle and drops the scratch database' {
        Assert-BackupRestorable -Config $cfg -Bundle $bundle
        $exists = Invoke-Compose $cfg @('exec', '-T', 'postgres', 'psql', '-U', $cfg.DbUser, '-d', 'postgres', '-Atc', "select 1 from pg_database where datname='aico_verify'")
        [bool]$exists | Should Be $false
    }
    It 'throws naming the table when a manifest count is tampered' {
        $c = Copy-Bundle $bundle
        $mfPath = Join-Path $c 'manifest.json'
        $m = Get-Content $mfPath -Raw | ConvertFrom-Json
        $first = @($m.tableCounts.PSObject.Properties)[0]
        $m.tableCounts.($first.Name) = [int64]$first.Value + 999
        $m | ConvertTo-Json -Depth 5 | Set-Content $mfPath -Encoding UTF8
        $msg = ''
        try { Assert-BackupRestorable -Config $cfg -Bundle $c } catch { $msg = $_.Exception.Message }
        $msg.Contains($first.Name) | Should Be $true
    }
}

Describe 'Review fixes' {
    It 'a failed backup leaves no bundle folder behind' {
        $cfg = New-TestConfig
        $cfg.DbName = 'no_such_database_xyz'
        { New-Backup -Config $cfg } | Should Throw
        @(Get-ChildItem $cfg.BackupRoot -Force -ErrorAction SilentlyContinue).Count | Should Be 0
    }
    It 'retention ignores folders that are not finished bundles' {
        $root = Join-Path ([IO.Path]::GetTempPath()) ("aico ret " + [guid]::NewGuid().ToString('N').Substring(0, 8))
        foreach ($n in '20200101-000000', '20200102-000000', 'notabundle', '.partial-20200105-000000') {
            New-Item -ItemType Directory -Path (Join-Path $root $n) -Force | Out-Null
        }
        Invoke-Retention -BackupRoot $root -Retain 1 -Keep ''
        Test-Path (Join-Path $root 'notabundle') | Should Be $true
        Test-Path (Join-Path $root '20200101-000000') | Should Be $false
        Test-Path (Join-Path $root '20200102-000000') | Should Be $true
    }
    It 'round-trips vault names with brackets and hidden files in subfolders' {
        $cfg = New-TestConfig
        $sub = Join-Path $cfg.VaultPath 'sub dir'
        New-Item -ItemType Directory -Path $sub | Out-Null
        Set-Content -LiteralPath (Join-Path $sub 'Plan [draft].md') 'x'
        $h = Join-Path $sub '.hidden.md'
        Set-Content $h 'y'; (Get-Item $h -Force).Attributes = 'Hidden'
        $b = New-Backup -Config $cfg
        $vt = Join-Path ([IO.Path]::GetTempPath()) ("aico vt " + [guid]::NewGuid().ToString('N').Substring(0, 8))
        Remove-ScratchDb $cfg 'aico_restore_test'
        try { Restore-Backup -Config $cfg -Bundle $b -TargetDatabase 'aico_restore_test' -VaultTarget $vt -Confirm }
        finally { Remove-ScratchDb $cfg 'aico_restore_test' }
        Test-Path -LiteralPath (Join-Path $vt 'sub dir\Plan [draft].md') | Should Be $true
        Test-Path -LiteralPath (Join-Path $vt 'sub dir\.hidden.md') | Should Be $true
    }
    It 'refuses unsafe target database names' {
        $cfg = New-TestConfig
        $b = New-Backup -Config $cfg
        foreach ($n in "aico_x`n", 'MyDb', '1abc', 'postgres', 'template1') {
            { Restore-Backup -Config $cfg -Bundle $b -TargetDatabase $n -VaultTarget 'C:\nonexistent-aico-vt' -Confirm } | Should Throw
        }
    }
    It 'Get-BackupConfig throws when DB settings are missing' {
        $old = $env:AICO_ENV_FILE
        $env:AICO_ENV_FILE = Join-Path ([IO.Path]::GetTempPath()) 'does-not-exist.env'
        try { { Get-BackupConfig } | Should Throw } finally { $env:AICO_ENV_FILE = $old }
    }
}
