# ADR 0016: A signing key of our own

- **Status:** Proposed
- **Recorded:** 27 December 2026
- **Decision makers:** Implementer proposes; the owner decides

## Context

Android installs an update over an app only when both have the same signing key. The new version then
gets the data of the old one: here the gateway token, chats and drafts.

[ADR 0010](0010-android-packaging-and-signing.md) keeps the key of the first Preview, so that updates
keep the data. That key is the debug key which comes with the Expo project template. Every Expo project
has the same file, so it is public. Keeping our copy outside the checkout protects it from being lost,
but not from being used by others. Android cannot tell an APK that someone else signed with it from a
real update. The owner would still have to allow the installation.

## Decision

Make a private key and move the installed app to it with Android's key rotation. A rotated APK has the
new signature and a proof, signed with the old key, that the new key takes over. The phone then accepts
it as an update and keeps the data. Afterwards it refuses an update that only has the old key.

1. The owner makes the key on the PC, outside the checkout, with a password of its own. The key and
   the proof get a second copy in another place. The password is stored apart from them.
2. `npm run android:preview` signs with both keys: the new one and the proof for Android 13 and later,
   the old one for the versions before that. This is what Google's signing tool does unless told
   otherwise. In the proof the old key keeps one right, that the data of an app signed with it passes on.
   It cannot take the app back, and apps signed with it get none of this app's permissions, its user ID
   or its accounts. The tool grants most of those by default, so they are turned off one by one.
3. The check of a finished APK expects the new certificate for Android 13 and later and the old one
   before that. `release-expectations.json` and
   [the development guide](../development.md#signing-and-update-identity) name both. CI keeps the debug
   key for its own build, and its check names that certificate itself.
4. The first rotated APK goes on an emulator or a spare phone first: the old Preview with some data, then
   the update, then an update with only the old key, which has to fail. Then it goes on the phone.

Until then, install only an APK that you built or checked yourself.

## Alternatives

**A new key without rotation** needs an uninstall, which deletes drafts, queued messages, saved prompts
and the pairing of Place visits. **Google Play signing** would need a listing and an account for an app
with one user. **Keeping the debug key** costs nothing and leaves the gap above open.

## Consequences

A lost key means that the next version needs an uninstall. So the second copy is part of the decision, not
an extra. An older Preview can no longer be installed over a rotated one, also not to go back after a bad
release: build the older version again with the new key and a higher version code.

The gap stays open on Android 12 and older. Android 7 and 8 know no rotation at all. Before Android 12 the
system can mix up the rights that several apps give to the same old key, and many apps share this one. So
check first that the owner's phone has Android 13 or later. The app still installs on the older versions.

## Evidence

The key in a fresh checkout, the one in `expo/template.tgz` and the certificate in the release
expectations are the same, compared by hash on 27 December 2026. On the same day a release APK of this
project was rotated to a throwaway key with `apksigner` 37.0.0 and the settings of step 2. It verified
with the new certificate on Android 13 and with the old one on Android 7 and 12. The proof gives the old
key the right to pass on data and no other. No phone or emulator was used, and no real key was made.
