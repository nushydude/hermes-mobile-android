# Current implementation and acceptance

Updated 9 December 2026, Australia/Sydney.

The latest built and validated local Preview is [0.3.17 (24)](releases/0.3.17.md) (built from committed `main` source; pending ADB installation). The owner previously reported [0.3.16 (23)](releases/0.3.16.md) installed. The last handset update with a verified hash is [0.3.14 (21)](releases/0.3.14.md), which is also published as the GitHub prerelease `v0.3.14`. See the [release index](releases/README.md) for each build's provenance and evidence.

## What the app supports

| Area | Current behaviour | Acceptance boundary |
| --- | --- | --- |
| Sessions | Shared Desktop/Android sessions, pin, rename, archive, delete and local filters. Home combines live and stored inventory, with up to 200 requested per scope. Exact-title lookup can find sessions beyond the loaded stored inventory. | Gateway handoff was exercised in the original [protocol smoke](../PROTOCOL_CONTRACT.md). The handset checklist covers current handoff and concurrent sessions. |
| Chat | Streamed Markdown/code, requests, queue/steer/stop, message actions, quotes and Find in loaded visible messages. Earlier transcript pages are available when the connected gateway supplies a cursor. Gateway-provided inline user images render in history. Legacy path-only attachments show an unavailable label. | [Verification](verification.md) covers transcript paging and rendering boundaries. Phone selection, scroll anchoring and large text need handset exercise. |
| Recovery | Cached chats, durable text/image drafts and outbox, retry and replay recovery. Home surfaces saved work outside the loaded inventory. Chat offers text copy while the session is unavailable. | Host and browser fixtures cover reconciliation and recovery UI. Physical network loss and VPN changes remain handset scenarios. |
| Models and tasks | Gateway model catalogue, provider-aware favourites, Hermes reasoning levels and supported conversation presets. Observed background tasks have scoped transcript, stop and notification controls. | The app displays gateway-reported effective reasoning. Task visibility is limited to children learned from subscribed parent events and restored from local observation. |
| Voice | Review-first and opt-in foreground hands-free capture, exact final-reply speech, and optional readback of typed replies with compact controls. Speech operations share one owner. | Audio, headset routing, room calibration, accessibility focus and interruption behaviour need Android runtime exercise. |
| Sharing | Incoming Android text/URL/image sharing with recipient selection, editable review and a bounded private inbox; outbound **Share destination…** from messages/selections with editable preview, format toggle (**Map link** / **Address text**), multi-location choice, **Copy**, and **Open in Maps**. | JVM tests cover incoming quota/provider work; host and browser suites cover outbound destination validation and review flows. Cold/warm intents, URI grants, and Tesla app destination compatibility need physical Android exercise. |
| Settings and alerts | Chats, Connection, Place visits and About tabs. Android local alerts and optional PC-to-ntfy notifications. | Phone-width browser coverage exercises Settings. Locked/closed-app delivery, action routing and Windows logon need end-to-end acceptance. |
| Place Visits | Opt-in named-place geofences and separately enabled Automatic Stops with capture and upload recovery. Both pair directly with Home Dashboard. | Android JVM tests and browser fixtures cover selected sync policies and UI states. Real arrival/exit, reboot, Doze, battery and end-to-end Dashboard acceptance remain [pilot work](plans/2026-11-27-place-visits.md). |

## Verification records

- [Release records](releases/README.md) record packaging, installation and build-specific checks.
- The [30 November source audit](audits/2026-11-30-source-audit.md) records host, browser and Android checks against its source baseline. [Verification](verification.md) explains how to reproduce each layer and what it covers.
- [Earlier audit remediation](audits/2026-11-17-remediation.md) and [protocol observations](../PROTOCOL_CONTRACT.md) retain dated findings and live evidence.

Use the [owner phone checklist](verification.md#owner-phone-checklist) to record device, build, scenario and result. Dedicated production signing and native duplex voice remain outside the current preview. See [signing](development.md#signing-and-update-identity) and the [duplex voice gate](plans/conversational-phase3-gate.md).
