# Project Backlog

Canonical, git-tracked backlog for deferred enhancements, performance work, bug fixes, tech debt, and cleanups. Record new backlog items here (or via `node tools/backlog.mjs add`) instead of creating standalone backlog markdown files.

## Conventions

- **Priority:** `P0` (critical), `P1` (high), `P2` (medium), `P3` (low / structural)
- **Category:** `security`, `perf`, `ux`, `cleanup`, `bug`, `feature`, `arch`
- **Area:**
  - `android-native`: Android builds, Gradle/prebuild, Expo plugins, Mission Control widget/tile, connectivity module
  - `app-state`: `AppManager`, SQLite cache/outbox/drafts, stores (`fleetStore`, `opsStore`, `projectsStore`, `taskStore`), recovery
  - `app-ui`: React Native screens, sheets, Markdown/diff rendering, accessibility
  - `docs`: Architecture, ADRs, status/capability docs, verification guides
  - `notifications`: Local Android alerts, foreground monitor, embedded ntfy client, PC `phone-notify` hook
  - `place-visits`: Geofences, Automatic Stops, Dashboard pairing/sync, place triggers
  - `protocol`: `packages/hermes-protocol` transport, ticket auth, vendored contract provenance
  - `release`: Windows Preview packaging, signing verification, release records
  - `sharing`: Incoming Android share intents, outbound destination sharing, document/file attachment pipeline
  - `tools`: `tools/` scripts, benchmarks, smoke harnesses, worktree/cleanup helpers
  - `voice`: Voice capture, transcription, typed-reply readback, streaming TTS
  - `web-fixture`: Expo Web preview (`app/App.web.tsx`, `app/src/**/*.web.ts`) and Playwright browser suite
- **Effort:** `S` (< half day), `M` (1-2 days), `L` (multi-day; split before implementing)
- **Status:** `open`, `in-progress`, `blocked`, `done`, `wontfix`

```powershell
node tools/backlog.mjs list --priority P1
node tools/backlog.mjs add --title "..." --priority P2 --category perf --area app-state --effort S --ref "app/src/state/index.ts"
node tools/backlog.mjs status BL-001 done --note "Shipped in commit ..."
npm run backlog:check
```

`--note` adds a dated note after the existing reference and earlier notes.

## Agent Execution Contract

Follow this lifecycle whenever asked to work one or more `BL-###` items (from any coding agent):

1. **Select & scope:** Pick the requested `BL-###` ID (or the highest-priority `open` item via `node tools/backlog.mjs list --priority P1`). Read the item's `Ref / Notes`, any linked audit/plan/ADR docs, and [`docs/architecture.md`](docs/architecture.md), [`docs/development.md`](docs/development.md), and [`docs/verification.md`](docs/verification.md).
2. **Claim before editing:** Mark the item in progress (`node tools/backlog.mjs status BL-NNN in-progress`). Keep one item (or one tightly coupled small batch) per commit/PR. Split `L`-effort items into smaller `S`/`M` items via `node tools/backlog.mjs add` before coding.
3. **Hard guardrails:**
   - Check Git status before editing, preserve unrelated working-tree changes, and stage only files for the task (never run destructive git resets or broad deletes).
   - If you create a temporary worktree, you own removing it via `npm run worktree:close` / `npm run worktree:list` per [`AGENTS.md#worktree-cleanup`](AGENTS.md#worktree-cleanup).
   - Use synthetic fixtures by default; keep credentials, signing keys, QR codes, private addresses, chat exports, and personal data out of logs, docs, and commits.
   - Never run live gateway probes (`npm run smoke`, `probe:*`), restart a shared gateway, run device installs (`adb install`), or publish releases without explicit owner authorization; report phone/gateway checks as unverified if not authorized.
   - Preserve upstream protocol licenses and provenance (`packages/hermes-protocol/src/vendor/`); do not edit generated vendor files as an independent protocol fork.
   - Follow [`AGENTS.md#test-and-build-teardown`](AGENTS.md#test-and-build-teardown) for any temporary emulator, server, or Gradle process (track handles, clean up in `finally`, and verify shutdown).
   - Do not push to `origin` or cut a release unless explicitly authorized; post proactive milestone, PR, and blocker updates on the `hermes-mobile` Agent Message Board per [`board.md`](board.md).
4. **Implement & verify:** Add or update focused unit/regression tests alongside the change. Run the smallest applicable checks from [`docs/verification.md`](docs/verification.md) (`npm run typecheck`, `npm run format:check`, `npm run test:host`, `npm run bench`, `npm run test:web`, `npm run test:android`, `npm run test:android:cleanup`, `npm run verify:provenance`).
5. **Close, changelog, and commit:**
   - Mark the item closed in `BACKLOG.md` with `node tools/backlog.mjs status BL-NNN done --note "<short outcome>"` (or `blocked --note "<reason>"` if blocked on owner input or phone/gateway verification).
   - Add a concise bullet under [`CHANGELOG.md`](CHANGELOG.md) -> `## Unreleased` (and update [`docs/STATUS.md`](docs/STATUS.md), ADRs, or guides when capabilities or architecture change).
   - Run `npm run backlog:check` and affected doc/host checks.
   - When commits are authorized, stage only your task files and commit explaining **why** the change was made (not a file list).
6. **Log discoveries:** Record any newly discovered out-of-scope bugs, cleanups, or follow-ups via `node tools/backlog.mjs add ...` instead of expanding the current task or creating standalone backlog docs.

## Active Backlog

| ID | Priority | Category | Area | Effort | Status | Title | Ref / Notes |
|---|---|---|---|---|---|---|---|
| BL-009 | P1 | security | app-ui | M | blocked | Show the chat, command and variable in password and secret prompts, queue overlapping requests, and add **Decline** | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-702). `app/App.tsx`, `app/src/state/index.ts`; 2026-12-24: Implemented: requests name the chat and command, wait in order, and Decline sends the declined answer. Needs an owner check on the phone and a live gateway: what the PC does after a declined sudo request, the keyboard, Back and TalkBack (docs/verification.md) |
| BL-010 | P1 | security | notifications | S | blocked | Replace **Allow once** on approval notifications with **Review** | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-703). Amends ADR 0005 and `NOTIFICATIONS.md`. `app/src/notifications.ts`; 2026-12-24: Implemented and unit tested. Waiting for the owner phone check in docs/verification.md: Review and Deny, locked and unlocked, app in the background and closed |
| BL-012 | P1 | bug | notifications | M | blocked | Detect a dead ntfy connection from missed keepalives and reconnect from the saved cursor | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-705). `app/src/ntfyClient.ts`; 2026-12-24: Code done and tested on the host and JVM, 24 Dec 2026. Needs the PC alerts phone check in docs/verification.md: Tailscale off on the PC, Tailscale restart on the phone, ten idle minutes. |
| BL-001 | P2 | feature | app-ui | M | open | Build **Review with context** approvals tying each request to agent, project, intended change, diff, and verification status | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #2) |
| BL-002 | P2 | feature | app-state | M | open | Add **Delivery history** timeline for Queued, Sent, Confirmed, and Unknown messages with Steer fallback and last receipt | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #3) |
| BL-003 | P2 | perf | app-state | M | open | Measure send-to-submit persistence latency on larger histories and evaluate isolating durable per-submission records from full cache writes | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Performance investigation), `app/src/state/index.ts`. Also covers one row per chat from `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-708) |
| BL-004 | P2 | feature | sharing | M | open | Wire document and PDF sharing/attachment end to end (`attachDocument` / `validateFileAttachment`, currently `Helper-only`) with preview and content-verified limits | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #4, AUD-625), `docs/STATUS.md`, `app/src/components/fileAttachments.ts` |
| BL-018 | P2 | bug | notifications | M | blocked | Alert on approvals in chats that are not subscribed, and state the coverage in settings | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-711). `app/src/screens/HomeScreen.tsx`, `app/src/state/fleetStore.ts`; 2026-12-24: Implemented and reviewed. Waiting for an owner check on a phone with a live gateway: a running chat outside the last eight asks for approval, the phone alerts within two minutes, and the alert clears after the answer. |
| BL-023 | P2 | bug | place-visits | M | open | Keep the current visit open when the app restarts during it | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-730). Needs an owner phone check. `PlaceVisitCapture.kt`, `PlaceVisitStore.kt` |
| BL-024 | P2 | bug | place-visits | M | open | Tell the owner when location capture or sync stops, and repair capture in the background | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-731). `AutomaticReadingCapture.kt`, `PlaceVisitsSettings.tsx` |
| BL-025 | P2 | bug | place-visits | S | open | Make Retry start a location upload at once instead of waiting out the backoff | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-732). `PlaceVisitSync.kt`, `AutomaticReadingSync.kt` |
| BL-026 | P2 | perf | app-state | M | open | Keep inline image bytes out of the saved chat cache | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-708). Part a. `app/src/state/index.ts` |
| BL-027 | P2 | perf | app-state | M | open | Debounce chat list refreshes and save the list without rewriting the chat cache | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-708). Part b. `app/src/state/index.ts` |
| BL-028 | P2 | perf | app-ui | M | open | Move the composer and streaming row out of the main chat component | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-724). Part a, best done before other `ChatScreen.tsx` items. Measure on a phone first |
| BL-029 | P2 | perf | app-ui | M | open | Render streaming code as plain text and highlight it once complete | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-722). `app/src/screens/ChatScreen.tsx` |
| BL-030 | P2 | perf | app-ui | M | open | Stop Home re-rendering while a chat is open above it | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-724). Part b. `app/src/screens/HomeScreen.tsx` |
| BL-031 | P2 | bug | app-state | M | open | Add Retry for a failed storage open and error boundaries around the app and each screen | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-707). Finishes AUD-504. `app/App.tsx`, `app/src/preferenceDatabase.ts` |
| BL-032 | P2 | feature | app-state | M | open | Search chats on the gateway and load past the first 200 | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-709). Confirm gateway support first. `app/src/state/index.ts` |
| BL-033 | P2 | security | app-state | M | open | Add **Disconnect and erase this gateway** | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-710). `app/src/screens/SetupScreen.tsx`, `app/src/state/index.ts` |
| BL-034 | P2 | security | app-ui | S | open | Show the destination before opening links in messages, and block unexpected schemes | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-714). `app/src/screens/ChatScreen.tsx` |
| BL-035 | P2 | ux | app-ui | M | open | Add Undo for archive and discard, and a list of archived chats | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-716). Confirm gateway support for listing. `app/src/screens/HomeScreen.tsx` |
| BL-036 | P2 | ux | app-ui | S | open | Make Android Back close the innermost open item first | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-717). `ChatScreen.tsx`, `OpsScreen.tsx`, `SettingsScreen.tsx` |
| BL-037 | P2 | ux | app-ui | M | open | Limit the height of the area around the composer so messages stay visible | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-718). `app/src/screens/ChatScreen.tsx` |
| BL-038 | P2 | ux | voice | S | open | Keep the screen on during a hands-free conversation | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-720). Needs an owner phone check. `app/src/components/VoiceSheet.tsx` |
| BL-039 | P2 | ux | app-ui | M | open | Fix TalkBack labels, touch targets and contrast on the listed controls | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-721). Needs an owner TalkBack pass. `app/src/screens/HomeScreen.tsx` |
| BL-040 | P2 | bug | app-ui | M | open | List every file and correct totals for diffs over 2,000 lines | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-723). `app/src/components/diffParser.ts`, `DiffView.tsx` |
| BL-041 | P2 | cleanup | web-fixture | M | open | Add browser tests for approvals, secure prompts and queue actions | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-727). `tools/web/`, `app/App.web.tsx` |
| BL-042 | P2 | bug | sharing | M | open | Keep saved shares visible when one share fails to import or clean up | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-734). Reopens AUD-507. `HermesSharingModule.kt`, `IncomingShareSheet.tsx` |
| BL-043 | P2 | security | tools | S | open | Patch three flagged build dependencies, and add Dependabot and a weekly audit | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-739). Do not run `npm audit fix --force`, it downgrades Expo |
| BL-044 | P2 | arch | notifications | S | open | Choose a replacement for the archived Notifee library and record the decision | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-749). Then add the split migration items |
| BL-045 | P2 | feature | app-ui | M | open | Show time left on approvals and move to the next one after each decision | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-01). After BL-001. `app/src/components/AttentionInboxSheet.tsx` |
| BL-046 | P2 | security | app-ui | M | open | Add an optional app lock and hide content in the app switcher | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-20). Was AUD-750 in the draft |
| BL-047 | P2 | feature | app-state | M | open | Undo or retry the last turn from the phone | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-02). Confirm gateway support for `session.undo` |
| BL-048 | P2 | feature | release | S | open | Script the APK checks for permissions, signer, version and exports | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-15). `docs/verification.md` |
| BL-005 | P3 | feature | place-visits | M | open | Wire opt-in **Commute brief** arrival/departure briefing triggers (`placeTriggers.ts`, currently `Helper-only`, switch hidden under AUD-624) with local counts and renewed opt-in | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #5, AUD-624), `docs/STATUS.md`, `app/src/components/placeTriggers.ts` |
| BL-006 | P3 | feature | voice | M | open | Evaluate or pilot streaming sentence-boundary TTS chunking (`streamingTts.ts`, currently `Helper-only`) with cancellation, edit, code-block, and final-reply reconciliation guards | `docs/audits/2026-12-14-hermes-mobile-audit.md` (AUD-625), `docs/STATUS.md`, `app/src/components/streamingTts.ts` |
| BL-049 | P3 | cleanup | docs | S | open | Correct README and STATUS, which describe voice as review-first | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-719). Matches ADR 0006. `README.md`, `docs/STATUS.md` |
| BL-050 | P3 | ux | app-ui | M | open | Let tables scroll sideways, add a code wrap toggle and shorten long tool output | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-725). `app/src/screens/ChatScreen.tsx` |
| BL-051 | P3 | ux | app-ui | S | open | Show loading or offline on Home instead of "No sessions yet" | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-726). `app/src/screens/HomeScreen.tsx` |
| BL-052 | P3 | bug | android-native | M | open | Make widget freshness accurate after the app stops and during long tasks | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-733). Finishes AUD-605. `MissionControlSnapshot.kt`, `HomeScreen.tsx` |
| BL-053 | P3 | bug | sharing | S | open | Stop counting new share bytes twice against free space | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-735). Regression from AUD-513. `ShareQuota.kt` |
| BL-054 | P3 | cleanup | sharing | M | open | Delete preview copies of shared images after sending or discarding | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-736). STOR-006. `app/src/sharing/IncomingShareSheet.tsx` |
| BL-055 | P3 | security | android-native | S | open | Remove unused permissions from the release app | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-740). After AUD-728. `app/app.json` |
| BL-056 | P3 | bug | tools | S | open | Archive the smoke test chat when an `--exercise` run fails | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-741). STOR-005. `tools/smoke/probe.ts` |
| BL-057 | P3 | bug | tools | S | open | Make the Android toolchain setup recover from a partial download, and pin the JDK | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-742). STOR-004. `tools/android/bootstrap.ps1` |
| BL-058 | P3 | cleanup | protocol | S | open | Make contract sync all-or-nothing and record the upstream commit | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-743). Finishes AUD-510. `tools/sync-contract.mjs` |
| BL-059 | P3 | bug | place-visits | S | open | Prune expired location readings while the phone is offline | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-744). `AutomaticReadingSync.kt` |
| BL-060 | P3 | bug | notifications | S | open | Alert on each scheduled job failure when no run ID is sent, and document both extra hooks | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-745). `tools/notifications/plugin/phone-notify/` |
| BL-061 | P3 | bug | place-visits | S | open | Contain unexpected errors in the location receivers | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-747). `AutomaticReadingCapture.kt`, `PlaceVisitCapture.kt` |
| BL-062 | P3 | bug | app-state | S | open | Retry or flag a queued message after a non-gateway submit failure | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-748). `app/src/state/index.ts`; 2026-12-24: Also retry messages whose chat the gateway refused to open (BL-008 leaves them waiting until the next open or reconnect) |
| BL-063 | P3 | perf | notifications | S | open | Create alert channels once, batch database pruning and save one draft at a time | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-751). `app/src/notifications.ts`, `app/src/state/index.ts` |
| BL-064 | P3 | ux | app-ui | S | open | Separate Stop from Tasks in the chat header and give it a distinct style | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-752). `app/src/screens/ChatScreen.tsx` |
| BL-065 | P3 | ux | app-ui | M | open | Show slash command results in the chat and use one readable error format | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-753). `app/src/screens/ChatScreen.tsx` |
| BL-066 | P3 | security | app-ui | S | open | Show the host and ask before connecting from a setup QR | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-754). `app/src/screens/SetupScreen.tsx` |
| BL-067 | P3 | cleanup | tools | S | open | Include the remaining native build folders in `cleanup-generated.ps1` | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-755). STOR-003 |
| BL-068 | P3 | bug | app-state | S | open | Limit the size of chat image responses | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-757). `app/src/state/index.ts` |
| BL-069 | P3 | feature | app-ui | M | open | Add a command browser with descriptions | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-04). Confirm gateway support for `commands.catalog` |
| BL-070 | P3 | feature | app-ui | M | open | Mention project files with `@` in the composer | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-05). Confirm gateway support for `complete.path` |
| BL-071 | P3 | feature | app-ui | M | open | Add saved prompts | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-06) |
| BL-072 | P3 | feature | app-ui | S | open | Add a Branch button beside Compress | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-07). `app/src/components/ContextXRaySheet.tsx` |
| BL-073 | P3 | feature | app-ui | S | open | Export a whole conversation with redaction | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-08). Confirm gateway support for `session.export` |
| BL-074 | P3 | feature | app-ui | M | open | Show usage by chat or agent in Ops | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-09). Confirm gateway support for `insights.get` |
| BL-075 | P3 | feature | android-native | M | open | Offer recent chats as launcher shortcuts and direct share targets | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-12). After AUD-728 |
| BL-076 | P3 | feature | tools | S | open | Add a command to rotate the gateway token | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-14). `tools/pc-setup.mjs` |
| BL-077 | P3 | cleanup | tools | S | open | Lint the app with React hooks rules | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-16) |
| BL-078 | P3 | cleanup | notifications | S | open | Install the ntfy server with a pinned version and checksum | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-17). `tools/notifications/` |
| BL-079 | P3 | perf | tools | S | open | Add an optional benchmark baseline check to CI | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-18). `tools/bench/` |
| BL-080 | P3 | arch | release | M | open | Set up a production signing key and process | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-19). After AUD-728. Needs an owner decision. ADR 0010 |
| BL-081 | P3 | arch | docs | S | open | Decide whether to support multiple gateways and record it | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-13). ADR |
| BL-082 | P3 | ux | app-ui | S | open | Declare the dark theme in `app.json` and decide whether to add a light one | `docs/audits/2026-12-24-hermes-mobile-audit.md` (FEAT-10). ADR 0007 |
| BL-083 | P3 | ux | notifications | S | open | Open the chat when the "Could not respond to approval" notice is tapped | Found reviewing BL-010. The notice carries no `data`, so a tap opens the app but not the chat, and the original alert is already gone. `app/src/notifications.ts` |
| BL-084 | P3 | bug | notifications | S | open | Do not route to a chat on the next app start after Deny was pressed on its alert | Found reviewing BL-010 by reading Notifee, not on a phone. Notifee keeps every action press as the initial notification, so opening the app later can jump to that chat. `app/src/notifications.ts` |
| BL-086 | P3 | bug | app-state | S | open | Show when an open chat stops receiving updates because the gateway refused to rebuild it | Found in the BL-008 review. After a replay gap, a refused rebuild releases that chat. If it is not on screen, it gets no events or approvals and shows nothing until the next open or reconnect. Handle with BL-062. `onSessionRefused` in `app/src/state/index.ts` |
| BL-087 | P3 | security | app-ui | S | open | Let the owner leave a password or secret prompt to look at the chat, and limit how many can queue | Found in the BL-009 review. The prompt covers the whole app, has no Decline all and accepts any number of queued requests, so a runaway agent can hold the app. `app/src/components/SecureRequestModal.tsx`, `app/src/state/index.ts`; 2026-12-24: Each queued request also raises its own urgent alert since BL-014, so a limit should cover alerts too |
| BL-088 | P3 | bug | protocol | S | open | Keep the owner chat subscribed when its old ID is detached or evicted during a merge | Found in the BL-085 review. Detaching an old ID while its resume is pending, or evicting it during a merge, can release the subscription that the owner chat uses. `packages/hermes-protocol/src/client.ts` |
| BL-089 | P3 | bug | app-state | S | open | Finish recovery of a new chat that failed to start: Send should retry, and a failed first save should keep the model and workspace | Found in the BL-011 review. Android ending the app after the gateway creates the session but before the local save leaves an empty extra session. `app/src/state/index.ts` |
| BL-090 | P3 | bug | app-ui | S | open | Answer each agent request once across Chat, the Inbox and other devices | Found in the BL-015 review. One answer per request is enforced per open card only, so closing the Inbox and answering in Chat can send twice (the gateway answers already_resolved). respondApproval ignores already_resolved, so Sent can show when another device answered first. Per-question multi_select is ignored in question sets. |
| BL-091 | P3 | bug | tools | S | open | Make backlog:check run when the checkout is reached through a link | Found in the BL-021 review. isMainModule compares unresolved paths, so through a junction the tool exits 0 without doing anything. release-check.mjs shows the fix. |

## Completed

| ID | Priority | Category | Area | Effort | Status | Title | Closed / Notes |
|---|---|---|---|---|---|---|---|
| BL-022 | P2 | bug | place-visits | S | done | Retry location sync after a dropped TLS handshake, and stop only for certificate or hostname errors | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-729). `AutomaticSyncPolicy.kt`; 2026-12-24: Only certificate and host name failures stop uploads; JVM tests cover both causes for both upload paths. Android's own exception mapping is not exercised by the JVM tests. |
| BL-021 | P2 | arch | android-native | M | done | Build the minified release in CI, check its permissions, and run the location store tests | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-738). `tools/android/check.ps1`, `.github/workflows/ci.yml`; 2026-12-24: Database tests run on the JVM (14 tests); release APK checked against a reviewed list; a deliberately broken build fails. The CI jobs have not run yet: watch the first run after the push. |
| BL-020 | P2 | bug | android-native | M | done | Make plugin and permission changes reach an existing Android project, and fail the build when it is out of date | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-728). Before AUD-740 and FEAT-19. `tools/android/prebuild.mjs`, `app/plugins/`; 2026-12-24: app/android is compared with a newly generated project on every build. Android tool and plugin tests pass, test:android and signingReport ran on the generated project. Compared read-only with one existing checkout: only the old signing block and repeated permissions differ. |
| BL-019 | P2 | bug | notifications | M | done | Check that the PC ntfy server is ready, retry urgent alerts, and add `doctor` and disable commands | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-737). Reopens AUD-514. `tools/notifications/`; 2026-12-24: Launcher waits for its own listener, hook retries urgent alerts, doctor and disable script. 28 Python tests on Windows. The owner's installed hook is a copy: copy the folder again and reload it to get the retries. Not run against the owner's server. |
| BL-017 | P2 | bug | app-ui | M | done | Make editing a queued message replace it, so the normal Send cannot duplicate it | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-715). `app/src/screens/ChatScreen.tsx`, `app/src/state/index.ts`; 2026-12-24: Edit mode in the composer, one replacement, images kept, refusals explained. App 863+, Playwright queued message, typed reply, hybrid Steer. Not checked on a phone. |
| BL-015 | P2 | security | app-ui | M | done | Give approval choices plain labels, confirm **Always allow**, show a busy state and block empty answers | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-713). `app/src/screens/ChatScreen.tsx`, `app/src/components/AttentionInboxSheet.tsx`; 2026-12-24: Chat and the Inbox share one card; a double tap sends one answer and Always needs a second step. App tests, Playwright one plain answer, risk line, withdrawn. Not checked on a phone or with TalkBack. |
| BL-013 | P2 | bug | protocol | S | done | Recover from a temporary 401 or 403 without an app restart, and always offer Retry | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-706). Do with AUD-701. `packages/hermes-protocol/src/client.ts`; 2026-12-24: Fable review: setup opened from an unstarted chat left a dead screen; wording and one test gap. All fixed |
| BL-016 | P2 | security | app-ui | S | done | Never leave an unrecognised command without a risk line, and cover common destructive commands | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-712). `app/src/components/approvalRisk.ts`; 2026-12-24: Two Fable reviews. The first found slow patterns and split quotes; the second found slow here-documents and commands rated lower than before. All fixed |
| BL-014 | P2 | bug | notifications | M | done | Alert when a password, secret or code request arrives while the app is in the background | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-756). Do with AUD-702. `app/src/notifications.ts`; 2026-12-24: Fable review: alert also when the owner leaves before answering, and document the alert; both done. Not checked on a phone yet |
| BL-011 | P1 | bug | app-state | M | done | Keep the draft of a new chat when creation fails, the user leaves, or Android stops the app | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-704). `app/src/state/index.ts`; 2026-12-24: Fixed 24 Dec 2026, host and browser tests. |
| BL-085 | P1 | bug | protocol | S | done | Merge an open chat into its owner instead of dropping the connection when both resolve to one session | Found while fixing BL-008. When a resume returns a session that is already open, `applySnapshot` throws "Resolved session is already open" and the socket is recycled. If two open chats were merged on the gateway while disconnected, a fixture dialled 27 times in 400 ms and never became ready. `packages/hermes-protocol/src/client.ts`; 2026-12-24: Fixed 24 Dec 2026. Host tests and 420 simulated merge scenarios pass; no live gateway has shown a merge yet. |
| BL-008 | P1 | bug | protocol | M | done | Keep the gateway connected when it refuses to open one chat, without leaving that chat's subscription open | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-701). Changes a recorded decision in `PROTOCOL_CONTRACT.md`. `packages/hermes-protocol/src/client.ts`, `app/src/state/index.ts`; 2026-12-24: Refusals now affect one chat only. Protocol (84), app unit and type checks pass; the live gateway's refusal codes are not yet observed |
| BL-007 | P1 | bug | tools | S | done | Make `backlog.mjs status --note` append to Ref / Notes instead of replacing it, and add a `security` category | `docs/audits/2026-12-24-hermes-mobile-audit.md` (AUD-746). `tools/backlog.mjs`; 2026-12-24: status --note keeps the reference, and security is a category. Covered in tools/backlog.test.mjs |
