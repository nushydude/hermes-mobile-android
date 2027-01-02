# ADR 0010: Android packaging, compatibility and current signing lineage

- **Status:** Accepted for the current preview lineage
- **Decision date:** 16–17 November 2026
- **Recorded:** 17 November 2026
- **Decision makers:** Owner and implementer

## Context

The personal app is sideloaded and must update in place without deleting its local data. Native
modules require an Android build rather than Expo Go. A release-shrunk notification build previously
crashed because an older Room consumer rule did not retain the database constructor used by reflection.

## Decision

Produce an arm64 standalone APK with embedded JavaScript from the Android release variant. Retain the
Expo build-properties Room constructor keep rule, disable cleartext traffic, and keep the native
notification foreground service limited to the declared remote-messaging type. Import the required
Ionicons font directly rather than bundling the vector-icons barrel. Retain the known compatible
Markdown dependency boundary documented in the audit.

The recorded preview lineage used the generated debug signing configuration for both debug
and release variants. The installed preview APKs shared the same certificate and updated in place.
A future long-lived signing-key strategy and any migration need a separate decision that accounts
for in-place updates and local data. Keep keystores outside Git.

The AUD-401 follow-up stores the existing Preview signer outside the checkout. The generated
release build reads that signer when supplied by the Preview command, which verifies the staged
APK against the operator's expected certificate. [Remediation plan](../plans/2026-11-30-preview-signing-safety.md)

## Alternatives

Running a development client requires a suitable Metro endpoint; the standalone APK embeds its JS.
Disabling shrinking globally would mask the Room issue rather than retaining the needed constructor.
Changing signing identity without a migration can prevent an Android in-place update.

## Consequences

The generated Android project and key are ignored by Git, so an Android cleanup can affect the
existing signing lineage. Since 24 December 2026 the build generates a new project from the
configuration and copies the differences into the existing one, because an update in place kept old
permissions and an old signing block. It never replaces an existing keystore. Confirm the signing
certificate before updating the installed app and preserve the owner's ability to retain local data.
A separate production-key solution remains open; this ADR does not assert one has been created or
backed up. The current key is a public one, and [ADR 0016](0016-private-signing-key.md) proposes how to
replace it. Existing dependency advisories and native acceptance must be assessed against the actual
candidate, not a past APK.

## Evidence

The Room crash and repair are described in [NOTIFICATIONS.md](../../NOTIFICATIONS.md).
The current keep rule is in [app.json](../../app/app.json). Use the [development workflow](../development.md)
for packaging and signing checks. See the [release records](../releases/README.md) for verified
artifact and installation identities.
