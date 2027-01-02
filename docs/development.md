# Development and release workflow

Run commands from the repository root. Windows APK packaging uses PowerShell 7 (`pwsh`).
See [PC setup](../PC_SETUP.md) for gateway setup and [verification](verification.md) for test selection.

## Toolchain

The app uses Expo SDK 58, React Native 0.88.2 and React 19.3.0 with TypeScript and npm workspaces.
Use Node.js 24 and Python 3 (CI uses 3.12). The Android checks use JDK 17. The React Native Gradle
catalog at `node_modules/react-native/gradle/libs.versions.toml` defines the required compile
platform, build tools and NDK. CI also provisions CMake 3.22.1. See the [CI workflow](../.github/workflows/ci.yml)
for SDK setup without a phone. Android Studio, an Expo account and cloud builds are optional.

First-time setup:

```powershell
npm ci
& tools/android/bootstrap.ps1
# Connect/unlock the phone, enable USB debugging and approve this PC.
& tools/android/install-sdk.ps1
```

Bootstrap downloads a pinned JDK 17 and the Android command-line tools, checks their checksums,
installs them under ignored `.toolchain/` and accepts SDK licences. If it is interrupted, run it
again. `install-sdk.ps1` requires exactly one authorized device and installs
both its platform and the React Native requirements. With an existing local toolchain, load the
environment in the current PowerShell session:

```powershell
. tools/android/env.ps1
adb devices
```

## Source layout

| Path | Purpose |
| --- | --- |
| `app/App.tsx`, `app/src/screens/` | Android entry, setup, sessions, chat and Settings |
| `app/App.web.tsx`, `app/src/**/*.web.ts` | Synthetic browser entry and platform substitutes for shared screens |
| `app/src/state/` | Canonical session manager, reducers, cache/outbox and HTTP adapters |
| `app/src/components/` | UI, voice/search/filter helpers and tests |
| `app/src/sharing/` | Native bridge and reviewed incoming-share flow |
| `app/modules/` | Android Expo modules for connectivity, sharing and Place Visits, with native tests |
| `app/plugins/` | Durable native-prebuild customizations; generated Android files are not authoritative |
| `packages/hermes-protocol/` | Authenticated transport, canonical session layer and vendored contract |
| `tools/android/`, `tools/web/` | Android build/check/cleanup and browser fixture/test tooling |
| `tools/smoke/`, `tools/bench/`, `tools/notifications/` | Gateway probes, host benchmark and PC notification tooling |
| `docs/adr/`, `docs/designs/`, `docs/releases/` | Decisions, approved UI references and release evidence |

## Build modes

For an existing install, recover and secure the retained signing key before preparing a Preview.
Keep the matching key and its recoverable backup outside the checkout. [Signing and update identity](#signing-and-update-identity)

```powershell
npm run android:preview -- -PreviewKeystorePath '<protected-keystore-path>' -ExpectedPreviewSignerSha256 '<trusted-certificate-sha256>'
```

The preview command assembles an arm64 release variant with embedded JavaScript for sideloading
at `.artifacts/hermes-mobile-preview.apk`. For a debug development client, run
`npm run android:build` to produce `.artifacts/hermes-mobile-development.apk`. Interactive Metro
use needs trusted HTTPS because Android cleartext is disabled. The Gradle log is
`.artifacts/android-build.log`. A failed build can leave a previous APK at the fixed path, so
check the build result and verify artifact identity before copying or installing it.

Default APK builds bring the ignored `app/android/` tree up to date first. The guarded prebuild
generates a new project from the current configuration in a temporary folder and compares the two.
It copies files that differ or are missing, so a removed permission or Gradle block does not stay
behind. It never changes keystores, `local.properties` or build output, and it overwrites manual
edits to generated files. If the tree has a file that the configuration does not generate, the build
stops and names it, because the file could reach the APK. A malformed tree is rejected. Expo
discovers the local modules by autolinking. Keep manifest changes in config plugins and Android
implementations in local modules. Treat the separate Hermes source checkout as read-only when
updating the contract.

With `-SkipPrebuild`, the build makes the same comparison but changes nothing, and it stops when the
tree is out of date.
Use the app's guarded npm scripts for prebuild and development runs.

## Signing and update identity

Debug uses the generated development configuration. Preview takes the existing debug-format
signing key from the protected location you supply and uses the expected certificate fingerprint
to verify the staged APK before publishing it locally. A failed verification leaves the prior
Preview at its existing path. The installed preview lineage has retained certificate SHA256:

```text
fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c
```

That fingerprint identifies the owner's preview lineage. Use the installed lineage's certificate
as the comparison for an update. It is the public debug key of the Expo template, so the certificate
shows that an APK can update the installed app, not that we built it. Store signing material securely
outside Git and keep it outside directories that prebuild or cleanup can remove.
[ADR 0010](adr/0010-android-packaging-and-signing.md) records the current key, and
[ADR 0016](adr/0016-private-signing-key.md) proposes a private one that keeps the data.

Before installation, run `npm run android:check-apk` on the exact APK. It verifies the certificate,
application ID and version, embedded JavaScript, TLS setting, permissions, exports and icon font.
Use `adb install -r`; never uninstall/clear data to force an update. Wait for Success after any
owner-side Play Protect step. [APK verification](verification.md#apk-checks) · [Release records](releases/README.md)

## Compatibility constraints

- Keep the Room constructor R8 rule in app.json; it repairs the observed notification startup crash.
- Keep `RECORD_AUDIO`; image-picker's microphonePermission=false can remove it globally.
- Voice never records in the background. A typed reply that is read aloud plays on there only when the
  owner turns that on. expo-audio declares a mediaPlayback foreground service for it, besides Notifee's
  remoteMessaging service for alerts.
- Import Ionicons directly; the vector-icons barrel bundles the fonts of 19 icon sets. The release check rejects them.
- Preserve MarkdownIt/linkify compatibility; `react-native-markdown-display@7.0.2` is pinned via override to `markdown-it@15.3.0` (verified against its parser/linkify usage). Do not force an unverified major version.
- Review dependency advisories against the lockfile and the affected runtime or build path before
  changing dependency versions.

## Dependency updates

Dependabot proposes grouped updates each week. It leaves the versions of Expo, React and React Native
packages alone, because an Expo SDK decides them: update those with `npx expo install --fix` in `app/`.
Security fixes are proposed for all packages if the repository has Dependabot security updates on.

`npm run audit:packages` lists known advisories in the lockfile and runs on GitHub every week. Fix one
with `npm update <package>`. If no fixed version fits, add the advisory with the reason to
[audit-accepted.json](../tools/audit-accepted.json). Do not run `npm audit fix --force`: it can downgrade
Expo by several SDKs.

## Change workflow

1. Read the applicable ADR, design or protocol observations. Consult the relevant section of
   [PLAN.md](../PLAN.md) when the task depends on scope, an owner decision or an implementation
   constraint. For deployment work, follow the [machine rules](../PLAN.md#4-rules-for-the-implementing-agent).
2. Keep changes scoped; verify internal gateway assumptions with an owned fixture before relying on them.
3. Run affected checks. For code changes, run strict types and applicable contract and native checks.
   Obtain independent review for consequential changes and repair demonstrated failures.

Keep local agent planning drafts in ignored `.hermes/plans/`. Save agreed plans meant for
the project in [docs/plans](plans/).

For a release, update app.json version/versionCode, app/package.json version and lockfile
metadata together. Commit, push and merge the release source into `main`. Record source and
artifact identity, verification, worktree closeout (`npm run worktree:list`) and remaining owner
acceptance. Update status, changelog, release record and relevant ADR. Install only within
owner authorization. Follow [release and worktree closeout](../AGENTS.md#release-closeout) and
[worktree cleanup](../AGENTS.md#worktree-cleanup). A release is not complete while its source is
unmerged or its temporary worktree remains.

After a Hermes update, point `HERMES_SOURCE` at the matching source checkout and run
`npm run check:contract`. If updating the vendor snapshot, run `npm run sync:contract`, review the
diff and provenance, typecheck, test and use the attended smoke procedure against the intended
gateway. [Protocol package guide](../packages/hermes-protocol/README.md)
