# Verification and acceptance

Host tests, gateway probes, installation and phone acceptance establish different things.
This distinction is part of the release process; see [current status](STATUS.md).

## Automated checks without a phone

With Node.js 24, Python 3, PowerShell 7 and an [Android toolchain](development.md#toolchain), run:

```sh
npm ci
npx playwright install chromium
npm run test:offline
```

The aggregate runs cleanup-script tests, type and format checks, host suites and the benchmark.
It then builds and tests the Web export, bundles Android JavaScript and runs native Android checks.
The [CI workflow](../.github/workflows/ci.yml) splits these steps across host, browser and Android jobs.
CI also checks the release APK on `main`, on manual runs, and on pull requests that change native
configuration, local modules or dependencies.
The checks use synthetic data. Initial provisioning may download dependencies, browsers and SDK tools.

| Command | What it verifies |
| --- | --- |
| `npm run typecheck` / `npm run format:check` | Check TypeScript workspaces and the configured first-party JavaScript/TypeScript formatting scope. |
| `npm run lint` | Check the rules of React hooks and a few imports with Oxlint ([`.oxlintrc.json`](../.oxlintrc.json)). Give the reason beside a rule that you turn off for one place. A comment that turns off nothing fails too. |
| `npm run backlog:check` | Validate [`BACKLOG.md`](../BACKLOG.md) structure, unique `BL-###` IDs, and allowed field values (also exercised by `npm run test:host`). |
| `npm run test:host` | Run protocol, app, preference, plugin and host-tool suites with fixtures. |
| `npm run bench` | Measure deterministic cache and state work using a synthetic app manager workload. Fails when a number clearly differs from the [baseline](../tools/bench/README.md). |
| `npm run test:android:cleanup` | Exercise emulator and Gradle cleanup commands with test substitutes. |
| `npm run web` | Serve the Expo browser fixture on localhost with live reload. Stop it with Ctrl+C when finished and verify the server stopped. |
| `npm run build:web` | Export the browser fixture to `.artifacts/web`. |
| `npm run test:web` | Build the site into `.artifacts/web`, serve it on loopback and exercise the shared Home, Chat and Settings screens. Failure traces and screenshots are in `.artifacts/web-test-results`. |
| `npm run build:android:bundle` | Export the Android JavaScript bundle and assets into `.artifacts/bundle`. |
| `npm run test:android` | Generate or refresh the Android project and run the JVM suites of the five local modules. The Place Visits database tests use Robolectric with a real SQLite database. The end of the output counts the tests in each class. |
| `npm run test:android -- -Offline` | Run the same Android tasks with cached tooling and dependencies. Add `-SkipPrebuild` to leave the generated Android project unchanged; the run stops if that project is out of date. |
| `npm run test:android:release` | Build the shrunk arm64 release APK without the Preview key, and fail when it does not match the [release contents](#release-contents). |
| `npm run android:check-apk` | Make the same comparison for a finished APK: `.artifacts/hermes-mobile-preview.apk`, or another one after `-- -ApkPath <path>`. Takes a few seconds and changes nothing. |
| `npm run android:preview` | Package a standalone arm64 Android Preview APK on Windows. See [signing](development.md#signing-and-update-identity) before building for an existing install. |

Android checks and APK builds use a single-use Gradle JVM and compile Kotlin in-process so
their JVMs exit after the run. Standard Android checks run without a device. If you started an
emulator for a test run, pass its exact local adb serial to close it on success or failure.

```powershell
npm run test:android -- -Offline -EmulatorSerial emulator-5554
```

For teardown after separate device tests or older Gradle runs, use the appropriate command below.
Run the Gradle cleanup after all builds sharing the workspace Gradle home have finished.

```powershell
npm run android:cleanup -- -EmulatorSerial emulator-5554
npm run android:cleanup
```

The emulator command targets one local serial and verifies both adb disconnection and console
shutdown. Gradle cleanup targets matching daemons using the workspace-local `.toolchain/gradle`
home. In the runner's teardown, confirm the resources it started have exited and record the
result. Preserve shared processes, the adb server, SDK, AVD data, caches and APKs.
[Test and build teardown](../AGENTS.md#test-and-build-teardown)

### Browser scenarios

| URL path | Scenario |
| --- | --- |
| `/` | Sessions, text and image drafts, and failed work. |
| `/?scenario=not-started` | A new chat that failed to start: Home row, Retry and Discard. |
| `/?scenario=setup` | Connection setup, with another gateway's saved data. The token `good` connects. The page event `hermes-fixture-scan` with the text of a code stands for the camera. |
| `/?scenario=token-rejected` | A rejected token: Retry and connection setup on Home and in a chat. |
| `/?scenario=approvals` | Approvals with each risk level and a question, answered from Chat or the Inbox. Add `&limits` for requests that run out of time, `&questions` for three questions that are locked one by one, `&jobs` for an approval of two scheduled jobs, `&files` for two changes of files, or `&unconfirmed` to keep an answered request until the page event `hermes-fixture-prompt-gone`. |
| `/?scenario=gateway` | Models, changes, checkpoints and Ops, answered by a stand-in for Hermes that keeps its own data (`app/src/state/previewGateway.ts`). The page event `hermes-fixture-request` tells of each change that the app asked for, and `hermes-fixture-event` gives the chat an event of the gateway. |
| `/?scenario=lock`, or `&lock` after another scenario | The app lock, turned on. The page event `hermes-fixture-lock-answer` with `true` or `false` stands for Android's answer. |
| `/?scenario=broken-chat` | A chat whose screen fails until `hermesFixtureRepaired` is set, and one message that always fails. |
| `/?scenario=long-chat` | A chat of 80 messages to search in. The first 30 load later. |
| `/?scenario=long-output` | Tool output of 5,000 lines, a wide and a narrow table, and code with long lines. |
| `/?scenario=many-chats` | 450 stored chats, of which Home loads 200 at a time. |
| `/?scenario=queued-edit` | Two queued messages to edit, cancel or replace. Add `&many=1` for five, or `&unknown` for one that Hermes may have started. The page event `hermes-fixture-queue-start` starts the first one. |
| `/?scenario=recovery` | Local work outside the loaded session inventory. |
| `/?scenario=streaming` | A reply that streams in. The page event `hermes-fixture-delta` adds text, and `hermesFixtureRenders()` counts renders. |
| `/?scenario=refused` | A message and a queued edit that Hermes refused. |
| `/?scenario=saved-images` | A chat restored from the phone, whose images are not saved, and one loaded from Hermes. |
| `/?scenario=transcript-history` | Sample chats with earlier transcript pages. |
| `/?scenario=typed-audio` | Typed-reply audio controls backed by synthetic playback. |
| `/?scenario=places` | Place Visits. Add `&recovery=sync` or set the recovery value to `connection`, `permission`, `pairing`, `capture` or `tls`. With `&silenced`, Android shows no notifications. |

The page event `hermes-fixture-back` stands for Android Back, and `hermes-fixture-share` for a share
from another app. In a voice conversation, `hermes-fixture-microphone` sets what the microphone hears.
`hermes-fixture-audio` with `ready`, `fail` or `finish` moves the playback of a reply on, and the
preview reports what it speaks with `hermes-fixture-spoken`. With `&writes` in the gateway scenario, the
test writes the reply with `hermes-fixture-event`. With
`&offline`, every other answer to a request, cancel, branch, export and list of commands fails. With
`&steps`, starting a chat and uploading an image wait for the page event `hermes-fixture-step` with
`create` or `upload`. The preview draws Android's own dialogs itself, so tests find them by the role
`dialog`. These scenarios exercise shared screen behaviour with in-memory adapters. The browser suite uses
a fresh loopback server on port 4173 and fails on unexpected external requests, WebSockets,
uncaught browser exceptions or console errors. Android runtime acceptance covers location after
reboot, permissions, native audio, share intents and TalkBack.

The [source audit](audits/2026-11-29-source-audit.md) has checks at these boundaries.

| Finding | Automated verification |
| --- | --- |
| AUD-010, AUD-002, AUD-003 | Android capture generation, transport and enrollment checks, plus browser recovery, retry and consent scenarios. |
| AUD-004 | Host inventory and recovery tests plus a browser journey that opens saved work from Home. |
| AUD-005, AUD-006 | The benchmark and the native Android job in the verification workflow. |
| AUD-007 | Host checks of setup credential guidance and the QR command's terminal guard. |
| AUD-008 | Android JVM tests for aggregate inbox accounting and free-space controls. |
| AUD-009 | Browser bounds and accessibility state checks at 320 px portrait width. |

## Host checks and contract drift

From the repository root:

```powershell
npm run typecheck
npm run test:host
```

Host tests cover transport/state, helpers, voice/resource ownership, notification adapters and
PC hook logic with fixtures. The aggregate also includes incoming-share manifest plugin checks
and smoke-fixture ownership tests. It does not contact the gateway or drive the phone.

Contract drift is a separate local check: `npm run check:contract` reads an external Hermes
source checkout. Set `HERMES_SOURCE` if it is not in the default location; a missing checkout is
not a successful drift check.
Dependency/bootstrap tools may need network access independently of the test traffic.

Use `npm run test:android` for the Sharing JVM tests. Use a handset to verify
intent delivery and URI grant lifetime.

## Release contents

The release build, the Preview build and `npm run android:check-apk` all make this check. It fails when:

- the application ID or version differs from `app/app.json`, or the processor type is not arm64;
- there is not exactly one signer, or it has another certificate than the expected one;
- the APK is debuggable, for tests only, or could send unencrypted traffic;
- the permissions, the components that other apps can start, the actions, links and share types these
  accept, the foreground services or the bundled fonts differ from
  [`release-expectations.json`](../tools/android/release-expectations.json) in either direction;
- the JavaScript bundle or a native library is missing, or shrinking removed a constructor that a
  library calls by name.

To accept a change, edit the list with the reason the app needs it. Add a class to `constructors` when
a library creates it by name.

`npm run test:android:release` takes several minutes and needs the NDK. The APK is signed with a
development key, so do not install it over the Preview app.

The check reads the APK. It does not start the app, so a release still needs the
[APK checks](#apk-checks) and a phone. The Android Keystore, geofences and scheduled work also
need a phone.

## Performance capture

`npm run bench` prints host counts (cache writes, characters serialized, live-text work) for the
state manager; see [the benchmark guide](../tools/bench/README.md). It needs no phone. Phone
captures add frame times and the app's own timings. They need an owner-authorized Preview install.

1. Open **Settings → About → Diagnostics** and turn on **Collect response timings**. The switch is remembered across
   restarts (the timings are not), so to capture `cache_restore_ms` and the first
   `connect_ready_ms`, force-stop and reopen the app with it on. Changing gateway clears timings
   and pauses collection until the next start or toggle.
2. Before each scenario, reset frame statistics:
   `adb shell dumpsys gfxinfo net.taild39a23.hermesmobile reset`
3. Run one scenario, then save
   `adb shell dumpsys gfxinfo net.taild39a23.hermesmobile framestats` to a file under
   `.artifacts/perf-capture/<date>-<build>/`:
   - **Typing:** type 200 characters into the composer of a chat with at least 50 loaded rows.
   - **Streaming:** ask for a reply of about 4,000 characters and keep the chat open until it
     completes.
   - **Opening:** from Home, open five different chats in sequence, returning to Home between them.
4. Return to **Settings → About → Diagnostics**, tap **Copy response timings**, and save the
   clipboard next to the frame file. It holds trace stages, duration samples (`persist_ms` with payload size,
   `session_open_ms`, `connect_ready_ms`, `cache_restore_ms`) and render counts for Home, the chat
   screen, timeline items, the live message and the composer. Turn the switch off and on to clear
   it between scenarios.

Summarize timings with `node tools/smoke/timing-summary-cli.mjs` (see the
[smoke guide](../tools/smoke/README.md)). Record the build, device and scenario with each capture.
Frame statistics and timings never include message text; check before attaching any other log.

## Explicit live gateway checks

These use the real gateway; read the [smoke guide](../tools/smoke/README.md) before running them.

| Command | Effect |
| --- | --- |
| `npm run probe:package` | Read-only inventory/resume/detach of an idle Desktop session; no submission. |
| `node tools/smoke/model-options-probe.mjs` | Read-only catalog/metadata checks; compiled protocol runtime must exist. |
| `node tools/smoke/reasoning-picker.mjs` | Creates/resumes/mutates/archives owned idle fixtures; no LLM turn. |
| `npm run probe:app` | Runs text turns and image upload/readback on owned fixtures, then archives them. Native adapters are mocked. |
| `npm run probe:rename` | Creates and renames an owned idle fixture. Archives it unless `HERMES_MOBILE_KEEP_RENAME_TEST=1`. |
| `npm run probe:recovery` | Creates fixtures, deletes one and tests reconnect/receipt behaviour; remaining fixture archived. |
| `npm run smoke` | Attended protocol exercise, with real prompts/uploads; separate Desktop/approval checks required. |

Audio/latency probes also perform real HTTP/provider work and may create/submit to owned sessions.
They are not passive health checks and must not be run as a docs-link test. Preserve failures and
cleanup records. Read only the needed deployment-token assignment privately; never dump .env,
read auth.json, print raw credential-bearing errors or mutate personal sessions.

## APK checks

The [guarded Preview command](development.md#build-modes) compares the staged APK with the
[release contents](#release-contents) before it replaces the previous Preview. It prints the application
ID, version, size, SHA-256 and signing certificate as a table for the release record.

If you retain or install a copy, check that exact file from the checkout it was built from:

```powershell
npm run android:check-apk -- -ApkPath '<path to the APK>'
```

The expected certificate is the one of the installed Preview. Use `-ExpectedSignerSha256` for
another one.

The check does not start the app or look for credentials. Scan the APK for credentials separately,
and output match counts only. Record source identity, results and verified teardown. Keep local
evidence under `.artifacts/` and portable facts in [release records](releases/README.md).

## Place visits pilot

`npm run test:android` runs the Place Visits tests, including the databases, with synthetic data.

On an authorized staging handset, the owner's pilot checks credential storage in the Android
Keystore, Android permission changes, real arrival and exit, offline catch-up, pause, reboot, Doze,
force-stop recovery, and battery use with recording off and on. Its staging Dashboard uses a temporary
store and the versioned pairing and ingest paths.
See the [agreed pilot and release order](plans/2026-11-27-place-visits.md).

For the commute brief, turn on both directions for one saved place, leave an approval waiting and close
Hermes. Leave the place and come back after more than half an hour. Each trip gives one notification with
the right count and time, about five minutes after the arrival, and it opens the Inbox. Walk around the
edge of the place, and restart the phone at the place: no second notification comes. Answer the approval
on the PC and leave with Hermes still closed: the brief says when the count was last known. Open Hermes
before the next trip, and none comes. Then block notifications, and separately location in the
background, and check what Settings says.

## Installation

An owner-authorized `adb install -r` Success proves package installation/update, not runtime flows.
Play Protect is an owner-side step. Preserve data and signing identity; do not uninstall to bypass
an update failure. The owner requested to perform device behaviour testing personally.

## Owner phone checklist

- Cold start: cached readable list, connection recovery and quiet grace.
- Open a chat and use Android Back to return to the sessions list. Check that Back dismisses the
  keyboard or an open sheet first and follows Android's default behavior from the list.
- **Disconnect and erase** in connection setup, with a draft and a shown alert: both are listed or removed,
  the monitor notification disappears, and setup opens. Connect again and check that chats load.
- Three concurrent sessions; no stream loss while switching; Desktop-phone handoff both directions.
- Long-press actions, exact selection/quotes, loaded-message Find and long-chat scrolling.
- **Undo last turn…** and **Try again…** on a message of the last turn, with the same chat open on the PC: the turn
  goes on both, the text returns to the message box or is answered again, and earlier messages stay. Repeat undo
  with an image message, a skill command and after Compress.
- A chat with earlier history retains its visible messages as rows load. The control disappears
  at the final page. Check inline sent images and caption preservation for unavailable legacy images.
- Text/image drafts across navigation/restart; filters/counts including image-only drafts.
- Growing composer, keyboard, large text, touch targets and TalkBack labels.
- Camera/gallery and cold/warm Android shares, multiple images, HEIC, offline/cancel recovery and correct recipient.
- A PDF, a text file and a link shared from other apps, also after a restart without a connection, and **File from
  this phone** with a file on the phone and one in the cloud. Hermes can read the file that the draft names.
- Explicit model/provider/reasoning choices, effective effort, deferred change and favourites after restart.
- Hands-free calibration, speech/pause feedback, automatic exactly-once send, quiet/noisy rooms and fallback.
- With **Start speaking early** on: a long reply starts before it is complete, a turn with tools speaks its
  remarks, nothing is spoken twice or cut at a joint, code is not read out, and a tap silences the rest.
- Long wait for a voice reply, matching reply playback, controls, headset routing and background/navigation cleanup.
- With **Read typed replies aloud** enabled, check the compact controls, composer focus and TalkBack
  focus after stopping reply audio. Check that a stopped turn produces no auto-play.
- Local notifications while backgrounded/locked, deep links and channel/watch settings. On an approval alert,
  **Review** opens the chat at the request and **Deny** denies it. Check both with the app open on another
  chat, in the background and closed. Android may ask for an unlock before either action. **Deny** after the
  request was answered elsewhere shows **Nothing to deny**. A tapped alert opens its chat once: go to another
  chat, leave the app with Back and open it again from the launcher.
- A password, secret or code request while the app is in the background: one alert that names only the chat,
  opens the request, and disappears after an answer or when the agent stops waiting. Repeat with the app
  open when the request arrives, then lock the phone. If the connection drops while a request waits, record
  whether the gateway asks again and alerts a second time.
- **Settings → Chats → App lock**: turning it on and off asks for the fingerprint or PIN. With it on, a cold
  start, an alert tap, a share and a return after a minute ask before anything shows, also with a sheet open.
  A return within a minute, or from the photo picker, does not. Cancel leaves an **Unlock** button. The app
  switcher shows no chat, and a screenshot still works (Android 13 and later). Record the screen for a return
  after a minute with a sheet open and with a confirmation such as **Delete** open: no picture shows them
  before the lock, and both are there again after it. Also change the font size while Hermes is open.
  Lock while the keyboard on the screen is open: it closes, also after the return. With a connected keyboard,
  Tab and typing do not reach what is under the lock, and typing goes on in the same field after it.
- Password, secret and 2FA requests: the prompt names the chat and command, the keyboard opens without hiding
  **Submit**, **Show the chat** and Back leave a bar with **Answer** above the chat, and TalkBack reads a second request when it replaces the first. Decline a
  `sudo` request and record whether the waiting command on the PC stops, fails or asks again.
- A task given to another agent that fails: one alert from the PC with Hermes Mobile closed, and one in all with
  it connected.
- PC/ntfy with Hermes Mobile closed, request resolution/clear, path overlap and Windows logon startup. With
  **Always** on:
  - Turn Tailscale off on the PC. The phone gets no network event, so this tests the native ping: within about
    two minutes **PC alerts** must show **Not connected since**. Turn it on again and check that an alert sent
    meanwhile arrives.
  - Restart Tailscale on the phone and check that a PC alert sent afterwards still arrives.
  - Leave the phone awake and idle on an open chat for ten minutes. The chat must stay connected and
    **PC alerts** must still show the same connection time.
- Network loss/reconnect, offline outbox, replay gaps and uncertain-delivery recovery.
- Gateway restart recovery only in an owner-approved restart window; never restart just to complete this checklist.

Owner reports establish only the exercised flow. Record build, date, steps, expected/actual result
and any failures rather than marking a whole milestone accepted after an APK installs.
