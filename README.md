# Hermes Mobile

A native Android client for the Hermes Agent gateway. Pick up a conversation from Hermes Desktop, send messages or images from your phone, and follow responses as they stream. Hermes Mobile is a single-user, sideloaded app that connects over HTTPS and WSS to a compatible gateway.

## Screenshots

<p>
  <img src="docs/screenshots/home.png" alt="Home showing text and image drafts, including local recovery rows" width="190">
  <img src="docs/screenshots/chat.png" alt="Chat with a highlighted Find result and a saved draft in the composer" width="190">
  <img src="docs/screenshots/settings.png" alt="Full-screen Settings with Chats, Connection, Place visits and About tabs" width="190">
  <img src="docs/screenshots/automatic-stops.png" alt="Place visits settings showing an Automatic Stops capture failure and retry action" width="190">
</p>

From left to right, Home, Chat, Settings, and Automatic Stops recovery. Captured from the Expo Web preview at phone width using synthetic data. The [hands-free voice design gallery](docs/designs/handsfree-v2/DESIGN.md) illustrates Android voice states.

## Features

- **Sessions and chat** with Desktop handoff, pinned chats, streaming Markdown and code, images, approvals, clarifications, and controls to queue, steer or stop a turn. Chat can load earlier transcript pages when the gateway supplies them. Choose models and reasoning levels, save favourites, and inspect observed background tasks.
- **Search and recovery** with loaded-session search, exact-title lookup when the list reaches its limit, Find in loaded chat messages, and filters for drafts and work that needs attention. Text and image drafts and the outbox persist locally. Home surfaces saved work whose session falls outside the loaded list.
- **Android sharing** with a private, bounded share inbox. Choose a destination and review shared text or images before they become part of a draft.
- **Foreground voice** with transcript review or opt-in hands-free mode. The app transcribes completed recordings and can read matching replies aloud. Enable **Settings → Chats → Read typed replies aloud** for playback controls above the composer.
- **Notifications and Settings** with local alerts, background monitoring options, and optional PC-to-ntfy delivery. Full-screen Settings brings chat preferences, connection, Place visits, and diagnostics together. Android background notification delivery is best-effort.
- **Private Place Visits** with saved-place geofences and separately enabled Automatic Stops for a paired Home Dashboard. Settings shows capture and upload recovery independently. [Current status and handset acceptance](docs/STATUS.md)

## Develop and build

Requirements: Node 24+, npm and Python 3. From the repository root:

```powershell
npm ci
npm run typecheck
npm run test:host
```

Run `npm run web` to open the local interactive preview with synthetic data. For the complete offline test workflow, install Chromium with `npx playwright install chromium`, provision the Android toolchain, then run `npm run test:offline`. GitHub Actions runs the corresponding host, browser and Android jobs. [Verification guide](docs/verification.md#automated-checks-without-a-phone)

Android builds and native checks also need PowerShell 7, JDK 17 and the Android SDK. The Windows Preview command builds a standalone arm64 APK using a protected debug-format keystore and checks its certificate before replacing the previous APK. [Build command and signing inputs](docs/development.md#build-modes) · [Release records](docs/releases/README.md)

`npm run check:contract` compares against a separate local Hermes source checkout; it is not a clean-clone offline check. Live smoke tests require an explicitly configured gateway and credentials and can create or change test sessions. See [verification](docs/verification.md) before running them.

## Connect

Configure a compatible Hermes gateway with its authenticated Webapp listener and an HTTPS tailnet endpoint, for example `https://desktop.example-tailnet.ts.net:9120`. Set `HERMES_MOBILE_GATEWAY_URL` to your actual URL for the setup tools; set `HERMES_HOME` if your Hermes home is nonstandard. Follow [PC setup](PC_SETUP.md) and use `npm run setup:qr` to provision the phone. Never share the QR or token.

The deployment token grants powerful gateway access. Secure the gateway, tailnet and device, and keep credentials outside Git. Android SecureStore holds the connection credential; local SQLite drafts, history and outbox are not app-level encrypted. The PC must be awake and reachable.

## Documentation and contributions

Start with the [documentation index](docs/README.md) for architecture, decisions, protocol observations and verification. The [status page](docs/STATUS.md) records the latest verified install and open handset checks. [Notifications](NOTIFICATIONS.md) describes both delivery tiers.

Issues and pull requests are welcome at [nushydude/hermes-mobile-android](https://github.com/nushydude/hermes-mobile-android). Read the [contributor guide](CONTRIBUTING.md) for local checks and contribution expectations. Report vulnerabilities using the [security policy](SECURITY.md); never post credentials or private conversation data.

Licensed under the [MIT License](LICENSE), with retained [third-party notices](THIRD_PARTY_NOTICES.md). This is an independent project, not an official Nous Research app.
