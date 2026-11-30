[CmdletBinding(DefaultParameterSetName = 'Gradle')]
param(
    [Parameter(ParameterSetName = 'Emulator', Mandatory)]
    [ValidatePattern('^emulator-[0-9]{4,5}$')][string]$EmulatorSerial
)
$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

if ($EmulatorSerial) {
    $adbName = if ($IsWindows) { 'adb.exe' } else { 'adb' }
    $sdkRoots = @((Join-Path $workspaceRoot '.toolchain/android-sdk'), $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT)
    $adb = $sdkRoots | Where-Object { $_ } | ForEach-Object {
        Join-Path $_ "platform-tools/$adbName"
    } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $adb) {
        $adb = (Get-Command $adbName -CommandType Application).Source
    }
    $localServer = @('-H', '127.0.0.1', '-P', '5037')
    $serialPattern = '^' + [regex]::Escape($EmulatorSerial) + '\s'
    $consolePort = [int]$EmulatorSerial.Substring('emulator-'.Length)
    if ($consolePort -lt 1 -or $consolePort -gt 65535) { throw 'Invalid emulator console port.' }
    function Test-EmulatorRunning {
        $devices = & $adb @localServer devices
        if ($LASTEXITCODE -ne 0) { throw 'Could not list devices on the local adb server.' }
        if ($devices -match $serialPattern) { return $true }

        # An emulator may still be shutting down after it disappears from adb.
        $client = [System.Net.Sockets.TcpClient]::new()
        try {
            $client.Connect([System.Net.IPAddress]::Loopback, $consolePort)
            return $true
        } catch [System.Net.Sockets.SocketException] {
            if ($_.Exception.SocketErrorCode -ne [System.Net.Sockets.SocketError]::ConnectionRefused) { throw }
            return $false
        } finally { $client.Dispose() }
    }
    if (Test-EmulatorRunning) {
        & $adb @localServer -s $EmulatorSerial emu kill
        if ($LASTEXITCODE -ne 0 -and (Test-EmulatorRunning)) { throw "Could not stop emulator $EmulatorSerial." }
        $wait = [System.Diagnostics.Stopwatch]::StartNew()
        while (Test-EmulatorRunning) {
            if ($wait.Elapsed.TotalSeconds -ge 15) { throw "Emulator $EmulatorSerial is still running after shutdown." }
            Start-Sleep -Milliseconds 250
        }
    }
    Write-Host "Verified shutdown of $EmulatorSerial."
    return
}

# The manual Gradle cleanup uses the repo-local user home. Gradle --stop
# also stops other daemons of the same version that share that user home.
$gradleHome = Join-Path $workspaceRoot '.toolchain/gradle'
if (-not (Test-Path -LiteralPath $gradleHome -PathType Container)) {
    throw 'No workspace-local Gradle home exists.'
}
$wrapper = Join-Path $workspaceRoot $(if ($IsWindows) { 'app/android/gradlew.bat' } else { 'app/android/gradlew' })
if (-not (Test-Path -LiteralPath $wrapper -PathType Leaf)) {
    throw 'Android Gradle wrapper not found.'
}
if ($IsWindows -and (Test-Path -LiteralPath (Join-Path $workspaceRoot '.toolchain/java') -PathType Container)) {
    . (Join-Path $PSScriptRoot 'env.ps1')
}
& $wrapper --gradle-user-home $gradleHome --stop
if ($LASTEXITCODE -ne 0) { throw 'Could not stop workspace Gradle daemons.' }
