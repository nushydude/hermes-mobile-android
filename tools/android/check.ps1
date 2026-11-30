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
        if (Test-Path -LiteralPath $androidRoot) {
            $preflight = 'const p = require("@expo/config-plugins").AndroidConfig.Paths; Promise.all([p.getAppBuildGradleAsync(process.cwd()), p.getProjectBuildGradleAsync(process.cwd()), p.getAndroidManifestAsync(process.cwd()), p.getMainApplicationAsync(process.cwd())]).catch(e => { console.error(e.message); process.exitCode = 1; });'
            & node -e $preflight
            if ($LASTEXITCODE -ne 0) { throw 'Existing Android project is incomplete; refusing to let Expo clear it. Inspect or move it before prebuilding.' }
        }
        # --no-install also prevents npx from fetching a missing Expo package.
        & npx --no-install expo prebuild --platform android --no-install --no-clean
        if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed. Install workspace dependencies first.' }
    } else {
        Write-Host 'Skipping prebuild; the existing generated Android project must match the current app configuration and dependencies.'
    }

    $wrapper = Join-Path $androidRoot $(if ($IsWindows) { 'gradlew.bat' } else { 'gradlew' })
    if (-not (Test-Path -LiteralPath $wrapper -PathType Leaf)) {
        throw 'Android Gradle wrapper not found. Run without -SkipPrebuild after installing workspace dependencies.'
    }

    $gradleArgs = @(
        ':hermes-connectivity:compileDebugKotlin',
        ':hermes-sharing:testDebugUnitTest',
        ':hermes-place-visits:testDebugUnitTest',
        ':hermes-place-visits:compileDebugAndroidTestKotlin',
        '--console=plain',
        '--no-daemon',
        '-Pkotlin.compiler.execution.strategy=in-process'
    )
    if ($Offline) { $gradleArgs += '--offline' }
    Push-Location $androidRoot
    try {
        & $wrapper @gradleArgs
        if ($LASTEXITCODE -ne 0) { throw 'Android verification failed.' }
        $checksPassed = $true
    } finally { Pop-Location }
} finally {
    Pop-Location
    $env:EXPO_OFFLINE = $previousExpoOffline
    if ($EmulatorSerial) {
        try {
            & (Join-Path $PSScriptRoot 'cleanup.ps1') -EmulatorSerial $EmulatorSerial
        } catch {
            if ($checksPassed) { throw }
            Write-Warning "Emulator cleanup also failed: $($_.Exception.Message)"
        }
    }
}
