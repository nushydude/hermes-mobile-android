# Notifications

Hermes Mobile can show alerts from its own gateway connection and receive optional PC alerts through ntfy. Both paths are best-effort. See [current acceptance](docs/STATUS.md) and the [phone checklist](docs/verification.md#owner-phone-checklist).

## In-app notifications

In **Settings → Connection → Notifications**, tap **Enable notifications** when offered. **Manage notifications** opens Android's settings for the app. Choose a **Background monitor** mode in the same tab.

- **Off** leaves the foreground connection monitor disabled.
- **While running** starts the monitor while Hermes Mobile is visible and a subscribed chat has a running turn or pending request. It stops after three idle minutes.
- **Always** starts the monitor while the configured app is visible and keeps it active in the background while Android allows it.

Subscribed chats get completion, interruption, failure, approval and clarification alerts when their conversation is out of view. An observed child task reaching a terminal state uses a generic **Background task update**. A completion or clarification can show a bounded reply or question preview. Approval alerts exclude the command, so they cannot approve it. **Review** opens the chat at the request, and **Deny** appears when the gateway offers it. The app revalidates the active gateway, session, request and generation before denying. A password, secret or code request alerts once if the app is in the background, or goes there before you answer. That alert names only the chat, has no buttons and clears when the request is answered or withdrawn. Settled requests clear on a corresponding event or snapshot reconciliation.

The activity channel is **Hermes updates**. The ongoing service notification uses **Connection monitor** and Android's `remoteMessaging` foreground-service type. Check Android channel settings and the watch companion for sound, lock-screen visibility and wearable routing. [Android foreground-service types](https://developer.android.com/develop/background-work/services/fgs/service-types#remote-messaging)

## Optional PC-to-ntfy path

A Hermes user hook can publish generic alerts and session deep links to a private tailnet ntfy server. Hermes Mobile includes an embedded tailnet-only ntfy listener so you can receive these alerts directly inside Hermes Mobile with no separate ntfy Android app (using the separate ntfy Android app remains optional). Run the following setup from the repository root on Windows.

1. Place the ntfy executable used by the helper scripts at `.toolchain/ntfy/ntfy_2.38.0_windows_amd64/ntfy.exe`. Set `HERMES_MOBILE_NTFY_URL` to your private HTTPS ntfy origin and run `python tools/notifications/prepare-runtime.py`. The helper prepares the server, hook and phone subscription configs under `.artifacts/notifications/` and reuses that directory's existing private provisioning state.
2. Run `pwsh -NoProfile -File tools/notifications/start-ntfy.ps1` to start the server on `127.0.0.1:9130`. The launcher records its PID in `.artifacts/notifications/server.pid` and leaves an existing listener alone. Point a dedicated private HTTPS Serve mapping at that listener. Preserve any existing mappings. To register this server for Windows user logon, run `pwsh -NoProfile -File tools/notifications/enable-autostart.ps1`.
3. Install `tools/notifications/plugin/phone-notify/` as a Hermes user plugin under `plugins/phone-notify/` in the Hermes home. The home defaults to `%LOCALAPPDATA%\hermes`, or `~/.hermes` when `LOCALAPPDATA` is unset. Point the gateway process's `HERMES_MOBILE_NOTIFY_CONFIG` at the generated `plugin-config.json` with an absolute path, or copy the file securely beside the installed plugin as `config.json`. Enable `phone-notify` for the active Hermes profile. The recorded installation hot-reloaded it using `hermes plugins enable phone-notify`. Check the actual reload outcome before arranging any restart.
4. With the same `HERMES_MOBILE_NTFY_URL` set, run `pwsh -NoProfile -File tools/notifications/show-subscription-qr.ps1`. In Hermes Mobile, open **Settings → Connection → PC alerts (ntfy)** and scan the owner-visible QR code (or paste the private `ntfy://` / `https://` `*.ts.net` subscription URL). Set **Background monitor** to **Always** so Hermes Mobile can keep the listener connected while in the background, keep Tailscale connected, and grant notification permission if Android asks. (Alternatively, you can still scan the same QR code in the separate ntfy Android app.)

Keep the runtime files, publisher token and subscription URL private. The generated server config denies access by default and grants anonymous reads on the generated unguessable topic. Anyone with the topic and network access can read those alerts. The deep link discloses the session ID to the ntfy server and client.

Safe Hermes workers suppress hooks. Some automatic turns have no usable origin marker. Delivery and deduplication depend on bounded in-memory state, worker lifetime, and Android background limits (without Firebase/FCM, Android can still stop a force-killed app). Hermes Mobile stores the subscription URL in `expo-secure-store`, suppresses duplicate alerts for the currently visible chat or recently delivered live gateway alerts, and cancels notifications on `message_clear`. Verify background delivery and request resolution on your own devices. [Hook contract and observed results](tools/notifications/HOOK_CONTRACT.md)

To disable this path, tap **Disconnect** in **Settings → Connection → PC alerts (ntfy)** (or unsubscribe in the separate ntfy app if used), disable the user plugin, and remove any logon entry and Serve mapping created for it. To stop the server started by the helper, check that the recorded PID still owns the loopback listener and belongs to the ntfy executable before stopping that process. Verify that the listener closed and preserve unrelated services and credentials.

## Release startup compatibility

Preserve the Expo build-properties R8 rule in `app/app.json` that keeps generated Room database constructors. It fixes the AndroidX Startup crash seen in an earlier APK. [App configuration](app/app.json)
