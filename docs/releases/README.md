# Release records

The latest validated Preview artifact is [0.4.3 (29)](0.4.3.md), built from committed `fix/audit-2026-12-14-remediation` source (`032750a`) on 14 December 2026 (pending handset installation). The latest handset installation is [0.4.2 (28)](0.4.2.md), built from committed `feat/steer-ux-and-skill-cue` source (`f96cc3a`) on 13 December 2026 and installed with a verified APK hash.
The latest public download is the 0.3.14 [GitHub prerelease](https://github.com/nushydude/hermes-mobile-android/releases/tag/v0.3.14).

Release records describe the source, artifact, verification and installation for each build.
The current checkout can carry different version metadata or uncommitted code. See
[status and handset acceptance](../STATUS.md) for the open runtime checks.

| Version | Android code | Main change | Recorded installation |
| --- | --- | --- | --- |
| [0.4.3](0.4.3.md) | 29 | 2026-12-14 audit remediation suite and **Since you left** catch-up briefing | Pending handset installation |
| [0.4.2](0.4.2.md) | 28 | Hybrid Steer UX & delivery resilience, subtle dismissible skill-update cue, and build cache cleanup script | Success |
| [0.4.1](0.4.1.md) | 27 | Embedded tailnet-only ntfy listener (single app) in Settings → Connection | Installed (`2026-12-12`); superseded by 0.4.2 |
| [0.4.0](0.4.0.md) | 26 | Pocket Mission Control supervision suite (Phases 1–6), native Android widget/tile/shortcuts, Ops cockpit, diffs/rollback, and `/btw` | Success |
| [0.3.18](0.3.18.md) | 25 | Dark-theme Markdown styling for blockquotes, code, tables, rules, headings, and links | Success |
| [0.3.17](0.3.17.md) | 24 | Reviewed outbound destination sharing plus combined 0.3.15/0.3.16 source | Success |
| [0.3.16](0.3.16.md) | 23 | Optimistic new chats, model availability and memory reductions; recorded afterwards | Owner-reported |
| [0.3.15](0.3.15.md) | 22 | Isolate unavailable sessions during reconnect and queue delivery | Not installed; superseded by 0.3.16 |
| [0.3.14](0.3.14.md) | 21 | Protected Preview signing and staged certificate verification | Success |
| [0.3.13](0.3.13.md) | 20 | Gateway-confirmed older history and scroll anchoring | Success |
| [0.3.12](0.3.12.md) | 19 | Compact typed reply audio and TalkBack focus recovery | Success |
| [0.3.11](0.3.11.md) | 18 | Desktop history, pinning, model catalogue caching and sent-image fallback | Success |
| [0.3.10](0.3.10.md) | 17 | Audit fixes for capture, local drafts, sharing storage and Settings | Success |
| [0.3.9](0.3.9.md) | 16 | Full-screen Settings, Place visits layout and palette | Success |
| [0.3.8](0.3.8.md) | 15 | Android Back returns to the sessions list | Success |
| [0.3.4](0.3.4.md) | 11 | Private Place Visits pilot and refreshed Hermes contract | Success |
| [0.3.3](0.3.3.md) | 10 | Full-screen multimodal hands-free preview | Success |
| [0.3.2](0.3.2.md) | 9 | Conversational controls and observed tasks preview | Success |
| [0.3.1](0.3.1.md) | 8 | Audit repairs and narrow simplification | Success |
| [0.3.0](0.3.0.md) | 7 | Everyday chat tools, Android sharing, filters and model controls | Success |
| 0.2.4 | 6 | Microphone feedback and hands-free endpoint repair | Success |
| 0.2.3 | 5 | Rich notification previews | Success; owner confirmed improved alert |
| 0.2.2 | 4 | Growing multiline composer | Success |
| 0.2.1 | 3 | Mobile configured-provider policy | Success |
| 0.2.0 | 2 | Hands-free and mobile polish batch | Success |

See [changelog](../../CHANGELOG.md) for features and [setup history](../history/PC_SETUP_HISTORY.md)
for earlier hashes/build observations. Installation status is separate from behaviour acceptance.

[AUD-401 local Preview verification](2026-11-30-aud-401-preview.md) records the protected signing build and the tested recovery copy.

Local APKs, source snapshots and machine evidence live under ignored `.artifacts/`. Follow the
individual record for any published download. These previews use debug signing.

Future records should include app version and versionCode, build date, source identity, artifact
size and SHA-256, certificate fingerprint, checks, installation result, remaining acceptance and
[release closeout](../verification.md#apk-checks). They should also record the merged `main`
commit, verified removal of each temporary worktree, and the final `npm run worktree:list` result.
A release built from uncommitted code or whose worktree is left until merge is not complete.
[Worktree cleanup](../../AGENTS.md#worktree-cleanup) Keep secrets, private QR content, signing
material and personal transcripts out of release records.
