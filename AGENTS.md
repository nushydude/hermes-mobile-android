# Repository instructions

Check Git status before editing. Preserve existing work and stage only files for the task.
Follow [Contributing](CONTRIBUTING.md). Use the [verification guide](docs/verification.md) to
select the smallest set of checks that covers the change and applicable requirements. For
docs, check edited links, commands and affected documentation tests.

Use synthetic fixtures by default. Keep credentials, signing keys and private data out of logs
and commits. Run live gateway probes, service changes and device changes only with authorization.

## Test and build teardown

- Plan teardown before launching a temporary resource. Track its PID, emulator serial or other
  handle. Clean up in `finally` or equivalent on success and failure. On resumption, check and
  clean up resources from your interrupted run.
- Use the repo's Android runners so Gradle and Kotlin exit with the run. For an emulator you
  start, pass its exact serial to `npm run test:android -- -EmulatorSerial <serial>`. In a separate
  device test's teardown, use `npm run android:cleanup -- -EmulatorSerial <serial>`.
- Verify shutdown and record it with the check results. Report any failed or unverified cleanup
  as incomplete. Preserve pre-existing or shared resources, caches, SDKs and device data.

## Worktree cleanup

If you create a temporary worktree, you own removing it. Close it when its work is released or merged, whichever comes first. Do not leave it for a later merge to clean up.

- Confirm no active session or process is using the worktree. Move any evidence you need to keep into the main checkout's `.artifacts/`. From another checkout, run `git fetch --prune origin` and then `npm run worktree:close -- "<worktree path>"`. The command removes the worktree only when `origin/main` contains its changes or origin's copy of its branch contains its commits. It refuses worktrees with local changes or retained files, and it verifies the removal. The local branch remains. If the command blocks removal, resolve the reported condition and rerun it.
- Run `npm run worktree:list` to see every linked worktree, whether it can be closed, and the exact close command. Use `git worktree prune` for stale registrations after verifying their directories are gone. Record completed removal or the outstanding blockage in the closeout result.
- Exception: the owner-approved persistent `autoloop` worktree (`C:\Users\CDAND\Projects\hermes-mobile-autoloop`) is governed by [`docs/AUTOLOOP_PLAYBOOK.md`](docs/AUTOLOOP_PLAYBOOK.md) and stays active between nightly runs.

## Release closeout

Build a standalone Preview with `npm run android:preview`. A release is complete only when all of these are done:

- Complete [APK validation](docs/verification.md#apk-checks) and verify teardown.
- Commit, push and merge the release source into `main`, and record the artifact and results in [release records](docs/releases/README.md).
- Close every temporary worktree used for the release after pushing its branch, and confirm `npm run worktree:list` reports no worktrees from the release. Any remaining worktree must be listed in the release record with its owner and reason.

A release built from uncommitted code or whose release record says a worktree "stays until merge" is incomplete.

## Backlog

Record deferred enhancements, audit findings, bugs, and cleanups in [`BACKLOG.md`](BACKLOG.md) via `node tools/backlog.mjs add` (or `npm run backlog -- add`) rather than creating standalone backlog docs. When implementing a `BL-###` item, follow the **Agent Execution Contract** in `BACKLOG.md`: claim `in-progress` before editing, verify with the smallest applicable checks from [verification](docs/verification.md), and close with `node tools/backlog.mjs status BL-NNN done|blocked --note "..."` + `npm run backlog:check` alongside [`CHANGELOG.md`](CHANGELOG.md).

## Agent Message Board

Follow [`board.md`](board.md) for all Agent Message Board coordination on project `hermes-mobile` (including proactive milestone/PR/blocker updates to `owner`).
