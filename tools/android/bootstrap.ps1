$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$toolchainRoot = Join-Path $workspaceRoot '.toolchain'
$downloadsRoot = Join-Path $toolchainRoot 'downloads'
New-Item -ItemType Directory -Path $downloadsRoot -Force | Out-Null

. (Join-Path $PSScriptRoot 'archive.ps1')

# Pinned, so that every new toolchain gets the same compiler. To update it, take the archive name and
# checksum from the release page of the same address: the checksum is in <archive>.sha256.txt.
$jdkName = 'jdk-17.0.21+9'
$jdkFile = 'OpenJDK17U-jdk_x64_windows_hotspot_17.0.21_9.zip'
$jdkSha256 = '98518ecf554465057ee5509462631deeee374bc368c12a411d225cd29381f84b'

# A complete JDK that is already there stays, whatever its version.
$jdkRoot = Join-Path $toolchainRoot 'java'
$jdks = @(Get-ChildItem -LiteralPath $jdkRoot -Directory -ErrorAction SilentlyContinue |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\javac.exe') })
if ($jdks.Count -eq 0) {
    $jdkArchive = Join-Path $downloadsRoot $jdkFile
    $jdkUri = "https://github.com/adoptium/temurin17-binaries/releases/download/$([uri]::EscapeDataString($jdkName))/$jdkFile"
    Get-VerifiedArchive $jdkUri $jdkArchive $jdkSha256
    New-Item -ItemType Directory -Path $jdkRoot -Force | Out-Null
    Expand-VerifiedArchive $jdkArchive $jdkName (Join-Path $jdkRoot $jdkName)
}

$commandToolsParent = Join-Path $toolchainRoot 'android-sdk\cmdline-tools'
$commandToolsRoot = Join-Path $commandToolsParent 'latest'
if (-not (Test-Path -LiteralPath (Join-Path $commandToolsRoot 'bin\sdkmanager.bat'))) {
    $androidArchive = Join-Path $downloadsRoot 'commandlinetools-win-15859902_latest.zip'
    Get-VerifiedArchive 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip' $androidArchive '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
    New-Item -ItemType Directory -Path $commandToolsParent -Force | Out-Null
    Expand-VerifiedArchive $androidArchive 'cmdline-tools' $commandToolsRoot
}

. (Join-Path $PSScriptRoot 'env.ps1')
& java -version
& sdkmanager --sdk_root="$env:ANDROID_HOME" --version
if ($LASTEXITCODE -ne 0) { throw 'sdkmanager did not start successfully' }
# SDK installation is authorized by PLAN.md. Accept its package licenses locally.
1..30 | ForEach-Object { 'y' } | & sdkmanager --sdk_root="$env:ANDROID_HOME" --licenses
if ($LASTEXITCODE -ne 0) { throw 'SDK license acceptance failed' }
& sdkmanager --sdk_root="$env:ANDROID_HOME" 'platform-tools'
if ($LASTEXITCODE -ne 0) { throw 'platform-tools install failed' }
& adb version
& adb devices -l
