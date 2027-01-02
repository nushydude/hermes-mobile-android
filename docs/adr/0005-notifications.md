# ADR 0005: Local alerts plus best-effort PC notifications

- **Status:** Accepted
- **Decision date:** 16 November 2026; refined 17 November, 10 December and 24 December 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

The owner wants completion and attention alerts while using a phone. The app only receives live
events for subscribed sessions while its connection and process are alive. Android may stop a
background process, and the PC can produce work from Desktop without the phone viewing that session.

## Decision

Use Notifee local notifications for subscribed sessions and an optional foreground connection
monitor. Suppress alerts for the currently visible chat. Show session-titled completion previews and
distinct failure, approval and clarification states; do not put reasoning, approval commands or raw
errors into those previews. Approval alerts can open the chat or deny, but not approve (refined
24 December 2026, below). A denial is revalidated against the current gateway origin, prompt and
generation.

Provide a separate tailnet-only ntfy service and Hermes user hook for generic alerts and session
links when the app is closed. The two paths are independent. The PC hook uses a bounded best-effort
queue and does not include prompt or reply content. An external account, including Firebase, requires
the owner's separate choice.

[ADR 0014](0014-notification-library.md) proposes a replacement for Notifee, which is archived.

## Alternatives

A local-only foreground connection cannot guarantee delivery while the app is closed or killed.
Firebase would introduce a new external account and was not selected. Running a hook does not itself
establish delivery from every Hermes worker or reliable filtering of all automatic turns.

## Consequences

The ntfy tier uses a separate Android app and tailnet service, and overlapping tiers can duplicate
alerts. Safe workers suppress the inspected hook path; process exit, bounded queues and Android
background limits make delivery best effort. Notification sound, watch and lock-screen visibility
also depend on Android and owner settings. Local notification previews may expose reply text according
to those settings; the ntfy alert remains generic.

The local path also reports explicitly observed child-task completions with generic copy. The
observed task scope is recorded in [ADR 0012](0012-shared-conversation-controls-and-observed-tasks.md).

## Refinement (10 December 2026)

Hermes Mobile now embeds a lightweight tailnet-only (`*.ts.net`) ntfy WebSocket subscriber directly
in the app (`app/src/ntfyCore.ts`, `app/src/ntfyClient.ts`, and **Settings → Connection → PC alerts
(ntfy)**), removing the need to install a separate ntfy Android app while preserving the
zero-external-account, tailnet-only model. Subscription URLs are stored in `expo-secure-store`,
replays are deduplicated against seen IDs, open foreground sessions, and recently delivered live
gateway alerts, and `message_clear` frames cancel pending alerts by `sequence_id`. Background
delivery relies on Hermes Mobile's `Connection monitor` foreground service set to **Always**; the
separate ntfy Android app remains optional.

Since 24 December 2026 the app pings each open WebSocket every 60 seconds from native code. If the
previous ping got no answer, the socket fails and the listener reconnects from the last delivered
alert, so a route that died without closing the socket is noticed within two minutes while Android
lets the app run. The check is native because an ntfy WebSocket carries only ping frames between
alerts, and React Native does not pass those to JavaScript. The listener also reconnects when
Tailscale comes back or changes its network. Settings shows how long it has been connected or
without a connection. Delivery remains best-effort.

## Refinement (24 December 2026)

Approval alerts first offered **Allow once** and **Deny**. The preview leaves out the command, so
**Allow once** approved something the owner had not seen, and could do so from the lock screen if
Android shows notification content there. The owner chose to replace it with **Review**, which opens
the chat at the request. **Deny** stays because it fails safe. It can still be used without opening
the app.

The app has no code path that approves from an alert. An **Allow once** button left on an alert from
an older version sends nothing and asks the owner to open the app. The alternative, keeping **Allow
once** behind a setting that is off by default, was not selected.

Password, secret and code requests raise one urgent alert while the app is in the background. It names
the chat but not the kind of request, command, variable or site, and has no action buttons. It is
removed when the request is answered or withdrawn, and at the next start if Android ended the process
first. An open app shows the request itself, and the alert follows if the owner leaves or the screen
turns off before answering. That also alerts an owner who switches to a password manager, which was
preferred to an agent waiting unseen.

The app also looks for approvals in running chats that it is not subscribed to, every two minutes
while it is open or the monitor runs. Before, an approval in a chat outside the eight most recent
ones raised no alert in the app. Subscribing to every running chat was not selected, because each
subscription streams that chat's full output to the phone. A push from the gateway would be faster
but needs a gateway change. The check assumes that a chat counts as running while an approval waits,
and that `approval.pending` and live events name a request by the same ID. If the IDs differ, the
request can alert twice. Settings states what is covered.

## Evidence

[NOTIFICATIONS.md](../../NOTIFICATIONS.md) and the [hook contract](../../tools/notifications/HOOK_CONTRACT.md)
describe activation and limits. A PC-only GUI fixture reached the real HTTPS ntfy API; the owner later
confirmed receiving a local completion notification. Full closed-app Desktop/phone delivery,
approval actions and Android clear behaviour still need owner acceptance.
