# Preview or remove regenerable Hermes Mobile build caches and superseded APKs.
# Keeps .toolchain/, installed packages, unversioned aliases, nested evidence, and the highest versioned APK in .artifacts/.
# Gradle builds the Android part of each package inside node_modules/, so its output there is removed too.
# The output of the Gradle plugins in there stays: it is about 2 MB.
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$Apply,
    [string]$RepositoryRoot = (Join-Path $PSScriptRoot '..')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($RepositoryRoot) -or -not (Test-Path -LiteralPath $RepositoryRoot)) {
    throw "Expected existing hermes-mobile root: $RepositoryRoot"
}

$repository = [IO.Path]::GetFullPath($RepositoryRoot).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$pkgPath = Join-Path $repository 'package.json'
if (-not (Test-Path -LiteralPath $pkgPath)) { throw 'Expected hermes-mobile root.' }
$pkg = Get-Content -LiteralPath $pkgPath -Raw | ConvertFrom-Json
if ($pkg.name -ne 'hermes-mobile-workspace') { throw 'Expected hermes-mobile-workspace.' }

$pathComparison = if ([IO.Path]::DirectorySeparatorChar -eq '\') {
    [System.StringComparison]::OrdinalIgnoreCase
} else {
    [System.StringComparison]::Ordinal
}

function Assert-ContainedPath {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Root
    )
    $fullRoot = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
    $fullPath = [IO.Path]::GetFullPath($Path)
    $rootPrefix = $fullRoot + [IO.Path]::DirectorySeparatorChar
    if (-not $fullPath.StartsWith($rootPrefix, $pathComparison)) {
        throw "Refusing path outside repository root ($fullRoot): $fullPath"
    }
    return $fullPath
}

function Test-HasReparsePoint {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Root
    )
    $fullRoot = [IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
    $fullPath = Assert-ContainedPath -Path $Path -Root $fullRoot
    $relative = $fullPath.Substring($fullRoot.Length).TrimStart([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
    $current = $fullRoot
    foreach ($segment in ($relative -split '[/\\]+')) {
        if ([string]::IsNullOrEmpty($segment)) { continue }
        $current = Join-Path $current $segment
        $item = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
        if ($null -ne $item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            return $true
        }
    }
    return $false
}

$cacheDirs = @(
    'app/android/app/build',
    'app/android/app/.cxx',
    'app/android/build',
    'app/android/.gradle',
    'app/android/.kotlin',
    'app/.expo',
    'dist',
    'coverage'
)

# Gradle writes build/ and .cxx/ beside the build file of each Android library it compiles.
# Linked packages are left out: this workspace's own code is listed from app/.
function Get-ChildFolderNames([string]$RelativePath) {
    $folder = Join-Path $repository $RelativePath
    if (-not (Test-Path -LiteralPath $folder -PathType Container)) { return }
    if (Test-HasReparsePoint -Path $folder -Root $repository) { return }
    Get-ChildItem -LiteralPath $folder -Directory -Force |
        Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } |
        ForEach-Object { "$RelativePath/$($_.Name)" }
}

$libraries = @(Get-ChildFolderNames 'app/modules')
foreach ($package in @(Get-ChildFolderNames 'node_modules')) {
    if ($package -like 'node_modules/@*') { $libraries += @(Get-ChildFolderNames $package) }
    else { $libraries += $package }
}
foreach ($library in $libraries) {
    $hasBuildFile = @('build.gradle', 'build.gradle.kts') | Where-Object {
        Test-Path -LiteralPath (Join-Path $repository "$library/android/$_") -PathType Leaf
    }
    if ($hasBuildFile) { $cacheDirs += "$library/android/build", "$library/android/.cxx" }
}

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
    $full = Assert-ContainedPath -Path (Join-Path $repository $rel) -Root $repository
    if (Test-Path -LiteralPath $full) {
        if (Test-HasReparsePoint -Path $full -Root $repository) {
            Write-Host "Skipping reparse point: $full"
            continue
        }
        $item = Get-Item -LiteralPath $full -Force
        if (-not $item.PSIsContainer) { continue }
        $targets += [pscustomobject]@{ Kind = 'Dir'; Path = $full; Bytes = (Get-DirBytes $full) }
    }
}

# In .artifacts/, inspect ONLY direct children and select ONLY strictly versioned APKs
# (hermes-mobile-<major>.<minor>.<patch>-<versionCode>.apk). Unversioned aliases
# (hermes-mobile-preview.apk, hermes-mobile-development.apk) and nested directories are never touched.
$versionedApkRegex = '^hermes-mobile-(\d+)\.(\d+)\.(\d+)-(\d+)\.apk$'
$artifactsDir = Assert-ContainedPath -Path (Join-Path $repository '.artifacts') -Root $repository
$keptApk = $null
if (Test-Path -LiteralPath $artifactsDir) {
    if (Test-HasReparsePoint -Path $artifactsDir -Root $repository) {
        Write-Host "Skipping reparse point: $artifactsDir"
    } else {
        $artifactsItem = Get-Item -LiteralPath $artifactsDir -Force
        if ($artifactsItem.PSIsContainer) {
            $versioned = @()
            foreach ($entry in Get-ChildItem -LiteralPath $artifactsDir -Force) {
                if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                    if ($entry.Name -like '*.apk') {
                        Write-Host "Skipping reparse point: $($entry.FullName)"
                    }
                    continue
                }
                if ($entry.PSIsContainer) { continue }
                if ($entry.Name -match $versionedApkRegex) {
                    $fullApk = Assert-ContainedPath -Path $entry.FullName -Root $repository
                    $versioned += [pscustomobject]@{
                        File        = $entry
                        FullName    = $fullApk
                        Bytes       = $entry.Length
                        Major       = [long]$Matches[1]
                        Minor       = [long]$Matches[2]
                        Patch       = [long]$Matches[3]
                        VersionCode = [long]$Matches[4]
                    }
                }
            }

            $sortedVersioned = @($versioned | Sort-Object -Property `
                @{ Expression = 'Major'; Descending = $true }, `
                @{ Expression = 'Minor'; Descending = $true }, `
                @{ Expression = 'Patch'; Descending = $true }, `
                @{ Expression = 'VersionCode'; Descending = $true }, `
                @{ Expression = { $_.File.LastWriteTimeUtc }; Descending = $true })

            if ($sortedVersioned.Count -gt 0) {
                $keptApk = $sortedVersioned[0]
                for ($i = 1; $i -lt $sortedVersioned.Count; $i++) {
                    $targets += [pscustomobject]@{
                        Kind  = 'File'
                        Path  = $sortedVersioned[$i].FullName
                        Bytes = $sortedVersioned[$i].Bytes
                    }
                }
            }
        }
    }
}

if ($null -ne $keptApk) {
    Write-Host ("Keeping newest versioned APK: {0} ({1:N1} MiB)" -f $keptApk.FullName, ($keptApk.Bytes / 1MB))
}
if ($targets.Count -eq 0) {
    Write-Host 'No regenerable caches or old APKs found.'
    return
}

[long]$totalBytes = ($targets | Measure-Object Bytes -Sum).Sum
foreach ($t in $targets) {
    Write-Host ('{0,8:N2} MiB  [{1}] {2}' -f ($t.Bytes / 1MB), $t.Kind, $t.Path)
}
Write-Host ('Eligible to reclaim: {0:N2} GiB (preserves .toolchain/, installed packages, aliases, and newest versioned APK).' -f ($totalBytes / 1GB))

if (-not $Apply) {
    Write-Host 'Preview only. Run again with -Apply after stopping Gradle/Metro/emulator.'
    return
}

foreach ($t in $targets) {
    $safeTarget = Assert-ContainedPath -Path $t.Path -Root $repository
    if (Test-HasReparsePoint -Path $safeTarget -Root $repository) {
        throw "Refusing to delete reparse point: $safeTarget"
    }
    $targetItem = Get-Item -LiteralPath $safeTarget -Force
    if ($t.Kind -eq 'Dir' -and -not $targetItem.PSIsContainer) {
        throw "Refusing to delete non-directory target as Dir: $safeTarget"
    }
    if ($t.Kind -eq 'File' -and $targetItem.PSIsContainer) {
        throw "Refusing to delete directory target as File: $safeTarget"
    }

    if ($PSCmdlet.ShouldProcess($safeTarget, "Remove $($t.Kind)")) {
        if ($t.Kind -eq 'Dir') {
            if ([IO.Path]::DirectorySeparatorChar -eq '\') {
                $longPath = if ($safeTarget.StartsWith('\\?\')) { $safeTarget } else { "\\?\$safeTarget" }
                cmd /c rmdir /s /q "$longPath"
            } else {
                Remove-Item -LiteralPath $safeTarget -Recurse -Force
            }
            if (Test-Path -LiteralPath $safeTarget) { throw "Failed to remove: $safeTarget" }
        } else {
            Remove-Item -LiteralPath $safeTarget -Force
            if (Test-Path -LiteralPath $safeTarget) { throw "Failed to remove: $safeTarget" }
        }
        Write-Host "Removed: $safeTarget"
    }
}
Write-Host ('Reclaimed approximately {0:N2} GiB.' -f ($totalBytes / 1GB))
