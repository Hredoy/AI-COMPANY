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
