# Preview or remove regenerable Hermes Mobile build caches and superseded APKs.
# Keeps .toolchain/, node_modules/, source files, and the newest release APK in .artifacts/.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$Apply
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$pkgPath = Join-Path $repository 'package.json'
if (-not (Test-Path -LiteralPath $pkgPath)) { throw 'Expected hermes-mobile root.' }
$pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
if ($pkg.name -ne 'hermes-mobile-workspace') { throw 'Expected hermes-mobile-workspace.' }

$cacheDirs = @(
    'app/android/app/build',
    'app/android/build',
    'app/android/.gradle',
    'app/modules/hermes-place-visits/android/build',
    'app/.expo',
    'dist',
    'coverage'
)

function Get-DirBytes([string]$Path) {
    [long]$sum = 0
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($Path)
    while ($pending.Count -gt 0) {
        $d = $pending.Pop()
        foreach ($entry in Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue) {
            if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            if ($entry.PSIsContainer) { $pending.Push($entry.FullName) }
            else { $sum += $entry.Length }
        }
    }
    return $sum
}

$targets = @()
foreach ($rel in $cacheDirs) {
    $full = [IO.Path]::GetFullPath((Join-Path $repository $rel))
    if (Test-Path -LiteralPath $full) {
        $targets += [pscustomobject]@{ Kind = 'Dir'; Path = $full; Bytes = (Get-DirBytes $full) }
    }
}

# In .artifacts/, keep only the newest versioned APK (hermes-mobile-*.apk excluding -preview/-development)
$artifactsDir = Join-Path $repository '.artifacts'
$keptApk = $null
if (Test-Path -LiteralPath $artifactsDir) {
    $allApks = @(Get-ChildItem -LiteralPath $artifactsDir -Filter '*.apk' -Recurse -File)
    $versioned = @($allApks | Where-Object { $_.Name -match '^hermes-mobile-\d+\.\d+\.\d+-\d+\.apk$' } | Sort-Object LastWriteTime -Descending)
    if ($versioned.Count -gt 0) {
        $keptApk = $versioned[0]
    } elseif ($allApks.Count -gt 0) {
        $keptApk = ($allApks | Sort-Object LastWriteTime -Descending)[0]
    }
    foreach ($apk in $allApks) {
        if ($null -ne $keptApk -and $apk.FullName -eq $keptApk.FullName) { continue }
        $targets += [pscustomobject]@{ Kind = 'File'; Path = $apk.FullName; Bytes = $apk.Length }
    }
}

if ($null -ne $keptApk) {
    Write-Host ("Keeping newest APK: {0} ({1:N1} MiB)" -f $keptApk.FullName, ($keptApk.Length / 1MB))
}
if ($targets.Count -eq 0) {
    Write-Host 'No regenerable caches or old APKs found.'
    return
}

[long]$totalBytes = ($targets | Measure-Object Bytes -Sum).Sum
foreach ($t in $targets) {
    Write-Host ('{0,8:N2} MiB  [{1}] {2}' -f ($t.Bytes / 1MB), $t.Kind, $t.Path)
}
Write-Host ('Eligible to reclaim: {0:N2} GiB (preserves .toolchain/, node_modules/, and newest APK).' -f ($totalBytes / 1GB))

if (-not $Apply) {
    Write-Host 'Preview only. Run again with -Apply after stopping Gradle/Metro/emulator.'
    return
}

foreach ($t in $targets) {
    if ($PSCmdlet.ShouldProcess($t.Path, "Remove $($t.Kind)")) {
        if ($t.Kind -eq 'Dir') {
            $longPath = if ($t.Path.StartsWith('\\?\')) { $t.Path } else { "\\?\$($t.Path)" }
            cmd /c rmdir /s /q "$longPath"
            if (Test-Path -LiteralPath $t.Path) { throw "Failed to remove: $($t.Path)" }
        } else {
            Remove-Item -LiteralPath $t.Path -Force
        }
        Write-Host "Removed: $($t.Path)"
    }
}
Write-Host ('Reclaimed approximately {0:N2} GiB.' -f ($totalBytes / 1GB))
