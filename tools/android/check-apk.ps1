# Checks a finished release APK against app/app.json and release-expectations.json, and prints the
# facts for its release record. It reads the APK and changes nothing.
param(
    [string]$ApkPath,
    # Another certificate than the Preview one in release-expectations.json.
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSignerSha256
)
$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not $ApkPath) { $ApkPath = Join-Path $workspaceRoot '.artifacts/hermes-mobile-preview.apk' }
if (-not (Test-Path -LiteralPath $ApkPath -PathType Leaf)) { throw "No APK at $ApkPath" }
$apk = (Resolve-Path -LiteralPath $ApkPath).ProviderPath

if ($IsWindows -and (Test-Path -LiteralPath (Join-Path $workspaceRoot '.toolchain/java')) -and
    (Test-Path -LiteralPath (Join-Path $workspaceRoot '.toolchain/android-sdk'))) {
    . (Join-Path $PSScriptRoot 'env.ps1')
}
$sdk = $env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT
if (-not $sdk) { throw 'Set ANDROID_HOME, or run tools/android/bootstrap.ps1 first.' }
$buildTools = Get-ChildItem -LiteralPath (Join-Path $sdk 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } | Select-Object -Last 1
if (-not $buildTools) { throw 'Android build tools not found.' }

$work = Join-Path $workspaceRoot ".artifacts/release-check-$([guid]::NewGuid().ToString('N'))"
$dexRoot = Join-Path $work 'dex'
New-Item -ItemType Directory -Path $dexRoot | Out-Null
try {
    $archive = [IO.Compression.ZipFile]::OpenRead($apk)
    try {
        $archive.Entries.FullName | Set-Content -LiteralPath (Join-Path $work 'files.txt')
        $archive.Entries | Where-Object { $_.FullName -match '^classes\d*\.dex$' } | ForEach-Object {
            [IO.Compression.ZipFileExtensions]::ExtractToFile($_, (Join-Path $dexRoot $_.Name))
        }
    } finally { $archive.Dispose() }
    # Not through apksigner.bat, which cannot take a path with a percent sign or an ampersand.
    $java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/java' } else { 'java' }
    $report = & $java -Xmx1024M -jar (Join-Path $buildTools.FullName 'lib/apksigner.jar') verify --verbose --print-certs $apk 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "The APK signature is not valid. $($report -join "`n")" }
    $report | Set-Content -LiteralPath (Join-Path $work 'signer.txt')
    & node (Join-Path $PSScriptRoot 'release-check.mjs') $apk $work $buildTools.FullName $ExpectedSignerSha256
    if ($LASTEXITCODE -ne 0) { throw 'The release APK does not match the approved contents.' }
} finally { Remove-Item -LiteralPath $work -Recurse }
