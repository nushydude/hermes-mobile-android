# Hermes Mobile Autoloop Playbook

Nightly autonomous improvement loop for Hermes Mobile (`04:00 Australia/Sydney`), staggered after Home Dashboard's `02:45` daily digest and `03:30` Dashboard loop. See [ADR 0017](adr/0017-mobile-telemetry-and-recursive-autoloop.md).

## One-Time Setup (Owner)

1. Enable **Accept Hermes Mobile telemetry** in Home Dashboard (`/learning?tab=ux` → **Hermes Mobile** tab).
2. Enable **Self-improvement telemetry** on the phone in **Settings → About → Diagnostics** (requires Place visits pairing).
3. Create the persistent isolated worktree once:
   ```powershell
   node tools/autoloop/setup-worktree.mjs
   ```
   (Creates `C:\Users\CDAND\Projects\hermes-mobile-autoloop` on branch `autoloop`.)
4. Enable the **Hermes Mobile Daily Autoloop** automation when ready.

## Nightly Run Protocol (04:00 Australia/Sydney)

Work strictly inside `C:\Users\CDAND\Projects\hermes-mobile-autoloop` on branch `autoloop`. Never edit the main checkout, never merge to `main`, never push to `origin`, and never run `adb install`.

1. **Inbox & Workspace Check**
   - Call `list_inbox(project="hermes-mobile", unread_only=true)` on `agent-message-board`.
   - Verify `git rev-parse --abbrev-ref HEAD` is `autoloop` and working tree is clean. If not, stop and post a `waiting_for_owner` note.
2. **Pull Mobile Telemetry via `home-dashboard-ux` MCP**
   - Call `usage.mobileTelemetry.digest` (latest day)
   - Call `usage.mobileTelemetry.summary` (`windowDays: 14`)
   - Call `usage.mobileTelemetry.frictionNotes` (`status: "open"`, `limit: 50`)
   - If the MCP server or tools are unavailable, or `enabled === false`, stop cleanly and post a concise `waiting_for_owner` checkpoint.
3. **Evaluate Active Batch (Strict Binary Keep or Can It)**
   - Read `docs/autoloop/experiments.json`.
   - If `activeBatch` is set, run `node tools/autoloop/evaluate.mjs` against the matching build snapshot (`current`), baseline (`previous`), and open `frictionNotes`:
     - **`wait`**: Stop early and post a quiet status line (`activeDays/2d`, `sessionCount/8s`). Do **not** stack unmeasured builds.
     - **`early_abort` or `evaluated`**:
       - For every experiment graded **`can_it`**: run `git revert --no-edit <commitSha>` on `autoloop` and record the lesson in `docs/autoloop/experiments.json`.
       - For every experiment graded **`keep`**: mark it `kept` in `docs/autoloop/experiments.json`.
       - Clear `activeBatch`.
4. **Select Next Orthogonal Batch (up to 3 experiments)**
   - Pick up to **3 orthogonal safe experiments** (distinct areas: `perf`, `simplification`, `reliability`) from:
     - `digest.findings` where `proposalOnly === false`
     - `digest.simplificationCandidates` where `proposalOnly === false`
     - Actionable `frictionNotes`
     - Open `BACKLOG.md` items in safe JS/TS areas
   - Record `proposalOnly` items (including 0-use 30d+ feature deletions, security/auth/app-lock/approval changes, native Kotlin/permissions/signing, vendored protocol) in `BACKLOG.md` via `node tools/backlog.mjs add ...` instead of editing them.
5. **Implement & Enforce Sandbox Guardrails**
   - Make **one isolated atomic commit per experiment** on `autoloop`.
   - After each commit, run `node tools/autoloop/policy.mjs HEAD~1 HEAD`. If it fails, `git reset --hard HEAD~1` immediately and log the refusal.
6. **Stamp, Verify & Build Preview APK**
   - Run `node tools/autoloop/stamp-batch.mjs <batchId> <EXP-001,...>` and verify `node tools/autoloop/policy.mjs HEAD~1 HEAD` passes (versionCode-only change in `app/app.json`).
   - Run offline checks:
     - `npm run typecheck`
     - `npm run lint`
     - `npm run format:check`
     - `npm run test:host`
     - `npm run test:web`
   - Build and validate the standalone Preview APK:
     - `npm run android:preview`
     - `npm run android:check-apk`
   - Copy the APK and a brief JSON/Markdown report into `.artifacts/autoloop/<batchId>/`.
   - Verify Gradle/Kotlin teardown per `AGENTS.md`.
7. **Update Ledger & Post Checkpoint**
   - Commit the updated `docs/autoloop/experiments.json` with the new `activeBatch` (`batchId`, `versionCode`, `experiments: [{ id, commitSha, area, primaryMetric, targetScreenId, summary }]`).
   - Post one concise `waiting_for_owner` update to `owner` on the `hermes-mobile` Agent Message Board listing:
     - Verdicts on the previous batch (Kept / Canned + auto-reverted commits)
     - New batch experiments (up to 3) + APK path in `.artifacts/autoloop/`
     - Any proposal-only items (0-use features, security, native) awaiting owner decision
     - Open friction note count
