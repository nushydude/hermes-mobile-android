# PC setup and operations

This guide covers a Windows Hermes gateway and an Android phone. Replace the example origin with your own. For the original deployment and installation history, see the [setup journal](docs/history/PC_SETUP_HISTORY.md).

## Gateway and network

A compatible Hermes gateway needs an authenticated Webapp API listener, canonical session authority, and an HTTPS origin that supports WebSocket upgrades. On a tailnet, keep the backend listener on loopback and use Tailscale Serve for access from the phone. Set Hermes `webapp.public_url` to the actual Serve origin and configure a strong dashboard session token. For protocol compatibility checks, see [verification](docs/verification.md#explicit-live-gateway-checks).

Back up configuration before changes and preserve existing Serve mappings and services. Restarting the gateway interrupts active work, so arrange a maintenance window. Keep the PC awake and Tailscale connected on both devices. Keep the endpoint private to the tailnet.

## Provision the phone

**Open Tailscale on the phone and confirm it is connected.** Check this again after a phone restart. On first launch Hermes Mobile opens connection setup. To open it again later, go to **Settings → Connection → Connection setup**.

From this repository on the PC, run `npm run setup:qr` to show a QR in a private desktop window. The launcher uses `HERMES_MOBILE_GATEWAY_URL` when set. Otherwise it tries to read `webapp.public_url` from the configured Hermes home using the Hermes checkout's Windows Python environment. Set the origin explicitly if that environment is unavailable.

```powershell
$env:HERMES_MOBILE_GATEWAY_URL = 'https://desktop.example-tailnet.ts.net:9120' # replace this
# Optional when your Hermes home is elsewhere:
$env:HERMES_HOME = 'C:\path\to\hermes-home'
npm run setup:qr
```

The QR tool reads one literal `HERMES_DASHBOARD_SESSION_TOKEN` assignment from the Hermes home's `.env`. Its default home is `%LOCALAPPDATA%\hermes`, or `~/.hermes` when `LOCALAPPDATA` is unset. Run `pwsh -NoProfile -File tools/show-setup-qr.ps1 -CheckOnly` to check the local origin and token configuration without displaying a QR or contacting the gateway.

On the phone choose **Scan setup QR code** and allow camera access. The app shows the address in the code. Check that it is your PC and tap **Connect**. You can also enter the HTTPS origin and gateway token manually, then tap **Test connection**. Use an origin with no path beyond the root, user info, query or fragment. The app verifies bearer authentication and the canonical WebSocket connection before saving the origin and token in Android SecureStore.

The setup QR contains the reusable deployment token. The window clears when you press Enter or after two minutes. A copy remains usable until the token is rotated or revoked. Display it only to the intended phone and keep it out of screenshots, logs and commits. Home Dashboard uses a separate enrollment under **Settings → Place visits**. See [Place Visits](docs/adr/0013-private-place-visits.md).

## Troubleshoot a connection

1. Check **Tailscale → Connected** on the phone, then check that the PC is awake and connected to the same tailnet.
2. Confirm the gateway is running and its HTTPS Serve mapping reaches the authenticated listener. Use **Settings → Connection** to see the app's connection state. The app allows a short startup grace period before showing a persistent error.
3. If the app reports that the token was rejected, check the current deployment token and pair again. The setup form starts blank even when credentials are saved.

Preserve uncertain outbox entries while troubleshooting. Review the existing delivery state before sending again.

## Rotate a token or change gateways

Rotate the token when a phone is lost, or when a setup QR or the token may have been seen by others:

1. Run `node tools/pc-setup.mjs rotate`. It puts a new random token in place of the old one in the Hermes `.env`, keeps everything else there, and shows neither token. It changes nothing when the token is set more than once or is kept in another file.
2. Restart the gateway in a maintenance window. Until then the old token can still work.
3. Run `node tools/pc-setup.mjs verify`, with `HERMES_MOBILE_GATEWAY_URL` set. The gateway accepts one token, so when the new one works, the old one is rejected. If the new one is rejected after the restart, the old one is still valid: the program that starts the gateway, for example Hermes Desktop, had the old token and passed it on. Restart that program too.
4. Provision each phone again with `npm run setup:qr`. Home Dashboard's enrollment is separate and stays.

Keep credential-bearing backups private. Startup and rollback depend on your deployment. Record and restore only settings you changed.

Updating the token for the same origin keeps that origin's local data. To switch to a different origin, first resolve drafts and pending work. The app keeps its chat cache scoped to each origin. Use the original application ID and signing key when updating the APK in place to preserve provisioning and drafts. See [signing and update identity](docs/development.md#signing-and-update-identity) and [notification setup](NOTIFICATIONS.md).

## Ask Hermes Desktop for pairing

Install the [pairing skill](tools/hermes-skills/hermes-mobile-pairing/SKILL.md) as `skills/hermes-mobile-pairing/SKILL.md` under the Hermes home. Check that its launcher path matches your checkout. In a new Hermes Desktop conversation, ask **“Show my Hermes Mobile pairing QR.”** The skill opens the same private desktop window.
