# ADR 0013: Private saved-place visits

- **Status:** Accepted for pilot
- **Decision date:** 2026-11-27
- **Recorded:** 2026-11-27
- **Decision makers:** Owner and Place Visits implementers

## Context

The owner wants Home Dashboard to show Work visits in Weekly Review without sending their location to Hermes or models. The pilot should provide reusable visit evidence with a small footprint.

## Decision

Keep geofence centres on the opted-in Android phone. Use native dwell and exit callbacks to create
coarse named-place intervals. Sync the bounded outbox directly to the enrolled Home Dashboard via
the fixed private HTTPS v1 endpoint. Dashboard enrollment uses a dedicated write credential.
The Android module owns capture, storage and sync. The Hermes protocol, chat state and diagnostics
stay outside that path.

Home Dashboard owns rolling 90-day history, manages device revocation and clearing, and exposes a separate owner-only review query. The sidecar is excluded from backup and fenced by the existing dashboard restore epoch.

## Consequences

Android handles the saved-place monitoring cadence. Callbacks are best effort and their timestamps
are approximate. The review distinguishes recorded visits, unknown endings and known gaps. The
pilot measures background delivery and battery use on the owner's handset. Place-linked tasks are
a later decision.

## Automatic Stops follow-up

The Android implementation also supports a separate Automatic Stops opt-in. It checks the paired
Dashboard's v2 capability before registration and sends coordinates, capture time and accuracy
only to that Dashboard under the same revocable enrollment. Its native reading queue is separate
from the saved-place outbox and is excluded from backup. Pausing Automatic Stops deletes unsent
readings on the phone. Manage uploaded records in Dashboard.

The [Dashboard handoff](../plans/automatic-stops-dashboard-handoff.md) records the v2 integration
proposal. Its processing, retention and query proposals need their own Dashboard evidence. The
saved-place v1 agreement above applies to the coarse Weekly Review visits.

## Commute brief follow-up

The owner can ask for a notification when they arrive at a saved place or leave it. Decided
on 2026-12-27:

- The owner chooses the direction for each place. Names such as "Home" have no meaning to the app. An
  earlier switch that did nothing is gone, and what it saved is not read: the brief starts switched off.
- It comes only when something waits for the owner. Running work alone gives no brief.
- It shows the counts that the phone already has for its widget. Counts older than 15 minutes, or from
  a time without a connection, are shown as last known. A status that the app wrote more than 12 hours
  ago gives no brief. An app that runs without a connection still writes it, so its counts can be older.
- It names no chat and no place, and it has no buttons. Decisions need the opened app and, with
  app lock on, an unlock.
- Nothing is read aloud. A phone that starts to talk on arrival could be heard by others.
- One arrival gives one brief. The app rather leaves one out than repeats it. None comes:
  - for a stay or an absence of less than half an hour;
  - in the first half hour after a phone restart, an app update, a change to the saved places, or a
    pause of recording or of Android's location;
  - for a departure within about five minutes after Hermes was started anew, because Android can then
    report an exit that is none.
- After a longer stay, an unsteady position can still look like a departure. That brief comes too
  early, and the real departure in the next half hour gives none.

The choice stays on the phone and is not part of the sync with Home Dashboard.

## Evidence

See the [execution plan](../plans/2026-11-27-place-visits.md), [wire contract](../plans/place-visits-v1-contract.md) and [design](../designs/place-visits-v1/DESIGN.md).
