# Start the private notification server and report success only when it is listening.
param(
    # The defaults are the private runtime of this checkout. Tests pass their own.
    [string]$Executable,
    [string]$Runtime,
    [int]$Port = 9130,
    [int]$ReadySeconds = 15
)
$ErrorActionPreference = 'Stop'
$notifyRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
if (-not $Executable) { $Executable = Join-Path $notifyRoot ('.toolchain/ntfy/' + (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'ntfy.json') | ConvertFrom-Json).executable) }
if (-not $Runtime) { $Runtime = Join-Path $notifyRoot '.artifacts/notifications' }
$notifyConfig = Join-Path $Runtime 'server.yml'
$notifyPid = Join-Path $Runtime 'server.pid'
$notifyErrors = Join-Path $Runtime 'server-stderr.log'
if (-not (Test-Path -LiteralPath $Executable)) { throw "The ntfy server is not installed at $Executable. Run install-ntfy.py." }
if (-not (Test-Path -LiteralPath $notifyConfig)) { throw 'Prepare the private notification runtime first.' }

function Get-NotifyOwner { @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue).OwningProcess }

if (Get-NotifyOwner) { throw "Port $Port is already occupied; no process was changed." }
# Nothing listens, so a PID left by an earlier server is out of date.
if (Test-Path -LiteralPath $notifyPid) { Remove-Item -LiteralPath $notifyPid }

$notifyProcess = Start-Process -FilePath $Executable -ArgumentList @('serve', '--config', ('"' + $notifyConfig + '"')) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $Runtime 'server-stdout.log') -RedirectStandardError $notifyErrors
$notifyReady = $false
try {
    $notifyDeadline = (Get-Date).AddSeconds($ReadySeconds)
    while (-not $notifyReady) {
        if ($notifyProcess.HasExited) { throw "The notification server stopped while starting. See $notifyErrors" }
        $notifyOwner = Get-NotifyOwner
        if ($notifyOwner -contains $notifyProcess.Id) {
            $notifyProcess.Id | Set-Content -LiteralPath $notifyPid
            $notifyReady = $true
        }
        elseif ($notifyOwner) { throw "Another program took port $Port while the notification server was starting. That program was not changed." }
        elseif ((Get-Date) -ge $notifyDeadline) { throw "The notification server did not listen on port $Port within $ReadySeconds seconds. See $notifyErrors" }
        else { Start-Sleep -Milliseconds 250 }
    }
}
finally {
    if (-not $notifyReady -and -not $notifyProcess.HasExited) { $notifyProcess.Kill() }
}
Write-Output 'The private loopback notification server is listening.'
