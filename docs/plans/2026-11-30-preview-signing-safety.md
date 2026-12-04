# AUD-401 · Preserve the Android Preview signing identity

Agreed for execution on 30 November 2026 through the owner's invocation of this plan. Baseline is the active `main` checkout at `a193c94fd624fe175ba3dce8cc2807ad5ffc85a1` with existing local changes. The same clean-by-default packaging path was present in local `origin/main` at `b52d802`. [Audit finding](../audits/2026-11-30-active-checkout-audit.md#aud-401--default-apk-packaging-can-remove-the-preview-signing-key)

## Result

- Packaging, Android checks, and the app's prebuild and run scripts share the existing Expo structural guard. A missing tree can be generated, a valid tree is refreshed in place, and a malformed tree is rejected before Expo can clear it. Use a fresh checkout for intentional regeneration. `-SkipPrebuild` requires a structurally valid tree matching the current inputs, with Preview signing wiring present for Preview builds.
- Preview reads the existing signing identity from a protected keystore outside the checkout. The operator supplies the independently known public SHA-256 certificate fingerprint. The Expo config plugin wires Preview signing into the generated Gradle project. Debug and native checks use development signing.
- The packaging command verifies the signature and expected certificate on the staged APK before replacing the fixed Preview artifact. Any failure leaves the previous artifact available and tears down the staging file.

## Execution and acceptance

1. Reuse the Expo path checks in `tools/android/check.ps1`, pin invocation to the workspace Expo CLI, and route the Android app aliases and packaging through the same preflight. Test missing, valid and malformed trees, sentinel preservation, refresh and skip behavior.
2. Add durable Gradle signing wiring using the existing debug-key format and a local key path. Require the explicit certificate fingerprint and validate the staged file with SDK `apksigner`. Exercise a matching synthetic signer, unavailable inputs and tool, unsigned and mismatched candidates, verifier failure and final move failure. Check that a fresh generated tree can use the same synthetic signer. Confirm applicability with an independent source and test review.
3. Document preparation, guarded commands, failure behavior and recovery in the development and verification guides. Keep the existing release candidate and key material outside the remediation fixtures. On a separately authorized release build, verify the exact package and version, signer, artifact hash and final teardown, and record the result. The owner must make the existing matching signer locally available and confirm a recoverable backup before that release proof. Source remediation, local synthetic verification and documentation are in scope for this invocation. Release, install, publication and remote changes require their own authority.

Planning rechecked the installed Expo CLI, generated Gradle signing references, both packaging entry points and the current native structure using Expo's read-only resolvers. The current structure passed. Release identity has yet to be verified on a new APK. This change is build tooling and has no visual design deliverable.

The main chat owns integration and verification under `$orchestrate`. Proposed roles are GPT-6.2 Sol Medium for main, GPT-6.1 Terra High for implementation and GPT-6.2 Sol Extra High for independent code review. Run focused host fixtures and record exact teardown per [repository instructions](../../AGENTS.md).

## Execution record

The local source remediation and documentation are implemented. The Terra High implementor produced the guarded tooling and host fixtures. The Sol Extra High reviewer found that ordinary Expo runs could inherit the Preview key path, including under mixed-case Windows environment names. The final re-review cleared the case-insensitive isolation repair. Real-tool checks also informed two corrections. The Expo manifest resolver returns a path even for a missing file, so the shared preflight now reads it. SDK Build Tools 37 can report a version-prefixed signer record, which the verifier now accepts alongside the older format.

- `npm run test:android:cleanup` passed all five fixture tests with local loopback access. The affected preflight test was rerun after the final environment filter change.
- Offline Expo generated a synthetic native tree, refreshed its version metadata, preserved its sentinel, kept a single signing config block, and refused a tree with a missing manifest.
- SDK Build Tools 37 accepted a matching synthetic APK and rejected mismatched and unsigned inputs in the packaging runner. Both rejections preserved the previous APK. The SDK fixture substitutes the Gradle artifact step.
- The test runner stopped its synthetic listener. The isolated Android and signing fixtures were removed. The reproducible smoke scripts remain under the ignored `.artifacts/` directory.

The separately authorized full Gradle Preview build passed. The protected key matched the recorded installed lineage, and a restored copy of the backup signed a verification fixture. The APK was validated and retained locally. [Build record](../releases/2026-11-30-aud-401-preview.md)

AUD-401 was then applied to the hash-verified 0.3.13 source and built as Preview 0.3.14 (21). That build passed signing and package checks, then updated the owner's Pixel in place. The installed APK hash matched and Android retained both app-data directory inodes. [0.3.14 build and install record](../releases/0.3.14.md)

GitHub prerelease `v0.3.14` was published from the exact build source and verified APK. [Publication record](../releases/0.3.14.md#publication)
