# Architecture decision records

These records explain the decisions behind Hermes Mobile. The first records were written
retrospectively. Each record identifies its scope and date. The [original plan](../../PLAN.md)
preserves owner-approved scope and follow-ups. Use the [architecture guide](../architecture.md)
for current implementation and the [status page](../STATUS.md) for acceptance.

Protocol observations apply to the gateway and fixture exercised at the time. Use the
[protocol notes](../../PROTOCOL_CONTRACT.md) and vendored contract to verify assumptions for
the version you are working with.

| ADR | Decision | Recorded | Status |
| --- | --- | --- | --- |
| [0001](0001-native-client-and-shared-sessions.md) | Native Android UI and shared sessions | 2026-11-17 | Accepted |
| [0002](0002-canonical-protocol.md) | Canonical gateway protocol and contract verification | 2026-11-17 | Accepted |
| [0003](0003-tailnet-transport-and-credentials.md) | Tailnet TLS and session-token provisioning | 2026-11-17 | Accepted |
| [0004](0004-durable-delivery-and-recovery.md) | Origin-scoped local state and durable delivery | 2026-11-17 | Accepted |
| [0005](0005-notifications.md) | Local alerts and best-effort PC notifications | 2026-11-17 | Accepted |
| [0006](0006-continuity-first-voice.md) | Continuity-first foreground voice | 2026-11-17 | Accepted |
| [0007](0007-warm-forest-presentation.md) | Warm Forest presentation and calm connection feedback | 2026-11-17 | Accepted |
| [0008](0008-model-and-reasoning-controls.md) | Owner-scoped models and honest reasoning controls | 2026-11-17 | Accepted |
| [0009](0009-android-incoming-shares.md) | Reviewable Android sharing and durable drafts | 2026-11-17 | Accepted |
| [0010](0010-android-packaging-and-signing.md) | Android packaging, compatibility and current signing lineage | 2026-11-17 | Accepted |
| [0011](0011-public-source-distribution.md) | Public reusable source and private deployment boundaries | 2026-11-17 | Accepted |
| [0012](0012-shared-conversation-controls-and-observed-tasks.md) | Shared controls, speech ownership and observed task boundaries | 2026-11-18 | Accepted for preview |
| [0013](0013-private-place-visits.md) | Private place visits via Home Dashboard | 2026-11-27 | Accepted for pilot |
| [0014](0014-notification-library.md) | Replace the archived Notifee library | 2026-12-26 | Proposed |
| [0015](0015-one-gateway-at-a-time.md) | One gateway at a time | 2026-12-26 | Proposed |
| [0016](0016-private-signing-key.md) | A signing key of our own | 2026-12-27 | Proposed |
| [0017](0017-mobile-telemetry-and-recursive-autoloop.md) | Mobile telemetry and recursive autoloop | 2027-01-02 | Accepted |

Use [the template](template.md) for future decisions. Record new proposals with Proposed status.
When a new decision replaces an earlier one, link the new record from the earlier ADR and update
this index. Clarifications can link current code and guides while preserving the original decision
and evidence. See the [documentation map](../README.md) for setup, verification and release records.
