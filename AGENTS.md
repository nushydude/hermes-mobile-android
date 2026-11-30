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

## Post-merge worktree cleanup

After merge, confirm your temporary worktree is idle. From another checkout with current
`origin/main`, run `npm run worktree:close -- "<worktree path>"`. Resolve guard failures without
discarding unpublished work, then retry. Prune stale registrations with `git worktree prune`
only after verifying their directories are gone. Record verified removal or the blocker.

## Release closeout

Build a standalone Preview with `npm run android:preview`. Complete [APK validation](docs/verification.md#apk-checks),
verify teardown, and record the artifact and results in [release records](docs/releases/README.md).
Apply worktree closeout after merge.
