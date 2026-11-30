# Repository instructions

Follow [Contributing](CONTRIBUTING.md) and the [verification guide](docs/verification.md).

## Test and build teardown

Teardown and verification are part of completing a test or build. The person or agent running it owns both.

- Before starting a temporary emulator, server, watcher, or background process, identify how you will stop it and track the PID, emulator serial, or other handle it gives you.
- Put teardown in a `finally` block or the runner's equivalent so it runs after success or failure. After an interruption, check for and stop any resources from the interrupted run when you resume.
- Use the repository's Android commands so Gradle and Kotlin exit with the run. If you start an emulator for the Android checks, pass that exact serial as `-EmulatorSerial`. For a separate device test, invoke the matching emulator cleanup yourself from the test runner's teardown. A failed cleanup makes the run incomplete even if the checks passed.
- Verify that the resources you started have stopped before reporting completion. Record the outcome alongside the test result and call out any resource you could not stop or verify. Preserve shared or pre-existing processes, test caches, SDKs, and device data.

## Post-merge worktree cleanup

If you create a temporary worktree for a change, close it out after the change merges.

- Confirm no active session or process is using the worktree. From another checkout with the current `origin/main` ref, run `npm run worktree:close -- "<worktree path>"` for the worktree you created. The command checks that the changes are merged, guards unpublished files and verifies removal. If the command blocks removal, resolve the reported condition and rerun it.
- Use `git worktree prune` for stale registrations after verifying their directories are gone. Record completed removal or the outstanding blockage in the closeout result.

## Release closeout

Use the repository's APK build command for local packaging. A release is complete after the build and validation succeed, the runner verifies teardown, and the release record captures the artifact and the outcome. Apply post-merge worktree closeout when the release has a temporary checkout.
