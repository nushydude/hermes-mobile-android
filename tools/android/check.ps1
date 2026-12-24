param(
    [switch]$SkipPrebuild,
    [switch]$Offline,
    # Builds the shrunk arm64 release APK and checks its contents instead of running the JVM tests.
    [switch]$Release,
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

$modules = 'hermes-connectivity', 'hermes-sharing', 'hermes-mission-control', 'hermes-place-visits'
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
        if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed. See the message above.' }
    } else {
        & node (Join-Path $PSScriptRoot 'prebuild.mjs') check
        if ($LASTEXITCODE -ne 0) { throw 'Android project preflight failed.' }
    }

    $wrapper = Join-Path $androidRoot $(if ($IsWindows) { 'gradlew.bat' } else { 'gradlew' })
    if (-not (Test-Path -LiteralPath $wrapper -PathType Leaf)) {
        throw 'Android Gradle wrapper not found. Run without -SkipPrebuild after installing workspace dependencies.'
    }

    $gradleArgs = @(
        if ($Release) {
            ':app:assembleRelease'
            '-PreactNativeArchitectures=arm64-v8a'
            '-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g'
            '--max-workers=4'
        } else {
            $modules | ForEach-Object { ":${_}:testDebugUnitTest" }
        }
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
    } finally { Pop-Location }

    if ($Release) {
        $apk = Join-Path $androidRoot 'app/build/outputs/apk/release/app-release.apk'
        $buildTools = Get-ChildItem -LiteralPath (Join-Path ($env:ANDROID_HOME ?? $env:ANDROID_SDK_ROOT) 'build-tools') -Directory |
            Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } | Select-Object -Last 1
        if (-not $buildTools) { throw 'Android build tools not found.' }
        $dexRoot = Join-Path $workspaceRoot ".artifacts/release-check-$([guid]::NewGuid().ToString('N'))"
        New-Item -ItemType Directory -Path $dexRoot | Out-Null
        try {
            $archive = [IO.Compression.ZipFile]::OpenRead($apk)
            try {
                $archive.Entries | Where-Object { $_.FullName -match '^classes\d*\.dex$' } | ForEach-Object {
                    [IO.Compression.ZipFileExtensions]::ExtractToFile($_, (Join-Path $dexRoot $_.Name))
                }
            } finally { $archive.Dispose() }
            & node (Join-Path $PSScriptRoot 'release-check.mjs') $apk $dexRoot $buildTools.FullName
            if ($LASTEXITCODE -ne 0) { throw 'The release APK does not match the approved contents.' }
        } finally { Remove-Item -LiteralPath $dexRoot -Recurse }
    } else {
        foreach ($module in $modules) {
            $suites = @(Get-ChildItem -Path (Join-Path $appRoot "modules/$module/android/build/test-results/testDebugUnitTest/TEST-*.xml") |
                ForEach-Object { ([xml](Get-Content -LiteralPath $_.FullName -Raw)).testsuite })
            $tests = ($suites | Measure-Object -Property tests -Sum).Sum
            $skipped = ($suites | Measure-Object -Property skipped -Sum).Sum
            if (-not $tests) { throw "No test results found for $module." }
            Write-Output "${module}: $tests tests, $skipped skipped"
            $suites | ForEach-Object { Write-Output "  $($_.name.Split('.')[-1]): $($_.tests)" }
        }
    }
    $checksPassed = $true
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



