# Documentation map

## Use Hermes Mobile

- [Project overview](../README.md) for supported features and quick start.
- [Windows and Android setup](../PC_SETUP.md) for the gateway, tailnet, pairing and updates.
- [Notifications](../NOTIFICATIONS.md) for local alerts and optional PC-to-ntfy delivery.
- [Current status](STATUS.md) for source capabilities, the latest recorded install and remaining acceptance.
- [Release records](releases/README.md) and [changelog](../CHANGELOG.md) for preview history.

## Develop and verify

- [Architecture](architecture.md) and [ADRs](adr/README.md) for system boundaries and decisions.
- [Development](development.md) for the source layout, toolchain, packaging and signing.
- [Verification](verification.md) for host, browser, Android, gateway and handset checks.
- [Protocol package](../packages/hermes-protocol/README.md) and [gateway observations](../PROTOCOL_CONTRACT.md) for contract maintenance and dated compatibility evidence.
- [Smoke tools](../tools/smoke/README.md), [benchmarks](../tools/bench/README.md) and [PC hook contract](../tools/notifications/HOOK_CONTRACT.md) for test and integration tooling.
- [Project backlog](../BACKLOG.md) (`npm run backlog` / `node tools/backlog.mjs`) for tracked deferred enhancements, performance work, bug fixes, and cleanups.
- [Contributing](../CONTRIBUTING.md) and [repository instructions](../AGENTS.md) for change and teardown expectations.

## Plans and design records

- [Keep the gateway connected when a recent session is unavailable](plans/2026-11-30-aud-515-session-recovery.md) tracks AUD-515.
- [Android Preview signing safety](plans/2026-11-30-preview-signing-safety.md) tracks the AUD-401 remediation.

- [Execution plan](../PLAN.md) records scope, deployment constraints and the original milestones.
- [Conversational execution](plans/conversational-experience-execution.md) records phase decisions and acceptance gates. [Hands-free v2](designs/handsfree-v2/DESIGN.md) is the full-screen design reference. [Hands-free v1](designs/handsfree-v1/DESIGN.md), [voice playback](designs/voice-v2/DESIGN.md) and [Warm Forest](designs/warm-forest-v1/DESIGN.md) document earlier designs.
- [Saved-place pilot](plans/2026-11-27-place-visits.md), [design](designs/place-visits-v1/DESIGN.md) and [v1 wire contract](plans/place-visits-v1-contract.md) cover named places. [Automatic Stops handoff](plans/automatic-stops-dashboard-handoff.md) covers the separate readings integration.

## Dated evidence

- [24 December performance, security, scalability and UX audit](audits/2026-12-24-hermes-mobile-audit.md) of 0.4.3 (29), with its findings tracked in the [backlog](../BACKLOG.md).
- Source audits from [17 November](audits/2026-11-17-source-audit.md), [29 November](audits/2026-11-29-source-audit.md) and [30 November](audits/2026-11-30-source-audit.md), plus [November 17 remediation](audits/2026-11-17-remediation.md) and the [storage and release hygiene audit](audits/2026-11-30-storage-release-hygiene.md).
- [Setup and installation journal](history/PC_SETUP_HISTORY.md), [adversarial review](../ADVERSARIAL_REVIEW.md), [stability audit](../CODEBASE_AUDIT.md) and [performance audit](../PERFORMANCE_AUDIT.md).

Plans, designs and audits describe their dated checkpoint. Use the current guides for commands and the release records for artifact and installation evidence. Keep credentials, signing keys, private QR codes and personal transcripts out of documentation.
