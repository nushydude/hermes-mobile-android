param([string]$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'autostart-entry.ps1')
if ($notifyExisting -and $notifyExisting -ne $notifyCommand) { throw 'The notification autostart name is already used; nothing changed.' }
New-ItemProperty -LiteralPath $RunKey -Name $notifyRunName -Value $notifyCommand -PropertyType String -Force | Out-Null
Write-Output 'Enabled the notification server at this Windows user logon.'
