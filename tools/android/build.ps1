param(
    [ValidateSet('Debug', 'Preview')][string]$Variant = 'Debug',
    [switch]$SkipPrebuild,
    [string]$PreviewKeystorePath,
    [string]$ExpectedPreviewSignerSha256
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')
$workspaceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$appRoot = Join-Path $workspaceRoot 'app'
$artifactRoot = Join-Path $workspaceRoot '.artifacts'
$previousPreviewKeystore = $env:HERMES_PREVIEW_KEYSTORE
if ($Variant -eq 'Preview') {
    if (-not $PreviewKeystorePath -or $ExpectedPreviewSignerSha256 -notmatch '^[0-9a-fA-F]{64}$') {
        throw 'Preview requires a protected keystore path and a 64-character expected signer SHA-256.'
    }
    $resolvedKeystore = & node -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' $PreviewKeystorePath
    if ($LASTEXITCODE -ne 0) { throw 'Preview keystore is unavailable.' }
    $resolvedWorkspace = & node -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' $workspaceRoot
    if ($LASTEXITCODE -ne 0) { throw 'Workspace path is unavailable.' }
    $resolvedWorkspace = $resolvedWorkspace.TrimEnd([IO.Path]::DirectorySeparatorChar)
    if ($resolvedKeystore.StartsWith($resolvedWorkspace + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Preview keystore must be outside the workspace.'
    }
    if (-not (Test-Path -LiteralPath $resolvedKeystore -PathType Leaf)) { throw 'Preview keystore is unavailable.' }
}
New-Item -ItemType Directory -Path $artifactRoot -Force | Out-Null
Push-Location $appRoot
try {
    if (-not $SkipPrebuild) {
        & node (Join-Path $PSScriptRoot 'prebuild.mjs') prebuild
        if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed' }
    } elseif (-not (Test-Path -LiteralPath (Join-Path $appRoot 'android/gradlew.bat'))) {
        throw 'No native project exists; build once without -SkipPrebuild first'
    } else {
        & node (Join-Path $PSScriptRoot 'prebuild.mjs') check
        if ($LASTEXITCODE -ne 0) { throw 'Android project preflight failed.' }
    }
    if ($Variant -eq 'Preview' -and -not (Select-String -LiteralPath (Join-Path $appRoot 'android/app/build.gradle') -SimpleMatch 'Hermes Mobile: protected preview signing' -Quiet)) {
        throw 'Generated Android project lacks protected Preview signing. Run prebuild before packaging.'
    }
    # Image-picker can globally block this permission even when expo-audio enables it.
    # Reject that generated project before producing an APK with unusable voice capture.
    $voiceManifest = [xml](Get-Content -LiteralPath (Join-Path $appRoot 'android/app/src/main/AndroidManifest.xml') -Raw)
    $voicePermission = @($voiceManifest.manifest.'uses-permission' | Where-Object {
        $_.GetAttribute('name', 'http://schemas.android.com/apk/res/android') -eq 'android.permission.RECORD_AUDIO'
    })
    if ($voicePermission.Count -eq 0 -or @($voicePermission | Where-Object {
        $_.GetAttribute('node', 'http://schemas.android.com/tools') -eq 'remove'
    }).Count -gt 0) {
        throw 'Voice recording permission is missing or blocked in the generated Android manifest.'
    }
    Push-Location (Join-Path $appRoot 'android')
    try {
        $buildTask = if ($Variant -eq 'Preview') { ':app:assembleRelease' } else { ':app:assembleDebug' }
        $env:HERMES_PREVIEW_KEYSTORE = if ($Variant -eq 'Preview') { $resolvedKeystore } else { $null }
        & .\gradlew.bat $buildTask '-PreactNativeArchitectures=arm64-v8a' '-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g' --console=plain --max-workers=4 --no-daemon '-Pkotlin.compiler.execution.strategy=in-process' *> (Join-Path $artifactRoot 'android-build.log')
        if ($LASTEXITCODE -ne 0) {
            Get-Content -LiteralPath (Join-Path $artifactRoot 'android-build.log') -Tail 70
            throw 'Android build failed; see .artifacts/android-build.log'
        }
        $sourceApk = if ($Variant -eq 'Preview') { 'app\build\outputs\apk\release\app-release.apk' } else { 'app\build\outputs\apk\debug\app-debug.apk' }
        $outputName = if ($Variant -eq 'Preview') { 'hermes-mobile-preview.apk' } else { 'hermes-mobile-development.apk' }
        $stagedApk = Join-Path $artifactRoot ("$outputName." + [guid]::NewGuid().ToString('N') + '.tmp')
        try {
            Copy-Item -LiteralPath $sourceApk -Destination $stagedApk
            if ($Variant -eq 'Preview') {
                $signer = Get-ChildItem -LiteralPath (Join-Path $env:ANDROID_HOME 'build-tools') -Directory |
                    Sort-Object Name -Descending |
                    ForEach-Object { Join-Path $_.FullName 'apksigner.bat' } |
                    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
                    Select-Object -First 1
                if (-not $signer) { throw 'Android apksigner is unavailable.' }
                $signerOutput = & $signer verify --verbose --print-certs $stagedApk 2>&1
                if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
                $digests = @($signerOutput | ForEach-Object {
                    if ($_ -match '^(?:Signer #\d+|V[0-9.]+ Signer):?\s+certificate SHA-256 digest:\s*([0-9a-fA-F:]+)\s*$') { $Matches[1].Replace(':', '') }
                })
                $counts = @($signerOutput | ForEach-Object {
                    if ($_ -match '^Number of signers:\s*(\d+)\s*$') { [int]$Matches[1] }
                })
                if ($counts.Count -ne 1 -or $counts[0] -ne 1 -or $digests.Count -eq 0 -or @($digests | Where-Object { $_ -ine $ExpectedPreviewSignerSha256 }).Count -gt 0) {
                    throw 'APK signer does not match the expected Preview certificate.'
                }
            }
            [System.IO.File]::Move($stagedApk, (Join-Path $artifactRoot $outputName), $true)
        } finally {
            if (Test-Path -LiteralPath $stagedApk) { Remove-Item -LiteralPath $stagedApk }
        }
        if (Test-Path -LiteralPath $stagedApk) { throw 'APK staging cleanup could not be verified.' }
        Write-Output "Built .artifacts/$outputName"
    } finally { Pop-Location }
} finally { Pop-Location; $env:HERMES_PREVIEW_KEYSTORE = $previousPreviewKeystore }
