# ADR 0017: Mobile Telemetry and Recursive Autoloop

- **Status:** Accepted (owner `/grill-me` design interview, 2027-01-02)
- **Date:** 2027-01-02
- **Related:** [ADR 0013](0013-private-place-visits.md), [Home Dashboard ADR 0181](../../../home-dashboard/docs/decisions/0181-local-ux-telemetry-and-recursive-improvement.md)

## Context

Hermes Mobile needed a closed-loop way to detect real-world UX friction, slow paths, repeated taps, unused controls, and crashes from actual phone usage, ship safe improvements on an isolated branch, measure whether each change actually helped, and automatically revert ("can") any change that regressed or failed to move its target metric.

## Decision

1. **Hub & Transport:** Reuse the paired Home Dashboard Tailscale HTTPS origin and Keystore bearer credential (`pv1_<secret>`) behind a dedicated opt-in server switch (`mobileTelemetryEnabled`, default `false`) and phone switch (`Self-improvement telemetry`, default `false`).
   - `POST /api/mobile-telemetry/v1/capability`
   - `POST /api/mobile-telemetry/v1/events`
   - `POST /api/mobile-telemetry/v1/friction`
2. **Two-Tier Privacy:**
   - Automatic telemetry (`mobile_telemetry_events`, `mobile_telemetry_daily_rollups`, `mobile_telemetry_daily_digests`) is strictly zero-PII (allowlisted screen/sheet/feature IDs, timings, error codes, navigation hops, `buildId`, `versionCode`, `experimentIds`). Never chat text, prompts, titles, session IDs, or gateway URLs. Cloud-tier MCP safe (`usage.mobileTelemetry.digest`, `usage.mobileTelemetry.summary`).
   - Manual friction notes (`mobile_telemetry_friction_notes`, <=400 chars + last-30s zero-PII breadcrumbs) are strictly `local-only` and untrusted-fenced (`usage.mobileTelemetry.frictionNotes`).
3. **Zero-Clutter Friction Trigger:** Long-press on header titles (`Hermes`, chat title, `Ops`) + `"Report friction"` in Chat settings (only while enabled) + `Settings → About → Diagnostics`.
4. **Autoloop Branch & Sandbox:**
   - Runs nightly at `04:00 Australia/Sydney` in the dedicated persistent worktree `C:\Users\CDAND\Projects\hermes-mobile-autoloop` on branch `autoloop`.
   - Up to **3 orthogonal experiments per APK batch** (atomic commits, distinct areas: `perf` / `simplification` / `reliability`).
   - `tools/autoloop/policy.mjs` enforces the sandbox: safe JS/TS UI/UX/state/perf edits are autonomous; destructive UI deletions (0-use 30d+), security/auth/app-lock/approval paths, native Kotlin/plugins/signing, vendored protocol, and telemetry/evaluator code itself are proposal-only.
   - Builds Preview APKs automatically (`npm run android:preview` + `npm run android:check-apk`) into `.artifacts/autoloop/`, stopping before merging to `main`, pushing, or running `adb install`.
5. **Strict Binary Grading:**
   - Evaluates once the installed build reaches `activeDays >= 2 || sessionCount >= 8`, or immediately on early abort (`errorBoundaryCount >= 3` or `sendFailureCount >= 3` and `>2x` previous).
   - **Keep:** primary metric improves `>=10%`, guardrails hold, zero negative open friction notes matching the target screen.
   - **Can It:** anything else (flat, regressed, missing metric, guardrail failure, negative friction note) — auto-reverts the commit on `autoloop` and logs the lesson in `docs/autoloop/experiments.json`. No 1-retry iterate loop.

## Rollout

All three switches start **off / disabled**:
- Home Dashboard `mobileTelemetryEnabled` (`false`)
- Hermes Mobile `Settings → About → Diagnostics → Self-improvement telemetry` (`false`)
- Antigravity scheduled automation `Hermes Mobile Daily Autoloop` (`DISABLED`)
