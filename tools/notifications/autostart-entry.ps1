# The Windows logon entry for the notification server of this checkout. Dot-source this file.
$notifyRunName = 'HermesMobileNtfy'
$notifyCommand = '"' + (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') + '" -NoProfile -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'start-ntfy.ps1') + '"'
$notifyExisting = (Get-ItemProperty -LiteralPath $RunKey -Name $notifyRunName -ErrorAction SilentlyContinue).$notifyRunName
