# Architecture

See [ADRs](adr/README.md) for accepted decisions, the [protocol package](../packages/hermes-protocol/README.md) for the current client contract, and [gateway observations](../PROTOCOL_CONTRACT.md) for dated live evidence.

## System boundary

Hermes Mobile is a native Expo/React Native app, not a WebView or a messaging adapter.
For example, it connects over Tailscale HTTPS/WSS to `desktop.example-tailnet.ts.net:9120`
(a placeholder; configure your own host). Tailscale Serve proxies
to the gateway's loopback listener at `127.0.0.1:9120`. The gateway is the session authority for
the single default profile, shared with Desktop. Browser sign-in is not the phone setup flow.

The separate PC notification hook publishes generic alerts to loopback ntfy on 9130, exposed to
the tailnet through HTTPS 9121. The ntfy Android client receives that path independently of Hermes
Mobile. Preserve any unrelated Serve mappings and avoid public Funnel.

## Components

| Component | Responsibility | Source |
| --- | --- | --- |
| Android app | Setup, Home, Chat, Settings and secure input | [App](../app/App.tsx), [screens](../app/src/screens) |
| Expo Web fixture | Shared Home, Chat and Settings views backed by synthetic in-memory data and platform stubs | [Web entry](../app/App.web.tsx), [fixture state](../app/src/state/index.web.ts) |
| AppManager singleton | Credentials, origin-scoped cache, drafts/outbox, session lifecycle and UI subscriptions | [state](../app/src/state/index.ts) |
| CanonicalClient | Ticket dial, authority/capability checks, RPC correlation, revisions/generations, replay and aliases | [client](../packages/hermes-protocol/src/client.ts) |
| Vendored contract | Hermes generated types/shared transport with provenance | [vendor](../packages/hermes-protocol/src/vendor/provenance.json) |
| Voice controller/correlation | Foreground capture state, durable submission identity and exact reply ownership | [controller](../app/src/components/voiceController.ts), [correlation](../app/src/components/voiceCorrelation.ts) |
| Playback owner | Bounded TTS sections, one-next-section prefetch and cancellation-safe resources | [playback](../app/src/components/voicePlayback.ts) |
| Notifications | Local display/dedup, safe action routing and optional foreground monitor | [adapter](../app/src/notifications.ts) |
| Native share inbox | Cold/warm Android intents, private copies, type/size checks and bounded provider I/O | [module](../app/modules/hermes-sharing/android/src/main/java/net/taild39a23/hermesmobile/sharing/HermesSharingModule.kt) |
| Android connectivity | Default-network VPN transport changes used as a reconnect hint for Tailscale origins; ping interval that fails WebSockets whose route died | [module](../app/modules/hermes-connectivity) |
| Android app lock | Android's own screen-lock question and a blank app switcher for the optional app lock. Every window of the app draws its own cover, Android's dialogs are hidden meanwhile, and the keys of a connected keyboard do not reach what is covered | [module](../app/modules/hermes-app-lock), [cover](../app/src/components/AppLockCover.tsx) |
| Android location | Saved-place geofence callbacks, Automatic Stops capture, Dashboard enrollment and sync | [module](../app/modules/hermes-place-visits) |
| Share chooser | Explicit recipient, review, image preparation and durable draft import | [chooser](../app/src/sharing/IncomingShareSheet.tsx) |
| PC notification plugin | Non-blocking, bounded best-effort generic ntfy publication | [hook](../tools/notifications/plugin/phone-notify/__init__.py) |

UI subscriptions use the module-level manager; changing screens does not deliberately disconnect
the canonical transport. Recently opened sessions remain subscribed, with idle-cache limits and
protection for running work, requests and recovery data.

## Authentication and transport

The origin/token are one versioned SecureStore credential pair. Each transport uses immutable
credentials; setup stages a candidate before switching. REST uses bearer auth. Each dial mints a
fresh short-lived, single-use WebSocket ticket and offers the canonical subprotocol. The client
requires `gateway.ready.session_authority` and uses runtime-described capabilities/create parameters.
A 401 stops automatic reconnecting until **Retry** or a new code; a 403 is retried every minute.

TLS validation remains enabled. The deployment token is never a log field, bundled constant or
committed artifact. The local setup QR contains the reusable deployment token. The launcher clears
the display after two minutes. A copy remains usable until the token is rotated or revoked. Home
Dashboard pairing uses a separate expiring enrollment code. Unsupported Desktop bridge
requests receive 4404; unknown methods receive -32601. Password, secret and code requests share one
prompt that names the chat and the command, variable or site. Overlapping requests wait in arrival
order, and a withdrawn one leaves the others in place. At most five wait; the app declines any others, so
that an agent cannot hold the app. **Show the chat**, **Later** and Back leave the request open and put a bar
with **Answer** above the screen. **Decline** sends the contract's empty value;
a lost connection or changed gateway fails the request instead. These rules are unrelated to new external account sign-in.

## Durable text delivery and recovery

1. Write the prompt, immutable submission ID and order to the local outbox before transmission.
2. Resume the canonical session before submit. A receipt means accepted/queued/started, not finished.
3. Retry ambiguous delivery with the same ID. Do not infer identity from matching message text.
4. Reconcile authoritative rows/receipts; retain unmatched saved text conservatively.
5. Reconnect with per-session sequence/epoch replay, then resume. Rebuild after a gap or changed epoch.
   A chat the gateway refuses is set aside with a retry; the others still connect and send.
6. Fence stale async work by endpoint, session, revision/generation and resource ownership.

Queued and unknown admissions have different controls. A started admission is not shown as queued.
Alias resolution preserves drafts, queued ordering, imported-share identity and image drafts without
stealing newer navigation. Images removed by a failed send are restored alongside newer edits.

## Inventory, history and images

Home merges live and stored session lists and overlays local work. Filters query the loaded inventory. When the gateway sends the stored list in pages of 200, Home loads the next page as you scroll, and a search also asks the gateway about all stored sessions. A list refresh reads only the first page and keeps the later ones; pulling down starts again. With an older gateway, connected exact-title lookup finds a stored session beyond the cap. Local recovery rows open saved drafts and failed work when a session is missing from the bounded inventory. Sending waits for an authoritative session match. A new chat has a temporary `creating:` ID until the gateway creates it. While it holds text or images it is saved and listed first on Home; if creation fails or is interrupted, it stays there until the owner retries or discards it.

Chat loads the newest transcript page first, with a page size of 50. The connected client uses the server cursor to load earlier messages. Find searches loaded visible messages. Desktop pinning is shared session metadata.

Sent user images render when transcript content contains supported inline image data. The bytes stay in memory only: the saved chat keeps a label in their place until the chat is loaded from the gateway again. Legacy attachment markers produce an unavailable placeholder while preserving the caption. Assistant tool images use the authenticated, session-scoped gateway file API.

Message text is untrusted, since an agent may repeat what it read. Images from other hosts load only
after a tap. A link opens at once only if its text names the same web host or mail address; otherwise
the app shows the full address first. Links of any other kind can be copied but not opened.

## Storage

- SecureStore: versioned gateway origin/token credential pair.
- Origin-scoped SQLite: session cache, text/image drafts, outbox, local saved text and recovery state. One main row holds what exists only on the phone. The chat list, the draft text and the large parts of each chat (messages, activity and snapshot) have rows of their own and are written only when they change ([ADR 0004](adr/0004-durable-delivery-and-recovery.md)).
- Preferences SQLite: local activity visibility, monitor mode, model favourites and saved prompts.
- Notification SQLite: bounded replay/display deduplication ledger.
- Task SQLite: bounded parent-scoped observations with an in-memory fallback.
- Native `noBackupFilesDir`: pending incoming shares and owned copies, excluded from automatic backup.
- Native Place Visits storage: backup-excluded databases and an encrypted Dashboard enrollment protected by Android Keystore.
- Cache: temporary capture/playback files, image previews and chats shared as a file; Android may evict these. When the app goes to the background, [temporaryFiles](../app/src/temporaryFiles.ts) deletes those older than an hour that no draft shows. Android's network code also keeps pictures and lists of the gateway here (`http-cache`, `image_cache`), and erasing a gateway deletes them.

Chat and location databases are app-private and unencrypted by application code. Each one is opened
with [SECURE_DELETE](../app/src/secureDelete.ts), so SQLite overwrites deleted rows. Gateway credentials use SecureStore. Origin scoping separates saved work across gateway endpoints. The gateway serves one profile.

Connection setup can erase a gateway: [gatewayErasure](../app/src/gatewayErasure.ts) ends the connection and then clears each of these stores for that origin. A new store that keeps data of a gateway belongs there too. The chat rows go last, because setup lists the gateways that still have some, so an interrupted erase can be repeated.

If the chat database cannot be opened, the start screen offers **Try again**. Settings open their own
database on first use and keep their defaults while it cannot be read. Each screen,
the share sheet, a password request and each chat row have an error boundary, so a rendering error
replaces only that part with a notice.

## Voice

Voice is foreground, half-duplex and continuity-first: capture -> gateway complete-file STT ->
ordinary durable text submission -> exactly matched reply -> gateway TTS -> playback ->
optional next capture. It does not use auxiliary `voice_turn` routing,
change selected settings, create a replacement session, or treat spoken assent as approval.

One native meter stream drives the timer and detector. Initial room calibration, sustained speech
and quiet duration determine the hands-free endpoint. Missing/stale readings, requests and connection
gaps pause it. Playback/capture do not intentionally overlap. Only natural completion of the current
automatic reply rearms listening.

By default only the final reply is spoken. With the trial **Start speaking early**,
[StreamedReply](../app/src/components/streamingTts.ts) decides which words of a running turn are certain,
[VoicePlayback](../app/src/components/voicePlayback.ts) keeps its program open for them, and the final
reply adds only what was not yet spoken. [ADR 0006](adr/0006-continuity-first-voice.md) lists
the limits.

Optional typed-reply speech uses the same exclusive foreground playback owner. A compact strip
above the composer controls playback of the exact reply to a local typed submission. Stopping
speech leaves the gateway turn running.

[screenAwake](../app/src/components/screenAwake.ts) keeps the screen on while voice works without a
touch, because Android would otherwise turn it off and stop the voice. A pause, an error or the end
of voice releases it.

## Android sharing

Intents create reviewable inbox items; they do not execute commands or submit prompts. The type, the
contents and the size of images, PDFs and text files are checked. Provider work has a 15-second whole-share deadline
and two bounded daemon workers. Timed-out workers cannot commit and clean late staging files.
Two non-returning providers can occupy both workers. Further shares with files can report busy until
a worker returns or the app process restarts. Other inbox and text work can continue.
Each waiting intent is saved on its own, so one that fails does not hide the others. The owner is told
about it once.
The inbox budgets 256 MiB, with image intake accounting for retained and staged files against a
240 MiB threshold. The remaining 16 MiB covers bounded text manifests and metadata. Image writes
also leave 64 MiB of device storage free. A limit rejection keeps previously saved items available
to open or discard.

The chooser retains the selected canonical destination, checks navigation/endpoint identity and
lets the owner edit text. It creates independent preview copies, uploads supported images, attaches
documents ([`attachFile`](../app/src/state/index.ts): an upload to the PC, then `file.attach` for the chat,
which returns the `@file:` reference for the draft), and checkpoints the combined draft before discarding the native source. Retry uses the import identity
to avoid appending twice. No automatic send. A freshly redelivered OS intent can still produce
another reviewable item; identical intentional shares are not collapsed by content.

## Recent chats outside the app

With **Show chat names** on, [launcherChats.ts](../app/src/sharing/launcherChats.ts) gives Android the
four chats that were used last. Android offers them on the app icon and as targets in its share sheet. A
chat that was chosen there comes with the share and is selected in the chooser, where the owner still
confirms it, because any app can send that field. When the setting goes off or the gateway changes, the
app takes the chats back and turns off those that the owner put on the home screen.

## Home screen widget

The app writes a small snapshot of its state, and the [widget](../app/modules/hermes-mission-control/android/src/main/java/net/taild39a23/hermesmobile/missioncontrol/HermesWidgetProvider.kt)
draws it. While Home knows a status it repeats it every five minutes, so a long quiet task stays
current. The widget names the time of the status. The app cannot say that it was stopped, so an alarm
that does not wake the phone draws the widget as **Last known** when the status is 15 minutes old.

## Private place visits

The Android Expo module owns opt-in geofencing, an app-private store excluded from Android
backup, and a bounded native sync queue. Android supplies dwell and exit callbacks. The module
keeps geofence centres locally and syncs place names, approximate intervals, and known gaps
directly to the paired Home Dashboard. Its Keystore-backed credential is separate from Hermes
pairing. The dashboard retains 90 days and exposes an owner-only Weekly Review query.
When Android stops only the app, its geofences keep working, so the next start keeps an open visit
open. Its end counts once Android has seen the phone at the place again, about five minutes later.
An exit before that ends the visit as unknown, because it can also mean the real exit was missed.
After a phone restart, an app update, lost permission or a registration error the visit ends as
unknown, with a gap. A force stop does the same on Android 15 and later. Older versions do not show
the app that it was force stopped, so there the open visit continues.

The commute brief uses the same dwell and exit callbacks and collects nothing more. The visit store
keeps the owner's choice for each place and decides whether an arrival or exit is a new one: a
repeated callback, a stay or absence of less than half an hour, an exit from an unconfirmed visit, and
the first half hour after the geofences were registered do not count. [CommuteBrief](../app/modules/hermes-mission-control/android/src/main/java/net/taild39a23/hermesmobile/missioncontrol/CommuteBrief.kt)
then shows the counts of the widget's snapshot in one local notification. It makes no request, and
says so when the counts are not current.

See [ADR 0013](adr/0013-private-place-visits.md) and the [wire contract](plans/place-visits-v1-contract.md).

Automatic Stops has separate opt-in, capture registration and upload status. With precise and
background location granted, Android supplies periodic readings. The app queues timestamped
coordinates for the paired Dashboard. A failed or late registration keeps consent and whatever was
registered before it. The upload worker asks Android again when capture is known to have stopped or
has been silent for an hour. It also repairs lost geofences, but only while Automatic Stops is on. A
certificate or host name failure holds uploads until an explicit retry. A connection lost during the
TLS handshake is tried again like any other network failure. A current-enrollment 401 requires
re-pairing. When recording or uploads stop and need the owner, Home shows one notice for each
problem, with **Open Place Visits** and **Dismiss**. It goes away when the problem does. See the
[integration handoff](plans/automatic-stops-dashboard-handoff.md) for the mobile wire contract and
staged Dashboard work.

## Notification delivery

The local tier needs a live process and socket. Subscribed sessions (the eight most recent) alert from
live events. For other running sessions, `notifications.ts` asks for pending approvals every two
minutes while the app is open or the monitor runs: one `session.list` and at most 12
`approval.pending` requests, continuing with the next sessions each time. Both sources are
assumed to use the same request ID, so that one request alerts once. Visible-chat alerts are
suppressed. An approval alert can open the chat or deny the request, never approve it. A denial
first revalidates the origin, request, generation and offered choices. A password, secret or code
request alerts once while the app is in the background; the alert names only the chat and clears when
the request ends.
The optional remoteMessaging service helps connectivity but is not a delivery guarantee.

The PC/ntfy tier is independent and best-effort. It uses generic messages/session links, not reply
previews, and has filtering/deduplication/worker limitations. The two tiers may overlap. See
[notification operations](../NOTIFICATIONS.md) and [acceptance](verification.md).

## Conversation presets and observed tasks

Conversation presets apply explicit per-session choices through gateway mutations. Observed tasks
come from events on subscribed parent sessions, with bounded local storage. Child reads and stops
retain the parent scope. Speech, child task and parent turn each have separate stop controls.
See [ADR 0012](adr/0012-shared-conversation-controls-and-observed-tasks.md).
