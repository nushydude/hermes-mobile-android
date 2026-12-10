param(
    [switch]$SkipPrebuild,
    [switch]$Offline,
    [ValidatePattern('^emulator-[0-9]{4,5}$')][string]$EmulatorSerial
)
$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$appRoot = Join-Path $workspaceRoot 'app'
$androidRoot = Join-Path $appRoot 'android'

# The local Windows toolchain is optional; CI and other hosts can use their own
# JAVA_HOME and ANDROID_HOME / ANDROID_SDK_ROOT installations.
$localJava = Join-Path $workspaceRoot '.toolchain/java'
$localSdk = Join-Path $workspaceRoot '.toolchain/android-sdk'

$previousExpoOffline = $env:EXPO_OFFLINE
$previousPreviewKeystore = $env:HERMES_PREVIEW_KEYSTORE
$checksPassed = $false
if ($Offline) { $env:EXPO_OFFLINE = '1' }
Push-Location $appRoot
try {
    if ($IsWindows -and (Test-Path -LiteralPath $localJava) -and (Test-Path -LiteralPath $localSdk)) {
        . (Join-Path $PSScriptRoot 'env.ps1')
    }
    if (-not $SkipPrebuild) {
        # Expo clears a malformed native directory automatically in noninteractive
        # sessions. Ask its own path resolvers first and fail instead of deleting it.
        & node (Join-Path $PSScriptRoot 'prebuild.mjs') prebuild
        if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed. Install workspace dependencies first.' }
    } else {
        & node (Join-Path $PSScriptRoot 'prebuild.mjs') check
        if ($LASTEXITCODE -ne 0) { throw 'Android project preflight failed.' }
        Write-Host 'Skipping prebuild; the existing generated Android project must match the current app configuration and dependencies.'
    }

    $wrapper = Join-Path $androidRoot $(if ($IsWindows) { 'gradlew.bat' } else { 'gradlew' })
    if (-not (Test-Path -LiteralPath $wrapper -PathType Leaf)) {
        throw 'Android Gradle wrapper not found. Run without -SkipPrebuild after installing workspace dependencies.'
    }

    $gradleArgs = @(
        ':hermes-connectivity:compileDebugKotlin',
        ':hermes-sharing:testDebugUnitTest',
        ':hermes-mission-control:testDebugUnitTest',
        ':hermes-place-visits:testDebugUnitTest',
        ':hermes-place-visits:compileDebugAndroidTestKotlin',
        '--console=plain',
        '--no-daemon',
        '-Pkotlin.compiler.execution.strategy=in-process'
    )
    if ($Offline) { $gradleArgs += '--offline' }
    Push-Location $androidRoot
    try {
        $env:HERMES_PREVIEW_KEYSTORE = $null
        & $wrapper @gradleArgs
        if ($LASTEXITCODE -ne 0) { throw 'Android verification failed.' }
        $checksPassed = $true
    } finally { Pop-Location }
} finally {
    Pop-Location
    $env:EXPO_OFFLINE = $previousExpoOffline
    $env:HERMES_PREVIEW_KEYSTORE = $previousPreviewKeystore
    if ($EmulatorSerial) {
        try {
            & (Join-Path $PSScriptRoot 'cleanup.ps1') -EmulatorSerial $EmulatorSerial
        } catch {
            if ($checksPassed) { throw }
            Write-Warning "Emulator cleanup also failed: $($_.Exception.Message)"
        }
    }
}



