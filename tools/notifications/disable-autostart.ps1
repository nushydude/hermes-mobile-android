param([string]$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'autostart-entry.ps1')
if (-not $notifyExisting) { Write-Output 'Notification autostart is already off.'; return }
if ($notifyExisting -ne $notifyCommand) { throw 'The notification autostart entry starts something else, such as another copy of this repository; nothing changed.' }
Remove-ItemProperty -LiteralPath $RunKey -Name $notifyRunName
Write-Output 'Disabled the notification server at Windows logon. A server that is running now was left alone.'
