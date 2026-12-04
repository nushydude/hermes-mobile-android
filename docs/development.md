# Development and release workflow

Run commands from the repository root. Windows APK packaging uses PowerShell 7 (`pwsh`).
See [PC setup](../PC_SETUP.md) for gateway setup and [verification](verification.md) for test selection.

## Toolchain

The app uses Expo SDK 58, React Native 0.88.1 and React 19.3.0 with TypeScript and npm workspaces.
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

Bootstrap checksum-verifies downloads, installs command-line tools under ignored `.toolchain/`
and accepts SDK licences. `install-sdk.ps1` requires exactly one authorized device and installs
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

Default APK builds run guarded Expo prebuild for the ignored `app/android/` tree. A missing tree
is generated, a valid tree is refreshed in place, and a malformed tree is rejected. Use a fresh
checkout when you need to regenerate from the template. Expo discovers the local modules by
autolinking. Keep manifest changes in config plugins and Android implementations in local modules.
Treat the separate Hermes source checkout as read-only when updating the contract.

Add `-SkipPrebuild` to the Preview command only when the generated tree already matches the app
config, dependencies, autolinking and version metadata and includes the Preview signing plugin.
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
as the comparison for an update. A fresh checkout or a different machine may generate a different
key. Store signing material securely outside Git and keep it outside directories that prebuild or
cleanup can remove. Dedicated production signing would need a migration decision covering in-place
updates and retained local data. [ADR 0010](adr/0010-android-packaging-and-signing.md)

Before installation, verify APK signature/certificate, application ID/versionCode/versionName,
embedded JS, TLS settings, permissions, native share export and the single required icon font.
Use `adb install -r`; never uninstall/clear data to force an update. Wait for Success after any
owner-side Play Protect step. [APK verification](verification.md#apk-checks) · [Release records](releases/README.md)

## Compatibility constraints

- Keep the Room constructor R8 rule in app.json; it repairs the observed notification startup crash.
- Keep `RECORD_AUDIO`; image-picker's microphonePermission=false can remove it globally.
- Voice background recording/playback remain disabled; only remoteMessaging is declared as a foreground service.
- Import Ionicons directly; the vector-icons barrel previously bundled unnecessary fonts.
- Preserve MarkdownIt/linkify compatibility; do not force an incompatible transitive major version.
- Review dependency advisories against the lockfile and the affected runtime or build path before
  changing dependency versions.

## Change workflow

1. Read the applicable [ADRs](adr/README.md), design and protocol observations.
2. Keep changes scoped; verify internal gateway assumptions with an owned fixture before relying on them.
3. Run the checks that cover the change and record what they establish. Use independent review for
   consequential changes.
4. For packaging a new version, update `app/app.json` version and Android versionCode,
   `app/package.json` version and its lockfile entries together.
5. Build with the Preview command and signing inputs above. Verify APK identity, permissions and signer before an
   owner-authorized in-place install.
6. Record the commit and any build patch, artifact digest, checks, installation, teardown and open
   acceptance in the [release record](releases/README.md). Update the changelog and affected guides.
7. After merge, close any temporary worktree made for the change from another checkout with a
   current `origin/main` using `npm run worktree:close -- "<worktree path>"`. Record either verified
   removal or the specific blockage. [Worktree closeout](../AGENTS.md#post-merge-worktree-cleanup)

After a Hermes update, point `HERMES_SOURCE` at the matching source checkout and run
`npm run check:contract`. If updating the vendor snapshot, run `npm run sync:contract`, review the
diff and provenance, typecheck, test and use the attended smoke procedure against the intended
gateway. [Protocol package guide](../packages/hermes-protocol/README.md)
