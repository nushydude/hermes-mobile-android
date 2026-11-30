---
name: hermes-mobile-pairing
description: Show the owner's private Hermes Mobile pairing QR in a local Windows window or help reconnect the phone over Tailscale.
---

# Hermes Mobile pairing

Use from Hermes Desktop for the owner's pairing or reconnection request. For an explicit QR
request, open the private window using the Windows launcher.

```powershell
$pairingRepo = Join-Path $env:USERPROFILE 'Projects\hermes-mobile'
& (Join-Path $pairingRepo 'tools\show-setup-qr.ps1')
```

Tell the owner to confirm Tailscale is connected on the phone before choosing **Scan setup QR
code** in Hermes Mobile. Keep the PC awake and connected. For reconnect issues, start with
Tailscale, especially after a reboot. The setup form starts blank even with saved credentials.

The window clears on Enter or after two minutes. Rerun the launcher to redisplay it.
A copy remains usable until the token is rotated or revoked.

Report only launcher success or a sanitized error. Keep the QR and token out of captured
terminals, screenshots, chat, files and logs. Use the PowerShell launcher. Leave credentials,
services, profiles, MCP, Tailscale settings and app data unchanged.

If setup fails, invoke the same launcher with `-CheckOnly` to validate local origin and token
configuration without showing a QR or contacting the gateway. Confirm the checkout and HTTPS
origin with the owner if needed. Keep `.env` and `config.yaml` private.
