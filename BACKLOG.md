# Project Backlog

Canonical, git-tracked backlog for deferred enhancements, performance work, bug fixes, tech debt, and cleanups. Record new backlog items here (or via `node tools/backlog.mjs add`) instead of creating standalone backlog markdown files.

## Conventions

- **Priority:** `P0` (critical), `P1` (high), `P2` (medium), `P3` (low / structural)
- **Category:** `perf`, `ux`, `cleanup`, `bug`, `feature`, `arch`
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
| BL-001 | P2 | feature | app-ui | M | open | Build **Review with context** approvals tying each request to agent, project, intended change, diff, and verification status | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #2) |
| BL-002 | P2 | feature | app-state | M | open | Add **Delivery history** timeline for Queued, Sent, Confirmed, and Unknown messages with Steer fallback and last receipt | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #3) |
| BL-003 | P2 | perf | app-state | M | open | Measure send-to-submit persistence latency on larger histories and evaluate isolating durable per-submission records from full cache writes | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Performance investigation), `app/src/state/index.ts` |
| BL-004 | P2 | feature | sharing | M | open | Wire document and PDF sharing/attachment end to end (`attachDocument` / `validateFileAttachment`, currently `Helper-only`) with preview and content-verified limits | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #4, AUD-625), `docs/STATUS.md`, `app/src/components/fileAttachments.ts` |
| BL-005 | P3 | feature | place-visits | M | open | Wire opt-in **Commute brief** arrival/departure briefing triggers (`placeTriggers.ts`, currently `Helper-only`, switch hidden under AUD-624) with local counts and renewed opt-in | `docs/audits/2026-12-14-hermes-mobile-audit.md` (Roadmap #5, AUD-624), `docs/STATUS.md`, `app/src/components/placeTriggers.ts` |
| BL-006 | P3 | feature | voice | M | open | Evaluate or pilot streaming sentence-boundary TTS chunking (`streamingTts.ts`, currently `Helper-only`) with cancellation, edit, code-block, and final-reply reconciliation guards | `docs/audits/2026-12-14-hermes-mobile-audit.md` (AUD-625), `docs/STATUS.md`, `app/src/components/streamingTts.ts` |

## Completed

| ID | Priority | Category | Area | Effort | Status | Title | Closed / Notes |
|---|---|---|---|---|---|---|---|
