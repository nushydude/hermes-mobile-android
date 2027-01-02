# Changelog

Version numbers identify the Android app. Artifact identity and acceptance are in the
[release records](docs/releases/README.md).

## Unreleased

## 0.5.1 (31) - 2 January 2027 preview

- **Keyboard clears the message box:** Fixed `KeyboardAvoidingView` on Android edge-to-edge so `ChatScreen` and `SetupScreen` pass the top safe-area inset as `keyboardVerticalOffset` inside `AppLockCover`, keeping the composer pill above the keyboard.
- **Clearer "Since you left" catch-up:** Stopped treating paginated history (>200 older chats) as a coverage warning, rewrote gap notices in plain English, kept the warning box visible when refreshing active chats fails, capped **Check missing chats** retries to 12 chats at a time while preserving roster errors, and switched unsupported-gateway rows from no-op **Retry** to **Open chat**.
- **Dependency, Expo SDK 58, and Actions updates:** Updated GitHub Actions (`checkout` v7.0.1, `setup-node` v7.2.0, `setup-python` v7.1.0), dev tooling (`typescript` 7.1.2, `vitest` 5.1.2, `oxlint` 1.100.0, `prettier` 3.10.3, `@playwright/test` 1.66.1, `@types/node` 26.6.12), `markdown-it` 15.3.0 (removing `@types/markdown-it`), Expo SDK 58 packages with `react-native` 0.88.2 and `@types/react` 19.3.4, and scoped overrides for `ua-parser-js` 1.0.42 and `ws` 7.5.16 (0 open advisories).

## 0.5.0 (30) - 27 December 2026 local preview

- **Voice conversation goes on (BL-138):** When the app missed the end of a reply, for example after a lost connection, **Resume** works again as soon as Hermes is done. Before, you had to leave the voice screen and start again.
- **Chats, not sessions (BL-137):** The app calls a chat "chat" everywhere, also in the Inbox, Changes, Context, Ops and error messages. Before, many texts said "session".
- **Shared images upload once (BL-136):** When one image of a share fails, the next try uploads only the images that are missing.
- **Erase takes the pictures too (BL-135):** **Disconnect and erase** now also deletes the pictures and lists that Android kept so that it need not load them again.
- **Private files stay private (BL-134):** A share from another app can no longer name a file of Hermes Mobile itself. A chat that you shared as a file still works.
- **Fewer PC alerts (BL-133):** When Hermes gives parts of the work to other agents, the PC no longer sends an alert each time one of them finishes. You get one when the answer is ready, and one when a part fails. Copy the `phone-notify` folder to your Hermes home again to get this.
- **Names of chats (BL-132):** A chat without a title is "Untitled chat" everywhere. Ops names the chat of a process, and says in plain words what still runs after you stop it.
- **Unfinished prompts stay (BL-131):** A saved prompt that you were typing is still there when a notification opens another chat or Home. Open **+** → **Saved prompts** again to go on.
- **Cancel an upload (BL-130):** While images or a file from **+** go to the PC, the **+** button is **Cancel upload**. When a file or an image fails after you went to another chat, a message says so and names the chat. Before, nothing told you.
- **Speech while Hermes writes (BL-006):** A trial, off at first: with Settings → Chats → **Start speaking early**, a voice conversation speaks while Hermes is still writing, and you also hear what it says between its steps. You hear nothing twice unless Hermes writes it again, code is not read out, and the app says so when Hermes changes something that it already said. A tap on the orb silences the rest of the turn. In every voice conversation, **Resume** now says when Hermes is still working, and the app waits up to four seconds, not less than one, for the chat to be ready before it pauses.
- **Commute brief (BL-005):** Settings → Place visits → **Commute brief** can send you a notification with how many items need you when you arrive at a saved place or leave it. You choose the direction for each place, and it is off at first. It shows only counts that the phone already has, says when they are old, and stays quiet when nothing waits. It waits for a check on the phone.
- **Files and PDFs from the phone (BL-004):** **+** → **File from this phone** copies any file up to 16 MB to the PC and names it in the draft, so Hermes can read it. PDFs, text files and JSON files can also be shared from another app; you see the name, the size and the start of a text, and nothing is copied before you tap **Copy to PC and add to draft**. Both are new and wait for a check on the phone.
- **Approvals with context (BL-001):** Each approval now names the project and model of its chat, and says how the last tests or other checks ended: passed, failed, out of date, only a part, or none that Hermes knows of. **Ask a question** asks about a request without allowing or denying it. **Changes** asked about the wrong folder before and now shows the same result. When a request is answered on the PC, a late tap in the chat no longer reaches the next one.
- **Delivery history (BL-002):** Chat settings → **Delivery history**, or a tap on the state of a message, shows when each message from this phone was saved, sent and confirmed, and which one is safe to send again. When the connection drops at the wrong moment, the app says that the message may have arrived instead of guessing. A queued message that is cancelled no longer clears the answer that is still being written.
- **Faster sending with long chats (BL-003):** Each small change wrote every chat on the phone to storage again. Now only the chat that changed is written, so the time to send a message no longer grows with the length of your chats.
- **Proposal for a private signing key (BL-080):** The key of the Preview builds is the public debug key of Expo, so Android cannot tell an update by someone else from a real one. ADR 0016 proposes a private key and a change to it that keeps the data on the phone. Nothing changes until the owner decides.
- **Skills with images (BL-129):** A skill or another `/command` now also works while images are attached. The images go with a skill or a command that sends a message, and stay in the draft for the others. Before, Hermes got the command as plain text and did nothing with it.
- **Plainer words (BL-128):** Requests in the Inbox and in rooms of Ops say in plain words what happened to an answer and what to do next. A search on Home says when there are more matches than the 50 chats that it reads.
- **Text stays as Hermes wrote it (BL-127):** Chat messages no longer turn `--` into a dash, `(c)` into a sign or straight quotes into curly ones. A command in plain text could not be copied from the screen before, because it had changed.
- **Approvals of a file show the change (BL-126):** When Hermes asks before it writes to a file, the request shows the file and the lines that change, in the chat and in the Inbox. Before, it showed a part of the change as plain text, or only the name of the file.
- **Postponed model changes (BL-125):** A model chosen while Hermes works applies after the turn. When Hermes then wants a confirmation, or refuses the model, the chat now says so and offers the change again. Before, the old model stayed without a word.
- **Paused queue (BL-124):** After a Stop on the PC, the chat says that the queued messages are paused, with a **Resume queue** button. Stop on the phone now does the same as on the PC: it also pauses the queued messages and a running goal. Before, Hermes went on with the next queued message. An older Hermes works as before.
- **Current Hermes protocol files (BL-095):** The app uses the protocol files of the Hermes version of 27 December 2026. Nothing changes in the app by itself. A vendored file that the app never used is gone.
- **Recent chats outside the app (BL-075):** Turn on **Show chat names** in Settings to open a recent chat by holding the app icon, or to share from another app straight to a chat. The same switch shows chat names in the widget. It is off at first, and app lock does not hide these names.
- **Archived chats on the phone (BL-093):** **Archived**, next to the filters above the chat list, shows the chats that are archived in Hermes. You can search them by title, open one, or put it back into the chat list.
- **See what uses the most (BL-074):** Ops → **Usage** now lists the chats and projects that used the most tokens, with their cost where Hermes knows it. It looks at the 200 chats that you used last, and a tap opens the chat. For a chat that Hermes compressed it says "at least", because Hermes then reports only the first part.
- **Voice conversation (BL-110):** Recording is behind one small module, with a synthetic microphone for the browser preview. A browser test talks hands-free, also without permission, with a recording that cannot be read, a message that cannot be saved, an interruption and silence.
- **Shares from other apps (BL-109):** When a share goes to a new chat and the rest fails, the next try uses that chat instead of starting one more. The browser preview shows the share sheet, with a test for a text, an image, a cancelled upload and a discarded share.
- **New chat (BL-111):** The header names the chosen model while the chat still starts. A browser test starts a chat with a workspace, a model, an image and a first message, also when Hermes cannot be reached.
- **Find in chat (BL-106):** A jump to a message that the list has not drawn yet could end a screen away from it. It now aims again when the rows around the message are there. A browser test steps through the matches of a long chat and loads earlier messages.
- **Browser journeys (BL-105):** A test runs and pauses a scheduled job, stops processes, answers the approvals of a room, stops the room, and pauses new agents, each with its confirmation and with a connection that drops.
- **Browser journeys (BL-104):** A test reviews the changes of a chat, turns the edit guardrail on and restores a checkpoint, also when Hermes refuses or cannot be reached.
- **Browser journeys (BL-107):** The browser preview has a stand-in for Hermes that keeps its own data (`?scenario=gateway`). A test chooses a model and a reasoning level with it, also when Hermes asks first or cannot be reached. A model that cannot be changed now shows the reason.
- **Android build tools (BL-121):** Checking an APK now works when its path contains a percent sign or an ampersand, and a log that a crashed Java process left no longer stops `-SkipPrebuild`.
- **Missing PC alerts (BL-120):** When the app reaches Hermes but not the ntfy server on the PC for two minutes, Home says so and opens the settings. Nothing restarts that server after a crash, so its alerts could stay away without a word.
- **Linter (BL-077):** `npm run lint` checks the rules of React hooks, also in CI and in `npm run test:offline`. It also stops an import that would pack every icon font into the app.
- **Small gaps closed (BL-119):** "Could not start" goes away when a tap on a notification starts the app. Answers to `/btw` and alerts stay when a chat gets a new ID. The chat still shows that an image uploads after you look at Setup. A setting that could not be read at first is shown everywhere as soon as it can be. Messages wait at most 30 seconds for a change of mode that Hermes does not answer.
- **Chat list up to date (BL-118):** When you changed something while the list was loading, the app dropped the answer and did not ask again. It now does. It also saves the list only when something in it changed.
- **Room for the messages (BL-117):** Notices above the messages of a chat now scroll when space is short, so that the messages keep at least a third of it. With large text, **Changes** and **Context** make room while the keyboard is open.
- **Clearer small texts (BL-115):** Home says "3 need you". When Hermes had just started a message that you cancel, the app says that it stopped the work. Changes shows what a renamed file was called before. A screen reader no longer reads a tick before the name of a choice. Undo no longer shows for a message that Hermes keeps only in a summary.
- **Folders with @ (BL-123):** A folder that you tap is in the message at once, in the form that Hermes reads. Before, you had to tap **This folder** as well, or Hermes got only its name. **This folder** now also shows for an empty folder.
- **Web addresses are links (BL-116):** An address such as `https://example.com` in a message is now a link without extra marks. Links to an IPv6 address open too.
- **Steadier speed test (BL-122):** The test that long commands get their risk line quickly now measures the work of the app and not the time that passes, so a busy PC no longer makes it fail.
- **Branch without an answer (BL-114):** When Hermes did not answer, trying again could make a second copy of the chat. The app now says that the new chat may be there already, and a second try opens it.
- **Refusals in words (BL-113):** Messages such as "unknown_execution" or "session_busy" now say what is wrong and what you can do.
- **Two IDs of one chat (BL-088):** An old ID of a chat can turn out to be a chat that is already open. When the app then closed the old ID, the open chat stopped getting updates until the next reconnect. It now stays connected.
- **One answer per request (BL-090):** Chat, the Inbox and an alert could each send an answer to the same request. The app now sends the first one only, and says so when a request was already answered or ran out of time.
- **More about an approval (BL-112):** The card now also says where a command runs and what it can reach there, what a connected service will do and to whom, and why Hermes asks. An approval of several scheduled jobs lists them with a checkbox each; before, Hermes refused every such approval from the phone. Several choices to one question now arrive as separate answers.
- **Look at the chat before you give a password (BL-087):** A request for a password, secret or code covered the whole app until you answered it. **Show the chat** or Back now leaves it open and puts a bar with **Answer** above the screen. **Decline all** answers every waiting request. The app declines more than five at a time, so an agent that keeps asking cannot hold the app.
- **Smaller voice code (BL-099):** The step that showed a transcript for review had no button any more, but its code was still there. Voice now has two ways only: the hands-free conversation, and reading one reply. A reply that came while a message was still being saved could be spoken after a later message. It is now dropped.
- **Setup QR asks first (BL-066):** After you scan a setup code, the app shows the address in it and connects only when you agree. All three QR scanners of the app now share one part, and setup says so when the camera cannot open. A browser test covers scanning and what is entered by hand (BL-108).
- **App lock and keyboards (BL-102):** With a connected keyboard, Tab and Enter could reach buttons and text fields under the app lock. Now the keys reach only the lock.
- **App lock switch (BL-103):** While the phone cannot read the setting, the app is locked to be safe. The switch in Settings now shows that, instead of off.
- **Benchmark check (BL-079):** `npm run bench` now fails, also in CI, when the app does clearly more storage or live-text work than the saved baseline. It also fails when it does less, so that the baseline is kept up to date.
- **Pinned ntfy server (BL-078):** `python tools/notifications/install-ntfy.py` downloads the server for PC alerts and installs it only when its checksums are right. The version is now in one file, and the doctor tells when the installed program is another one.
- **Rotate the gateway token (BL-076):** `node tools/pc-setup.mjs rotate` puts a new token in the Hermes `.env` without showing it and says what to do next. Until now you had to edit the file by hand.
- **Saved prompts (BL-071):** Save what you often ask, and add it to a message with **+**, **Saved prompt**. The prompts stay on the phone, also when you erase a gateway.
- **Add files of the PC with @ (BL-070):** Type `@` in a message, or choose **File or folder on the PC** under **+**, and Hermes offers files and folders from the folder of the chat. Hermes reads the chosen file with your message.
- **Find a command or skill (BL-069):** **+** beside the message field now opens a menu: photos, and all commands and skills of Hermes with what they do. Search them by name or by what they do. A chosen command goes before what is already typed. Typing `/` also leads there, with **All commands**.
- **Share a chat as a file (BL-073):** The chat settings have a new part, **Share this chat**. It makes a text file of the messages and the output of commands, and opens Android's share sheet. Hermes replaces passwords and keys that it recognizes, unless you turn that off.
- **Branch button (BL-072):** **Context** in a chat now has **Branch into a new chat**, which until now needed the typed `/branch`. The copy opens at once and the first chat stays as it is.
- **Browser tests for requests and the queue (BL-041):** The tests now follow every answer to an approval, a question, a password and a code to Hermes, also after a failed try, and cancel, steer and discard queued messages. The browser preview draws Android's own dialogs, so the tests see each question and error message that the phone would show.
- **App lock (BL-046):** Anyone who held the unlocked phone could read the chats and approve commands. **Settings → Chats → App lock** now asks for your fingerprint, face or PIN when you open Hermes, or come back after a minute, and keeps your chats out of the app switcher. It is off until you turn it on. Alerts and the widget are not behind it.
- **One command checks a finished APK (BL-048):** The checks before a release were a list to do by hand. `npm run android:check-apk` now compares an APK with the app's version, the expected certificate and approved lists of permissions, exported parts, links and share types, and prints the facts for the release record. The Preview and release builds run it too. It found 18 unused icon fonts in the APK, which are gone.
- **Time left on requests (BL-045):** Approvals and questions now show how long Hermes still waits for the answer, on Home, in the Inbox and in the chat. The most urgent one comes first. After an answer, the Inbox moves to the top of the next request, and a chat offers the next request of another chat. An open Inbox no longer changes its order. The time is counted on the phone, so the clocks of the phone and the PC need not agree. A request shows no time when Hermes does not give one, as in chats that the phone has not opened.
- **Undo or repeat the last turn (BL-047):** Hold a message of the last turn and choose **Undo last turn…** or **Try again…**, or type `/undo` or `/retry`. Undo puts your text back in the message box. Hermes forgets the turn on every device, but files that it changed stay changed. If the chat has a newer message by then, nothing is removed.
- **Less drawing while Hermes reasons or uses a tool (BL-092):** Each new word of a reasoning or tool card drew the whole chat screen and every message on it again. Now only that card is drawn, and progress above the messages no longer draws them again.
- **Slash command results in the chat, and errors in plain words (BL-065):** A result opened in a dialog that you had to close, and was lost if you had left the chat. It now stays in the chat as a card that you can copy and dismiss, with its columns lined up, and a new result replaces the last. Compress says what it saved. Error messages no longer start with "Error:" or show internal names.
- **Stop is next to the message box (BL-064):** Stop sat beside Tasks in the chat header, as a small icon that looked the same. It is now a red button beside the message box, in view also when notices, a queue or suggestions fill the space above it. A second tap right after another does nothing. The line that says **Working** needs less space with large text.
- **Proposed decisions on the notification library and on several gateways (BL-044, BL-081):** Notifee is archived, so [ADR 0014](docs/adr/0014-notification-library.md) proposes a maintained fork. [ADR 0015](docs/adr/0015-one-gateway-at-a-time.md) proposes to stay with one gateway at a time.
- **Android's own dialogs match the dark app (BL-082):** The app has a dark theme only, but told Android to follow the phone's setting, so dialogs could be light.
- **Documents describe voice as it is (BL-049):** They said that voice shows the transcript for review first. It starts hands-free and sends without a review.
- **The widget says how old its status is (BL-052):** The widget kept showing **Online** after Android stopped the app, called a long task old while it still ran, and ignored new statuses after an app restart. It now shows the time of its status, and **Last known** once that is 15 minutes old.
- **An error in a location event no longer closes the app (BL-061):** An unexpected error while Android delivered a reading, an arrival or a restart ended the whole app. It is now contained, and the other part of the same event still runs.
- **Fewer permissions (BL-055):** The app no longer declares access to Do Not Disturb, exact alarms, drawing over other apps or reading shared storage, which it never used. It no longer asks for access to your photos before it opens Android's photo picker.
- **Copies of sent images are deleted (BL-054):** Copies of shared, picked and recorded files stayed in the app's cache after you sent or discarded them. When the app goes to the background, it now deletes those older than an hour that no draft shows.
- **Large shares no longer fail for lack of space (BL-053):** The app counted the bytes that it had just written twice against the free space, so it could refuse images that fit.
- **Shared items stay visible when one fails (BL-042):** One share that could not be saved, or one image that could not be deleted, made the whole list of waiting shares unreadable. Each share is now handled alone, you are told once about one that failed, and leftover images are deleted at the next start.
- **Erased data leaves the phone's files (BL-094):** The app's databases now overwrite what they delete. Erasing a gateway also cleans what older versions left behind, and drops its alerts and lists from memory. The widget no longer keeps a hash of the gateway's address, which nothing used.
- **PC alerts when a background task fails (BL-098):** The PC hook waited for an event that Hermes never sends. It now uses the one that Hermes does send. A connected phone still shows one alert. Copy the `phone-notify` folder to the PC again to get this.
- **Deny says when it came too late (BL-097):** If the request was already answered, or its turn had ended, the notice said "Could not respond to approval". It now says that there was nothing to deny, stays until you read it or ten minutes pass, and opens the chat.
- **Limit for images in a chat (BL-068):** The app read an image of any size into memory. It now stops above 16 MB and shows **Image too large**.
- **Send starts a chat that did not start (BL-089):** Send only showed the old error again. A start that got no answer is now repeated with the same request ID, so Hermes does not make a second, empty chat. The model and workspace are saved again if their first save failed.
- **Home shows when a chat gets no updates (BL-086):** Hermes can refuse to open a chat again after a gap. The app now asks again, and its row says **No live updates** until it works.
- **Each failure of a scheduled job can alert (BL-060):** The PC hook took a second failure of the same job for a repeat when no run ID was sent. The hook contract now lists the two failure hooks, and says that the installed Hermes does not send them yet.
- **Less work for each key and each alert (BL-063):** Typing saves drafts at most twice a second instead of at every key. What was typed last is saved when you leave the app or change the gateway. Alerts no longer create their channels again or clean the list of shown alerts every time.
- **The screen stays on during voice (BL-038):** Android could turn the screen off while a hands-free conversation listened or waited for Hermes, which paused it, and while a reply was read aloud, which stopped it. The screen may turn off again when you pause or close it, or when it fails. It may also turn off while a reply is read if **Keep reading when screen locks** is on.
- **Deny no longer opens a chat later (BL-084):** Android kept the press, so the next start of the app could jump to that chat.
- **Easier to use with TalkBack and with large fingers (BL-039):** A chat's row says its state, counts, age and preview, and has a button for its actions, which needed a long press. TalkBack offers the actions of a message. Queue actions, slash suggestions, filters, header buttons and the controls in sheets are at least 48 dp and have roles and labels. The edges of input fields and the line numbers of a diff have enough contrast.
- **Wide tables, long code and long tool output are readable (BL-050):** Tables scroll sideways instead of squeezing their columns. Code has **Scroll long lines** and **Wrap long lines**, and the app remembers the choice. Tool output is shown as plain text, starts with its first 60 lines, and has **Show more**.
- **Long diffs show every file (BL-040):** **Changes** stopped at 2,000 lines, so later files were missing and the counts were too low. It now lists every file with its full counts, draws long files in parts with **Show more**, and says when Hermes itself sent only the start of a diff.
- **Watch dependencies for security fixes (BL-043):** Updated `cross-spawn`, `terser` and `node-forge`, which had known advisories. None of them is in the app. Dependabot proposes grouped updates, and a weekly check reports new advisories.
- **The smoke check archives its chat when it fails (BL-056):** `npm run smoke` left an open test chat on the gateway when a step failed or it was stopped with Ctrl+C.
- **Android toolchain setup can be repeated (BL-057):** An interrupted or damaged download no longer has to be deleted by hand, and the JDK version is pinned.
- **Contract sync copies all files or none (BL-058):** `npm run sync:contract` reads everything first, puts the old files back when a step fails, and records the upstream commit.
- **Cleanup finds all native build output (BL-067):** `tools/cleanup-generated.ps1` now lists the output of all app modules and of installed packages.
- **The backlog command works through a linked folder (BL-091):** It did nothing, without an error, when the checkout was reached through a junction or symbolic link.
- **Disconnect a gateway and erase its data (BL-033):** Connection setup has **Disconnect and erase**. It removes the token, saved chats, drafts, task results and alerts of that gateway from the phone, and first lists what was never sent. If you connect to another gateway, you can erase or keep the old one's data. Data that earlier gateways left on the phone can be erased there too.
- **Notices no longer cover the chat (BL-037):** Failed messages, side answers and queued messages above the message box now scroll in the space that is left after a third is kept for the conversation. More than two queued messages show as one line that you can open.
- **Back goes back one step (BL-036):** Android Back now closes the innermost open step first: a confirmation, Find, a step inside a sheet, steer mode, a QR scan, a search on Home. Only then does it leave the screen. Setup opened from Home also returns to Home, where Back used to close the app.
- **Links in messages say where they lead (BL-034):** A link opens at once only if its text names the same website or mail address. Otherwise the app shows the address first, with **Open link** and **Copy address**. Links that are not web or mail addresses, such as file paths and links into other apps, no longer open; you can copy them.
- **Long code no longer slows a reply down (BL-029):** While Hermes writes, code is shown in one colour and changed in place. It gets its colours once that part of the reply is complete. Before, the whole reply part was built again for each word.
- **Undo an archive or a discard (BL-035):** After you archive a chat, or discard a refused message or edit, **Undo** is offered for ten seconds. A refused message comes back as refused, and is not sent again by itself. **Discard unknown** now asks first, because it cannot be undone. Hermes offers no list of archived chats, so older ones can only be found on the PC. Undoing an archive is not yet checked with a live gateway.
- **Reach and search all your chats (BL-032):** Home loads older chats as you scroll, and a search also looks through the ones that are not loaded. This needs a Hermes gateway that sends its list in pages. With an older one, Home still shows the latest 200 chats and offers the exact title lookup. Not yet checked with a live gateway.
- **A storage or display error no longer means starting over (BL-031):** If the phone's storage cannot be opened, the start screen offers **Try again**, and settings use their defaults until they can be read. If a screen or a single message cannot be shown, only that part is replaced by a notice with a way back. Before, one such error closed the whole app.
- **Home says when it is still loading (BL-051):** An empty list said "No sessions yet" before Hermes had answered. It now says that it is loading, waiting for the connection, or could not load.
- **Home no longer redraws while you type in a chat (BL-030):** Home stays loaded under an open chat and followed every keystroke there. It now reads your drafts when it shows again.
- **Typing and streaming no longer redraw the whole chat (BL-028):** The message field with its buttons is now a component of its own, and the reply that streams in reads its own text. A keystroke or a new piece of a reply used to run the whole chat screen, with its header, list and sheets. A browser test counts renders to keep it that way. Frame times on a phone are not measured.
- **Home says when location recording stops (BL-024):** When Place Visits or its uploads stop and need you, Home shows one notice per problem, with **Open Place Visits** and **Dismiss**. It goes away once the problem is solved. A slow answer from Google Play services no longer removes a recording that worked, and the background upload also repairs stopped recording while Automatic Stops is on.
- **Opening the app no longer cuts a visit short (BL-023):** If Android had stopped the app during a visit, opening it ended that visit as unknown, and Weekly Review lost its length. The visit now stays open and gets its real end, unless you leave within about five minutes of opening the app. After a phone restart, an update, a force stop (Android 15 and later), lost permission or an error it still ends as unknown. Phone check pending.
- **Location uploads resume when you are back (BL-025):** Tapping Retry, opening the app, or the VPN returning now starts a waiting upload at once. Before, an upload that had failed all night could wait for hours, and neither Retry nor opening the app shortened that. Checking the sync status does the same. An upload that is running is left alone.
- **A busy PC no longer keeps the phone reloading the chat list (BL-027):** The gateway announces each change of any chat, and the app then read both lists and saved every cached chat. It now reads the list at most once in two seconds and saves only the list. A single change still shows at once.
- **Photos no longer slow down every save (BL-026):** The app rewrote the bytes of every photo in recent chats each time it saved anything: 8.4 million characters for one two-character message in the audit's test with four photos. Photos now stay in memory only. A chat opened without a connection shows a label where the photo is, and the photo returns once the chat is opened while connected.
- **A dropped connection no longer stops location sync (BL-022):** When the PC goes to sleep during the TLS handshake, try the upload again later. Before, that counted as a certificate problem and stopped both location uploads until you tapped Retry. A bad certificate or host name still stops them.
- **CI builds and checks the release app (BL-021):** `npm run test:android:release` builds the shrunk APK and fails on a permission that is not on the approved list, a missing permission, or a constructor that code shrinking removed. It runs on `main` and on pull requests that change native inputs. The Place Visits database tests, which were compiled but never run, now run with the other Android tests. CI caches Gradle downloads.
- **Approvals and questions work the same in Chat and the Inbox (BL-015):** Both now use one card with plain answers: **Allow once**, **Deny**, **Allow for this chat** and **Always allow…**, which asks again and states its scope. A double tap sends one answer, also when the next request moves up under your finger. **Answer** needs text, and **Skip** replaces sending an empty answer. Chat can now lock answers in a set of questions. A gateway that names no choices still gets **Allow once** and **Deny** in Chat. Characters that could reorder a command on screen are replaced.
- **Merged chats no longer block the connection (BL-085):** When two open chats turn out to be one on the gateway, keep one and treat the other ID as an alias. Before, every reconnect failed until the app restarted.
- **A new chat that fails to start keeps your text (BL-011):** Text and images typed into a new chat now survive leaving it, pressing Back after a failure, and Android closing the app. The chat stays at the top of Home as **New chat**, marked **Not started**, with its model and workspace, until **Retry starting chat** succeeds or you choose **Discard chat**. An image that finishes uploading while the chat starts is no longer lost.
- **Password, secret and code requests alert in the background (BL-014):** When an agent waits for one and the app is in the background, or goes there before you answer, show one urgent alert that names the chat and nothing else from the request. It clears when the request is answered or withdrawn. The connection monitor and the Home screen widget count these requests as waiting. Not checked on a phone yet.
- **A refused sign-in no longer needs an app restart (BL-013):** After a 403, which can be temporary, try again every minute and when the network or the app comes back. After a rejected token or an incompatible gateway, wait for you. Home and chats now always offer **Retry**, and **Set up** when the connection details may be wrong.
- **One refused chat no longer disconnects the rest (BL-008):** When the gateway refuses to open or resume a chat, keep the connection and every other chat, show **Retry loading history** on the refused one, and leave its queued messages waiting instead of marking them rejected. Lost or malformed replies still reconnect.
- **Password and secret prompts say who is asking (BL-009):** Show the chat and the command, variable or site. Overlapping requests now wait in order instead of the second rejecting the first. **Decline** replaces **Cancel** and sends the gateway's declined answer, and **Submit** needs a value.
- **PC alerts notice a dead connection (BL-012):** Ping open connections every minute from native code, so a Tailscale restart that leaves the ntfy listener hanging is noticed within two minutes while Android lets the app run, then reconnect and fetch the missed alerts. Reconnect at once when Tailscale comes back. **Settings → Connection → PC alerts** shows since when the listener has been connected or disconnected. Phone check pending.
- **Editing a queued message replaces it (BL-017):** **Edit** opens the message in the composer as **Editing queued message**, with its own Send button and **Cancel edit**. Your draft stays untouched underneath, empty text is refused, and two taps send one replacement. It keeps the original's images when this phone sent them. If Hermes starts the original first, nothing more is sent unless you choose **Send as new message**. An open edit survives closing the app and shows under **Drafts** on Home. A double tap on Send no longer opens voice. The separate **Replace** link is gone. Not checked on a phone yet.
- **PC alerts: setup that tells the truth, and retries (BL-019):** `start-ntfy.ps1` reports success only when the server is listening, and otherwise fails and names the log. The hook tries urgent alerts up to four times when the server is down, instead of once, and drops them once you have answered. Add `doctor.py`, which checks every step on the PC and can send a test alert, and `disable-autostart.ps1`. To get the retries, copy the `phone-notify` folder to the Hermes home again, then reload the plugin or restart the gateway. Closes AUD-514.
- **Approvals in other running chats alert too (BL-018):** The app got alerts only for the eight chats you used last. While it is open or the background monitor runs, it now also checks other running chats for waiting approvals every two minutes, with a fixed limit on requests. One request alerts once, and a later check clears the alert when the request is settled. **Settings → Connection** says which chats are covered, and says so if the gateway cannot list approvals. Phone and gateway check pending.
- **Changes to native configuration reach the APK (BL-020):** Android builds now compare `app/android` with a newly generated project and copy what differs. Before, a build kept old plugin code and removed permissions: an existing checkout still had the signing block from before 0.3.16 and three permissions nine times each. `-SkipPrebuild` stops when the project is out of date, and an unexpected file stops the build. Keystores and local settings stay as they are.
- **Every approval says whether its command was recognised (BL-016):** Chat, the Inbox and the Ops room review now show either a warning or "Not rated. Read the whole command before you allow it." Add warnings for more deletions, downloaded or encoded scripts, uploads, disks, the registry, containers, packages, cloud resources, services and security settings. Text in a commit message or `echo` no longer triggers one. Long commands no longer freeze the screen.
- **Approval alerts no longer approve (BL-010):** Replace **Allow once** with **Review**, which opens the chat at the request, because the alert hides the command. **Deny** stays. Remove the code path that approved from an alert, so a button left by an older version sends nothing. Amends [ADR 0005](docs/adr/0005-notifications.md). Phone check pending.
- **Backlog references survive status changes (BL-007):** `backlog.mjs status --note` now adds a dated note instead of replacing the item's reference, and items can use a `security` category.
- Add the [24 December audit](docs/audits/2026-12-24-hermes-mobile-audit.md) and track its findings and proposals as `BL-007` to `BL-082`.
- Optimise CI: cancel superseded pull request runs, and skip the browser and Android jobs for documentation-only pull requests (Markdown, `docs/`, `LICENSE`). Host checks still run so documentation links stay validated.
- Refresh the [README](README.md) with a centred hero, badges, a feature summary, a connection diagram and a hands-free voice gallery using existing screenshots and design renders.
- Add a canonical git-tracked project backlog system ([`BACKLOG.md`](BACKLOG.md), `tools/backlog.mjs`, `tools/backlog.test.mjs`), seed initial deferred roadmap/helper-only items (`BL-001`..`BL-006`), expose `npm run backlog` / `npm run backlog:check` and include `tools/backlog.test.mjs` in `npm run test:host`, and link the **Agent Execution Contract** from [`AGENTS.md`](AGENTS.md), [`docs/README.md`](docs/README.md), and [`docs/verification.md`](docs/verification.md).

## 0.4.3 (29) - 14 December 2026 local preview

- **Protocol, transcript & draft integrity (AUD-610, AUD-607, AUD-604, AUD-601):** Abort and clear stale server-request handlers (`vault.code`, `sudo`, `secret`) on failed or replaced sockets (`packages/hermes-protocol/src/client.ts`); bound `refreshTranscript` auto-confirmation (`4` pages / `200` rows / `5000 ms`) with explicit `transcriptIncomplete`/`transcriptSyncError` banners and `Load earlier` retry; lock in-flight `(epoch, sessionId, version)` draft operations across chat switches; and revalidate unattached or fleet-sourced approvals/clarifications via `session.resume` and `execution_generation` before submission (`clarify.lock` expiration/remaining handling).
- **Honest Fleet coverage & "Since you left" briefing (AUD-622, Roadmap #1):** Track per-session `sessionCoverage` with bounded concurrency (`4`) and rotating 12-session batches in `fleetStore`, preserving partial/stale state and targeted `Retry` without false "All caught up" banners; add deterministic chronological **Since you left** catch-up sections (`Needs you`, `Finished`, `Delivery uncertain`, `Could not check`) with per-origin `lastReviewedAt` markers and explicit **Mark reviewed** / **Clear history** controls (`sinceYouLeft.ts`, `BriefingSheet`).
- **Ops, notifications & passive-media privacy (AUD-620, AUD-621, AUD-623, AUD-602, AUD-603, AUD-608):** Replace blind room approval with per-request `Review` sheets and `groups.state` reconciliation; scope process stops to the session with explicit command inventory and post-stop verification; surface `cron.manage` failures without mutating local `enabled` state; replace session-wide alert suppression with event-scoped `(origin, correlationKey)` deduplication and opaque `hermes-event:*` tags (`phone-notify`); enforce contiguous durable `ntfy` cursors via bounded `ntfy_failed_frames` dead-lettering; and block passive off-origin Markdown images (including blockquotes) behind accessible opt-in placeholders (`markdownImagePolicy.ts`).
- **Native Android Place Visits, Widget privacy & capability docs (AUD-609, AUD-624, AUD-605, AUD-606, AUD-625):** Harden `CredentialStore` (`CredentialReadResult.Unavailable` fail-closed retries) and stage atomic pair-time replacement so failed pairing preserves local data; hide the inactive arrival/departure briefing toggle in **Place visits**; scrub widget/tile titles by default (`widget_show_titles = false`), enforce 15-minute staleness badges (`Last known · <age>`), and fence snapshot updates monotonically; harden `tools/cleanup-generated.ps1` with strict semver+code retention and junction guards; and document the `Usable` vs `Helper-only` capability matrix in `docs/STATUS.md`.

## 0.4.2 (28) - 13 December 2026 local preview

- **Hybrid Steer UX & delivery resilience**: Add explicit **Steer** mode (`↗ Steer` / `Steering ×`) in the composer alongside 1-tap mid-flight steering (`steerControls`, `MessageInput`, `ChatScreen`), guard empty text and unsynced generations in `AppManager.steer`, fall back to normal queued send on `isUndeliveredCorrectionRefusal`, and translate gateway steer errors into readable messages (`formatSteerError`).
- **Subtle, dismissible skill-update cue**: Replace stacked lavender **Turn review** cards (`review.summary`) with a compact single-line muted cue (`reviewSummaryCue`, `ReviewSummaryCard`) that deduplicates updated skills, expands on tap for details, and supports 1-tap full or per-item dismissal (`AppManager.dismissReviewSummary`).
- **Build cache cleanup script**: Add `tools/cleanup-generated.ps1` to preview or reclaim regenerable Android/Gradle/Expo build caches and superseded APKs while preserving `.toolchain/`, `node_modules/`, and the newest release APK.

## 0.4.1 (27) - 10 December 2026 local preview

- **Embedded tailnet-only ntfy listener (single app)**: Embed a private `*.ts.net` ntfy WebSocket subscriber (`ntfyCore`, `ntfyClient`, `NtfyAlertsCard`) directly in Hermes Mobile under **Settings → Connection → PC alerts (ntfy)** so PC hook alerts arrive without installing the separate `ntfy` Android app. Includes QR scan and `secureTextEntry` manual URL entry, `expo-secure-store` persistence, host-only status display, **Background monitor** coupling guidance (`Always`), `seen`/foreground/15s live-gateway cross-path deduplication, and `message_clear` notification dismissal.

## 0.4.0 (26) - 10 December 2026 local preview

- **Supervision speed & continuity**: Keep `HomeScreen` mounted across chat navigation (preserving filters, search, and scroll position), add a cold-start splash gate, parallelize reconnect session recovery with an immediate 3 s foreground liveness probe (`gateway.ping`), reduce streaming SQLite write frequency, narrow `ChatScreen` store selectors, and split live streaming Markdown into memoized settled blocks plus an active tail.
- **Live notifications & priority channels**: Upgrade the ongoing foreground monitor notification to a live agent pulse (`formatMonitorPulse`), split Android notification channels (`hermes-urgent` HIGH, `hermes-events` DEFAULT, `hermes-tasks` LOW), and enrich `subagent.complete` and `tool.output_risk` alerts.
- **Diffs, safety alerts, `/btw` & mobile 2FA**: Add a Warm Forest unified diff viewer (`DiffView`), high-visibility `tool.output_risk` security banners, pinned live `todo.updated` progress pills, `review.summary` cards, MoA progress pills, non-blocking mid-turn `/btw` side-questions, mobile `vault.code` 2FA handling with 1-tap paste, and 16 kHz mono voice capture.
- **Fleet & Attention Mission Control**: Add `MissionStrip` with live fleet counts and emergency `delegation.pause`, cross-session `AttentionInboxSheet` (`approval.pending`, `approval.received`, destructive-command risk badges, batch `clarify.lock`), no-attach `subagent.roster` session badges, and live 16 KB tailing (`subagent.tail`) + mid-flight steering (`subagent.steer`) in `TaskTray`.
- **Pocket Code Review, Autonomous Ops & Telemetry**: Add `ChangesSheet` (`rollback.session_diff`, checkpoints & guarded `rollback.restore`, `verification.status`, `shell.exec`, `edit_policy` guardrail), `ContextXRaySheet` (`session.context_breakdown`, prompt-cache warmth, 1-tap compress), and full-screen `OpsScreen` (`cron.*`, `process.*`, `usage.bars`, `mcp.servers.*`/`reload.mcp`, and multi-agent `groups.*` Rooms).
- **Native Android & Ecosystem**: Add native Kotlin `hermes-mission-control` module (backup-excluded Home-Screen Widget & Quick Settings Tile), Android App Shortcuts plugin (`hermesmobile://inbox`, `hermesmobile://ops`), Warm Forest adaptive icon, opt-in lock-screen audio playback, streaming sentence-boundary TTS chunking, `pdf.attach`/`file.attach` support, project filter chips, on-demand `DisplayPeekCard`, `BriefingSheet` catch-up summaries, on-device Place Visits arrival/departure briefing triggers, and priority/tag-tiered `phone-notify` v2 PC hook.
  - *Retrospective clarification (2026-12-14, AUD-625):* Original `0.4.0` release notes above are preserved unchanged. On audit review, `pdf.attach`/`file.attach` (`AppManager.attachDocument`, `fileAttachments.ts`), the `streamingTts.ts` sentence-boundary TTS chunker, and `placeTriggers.ts` are **helper-only** modules with unit tests but no active UI trigger or end-to-end flow; usable chat attachments remain image-only and typed-reply readback speaks completed replies via `typedSpeechWatcher.ts`. See the [current capability matrix](docs/STATUS.md#current-capability-matrix).

## 0.3.18 (25) - 9 December 2026 local preview

- Fix dark-theme Markdown rendering in chat messages by overriding `react-native-markdown-display`'s light-theme defaults for blockquotes, horizontal rules, tables, inline/block code, headings, list markers, and link color inheritance across both assistant and user bubbles.

## 0.3.17 (24) - 9 December 2026 local preview

- Add **Share destination…** to message actions and text selection with an editable review sheet, **Map link** / **Address text** format toggle, exact live preview, multiple-location choice, validation without truncation, **Copy** and **Open in Maps** fallbacks, and rapid-tap / stale-conversation guards.
- Combine the installed 0.3.16 source with the 0.3.15 session recovery fix, which the 0.3.16 build did not include.

## 0.3.16 (23) - 2 December 2026 local preview, installed

Built from uncommitted work and recorded afterwards. These notes were reconstructed from the source. See the [release record](docs/releases/0.3.16.md).

- Start new chats optimistically while the gateway creates the session.
- Report provider authentication and unavailable models in the model picker.
- Reduce memory use for transcripts and image uploads, and speed up activity and share-quota bookkeeping.
- Allow Preview signing credentials to come from environment variables.

## 0.3.15 (22) - 1 December 2026 local preview, not installed

- Keep healthy chats connected and deliver their queued work when the gateway confirms a recent chat is unavailable. Retain the unavailable chat’s saved work for local recovery.

## 0.3.14 (21) - 30 November 2026 local preview

- Guard Android prebuild and verify the expected Preview signing certificate before replacing the previous APK.

## 0.3.13 (20) - 30 November 2026 local preview

- Show **Load earlier** only when the gateway confirms there is older history.
- Keep the current messages in place when older history loads on Android.

## 0.3.12 (19) - 30 November 2026 local preview

- Place compact typed-reply playback controls above the composer.
- Return TalkBack focus to **Add image** when **Stop reply audio** is activated.

## 0.3.11 (18) - 30 November 2026 public preview

- Carry forward Desktop chat history repair, pin updates and New Chat model catalogue caching.
- Render supported sent images when the gateway includes image bytes in the transcript.
- Show **Image unavailable** for recognized legacy attachments without exposing their staging paths in chat or copied text.

## 0.3.10 (17) - 29 November 2026 preview

- Show Automatic Stops capture failures separately from upload failures, with a capture retry that preserves recording consent.
- Stop automatic upload retries on certificate or peer identity failures and surface Dashboard re-pairing after rejected enrollment.
- Keep saved drafts and failed work reachable from Home when their sessions fall outside the loaded list.
- Bound incoming-share disk use, enlarge Settings touch targets, and clarify the setup QR credential lifetime.
- Add an Expo Web preview and automatic browser and Android verification without a phone installation.

## 0.3.9 (16) - 29 November 2026 preview

- Full-screen Settings with Chats, Connection, Place visits, and About tabs.
- Clearer saved-place controls, recording status, and Home Dashboard pairing.
- Mint, lavender, and apricot accents across the app.

## 0.3.8 (15) - 29 November 2026 preview

- Android Back returns from an open chat to the sessions list.

## 0.3.4 (11) - 28 November 2026 owner-test preview

- Opt-in Android Place Visits with private sync to Home Dashboard and a 90-day Work visit history in Weekly Review.
- Refreshed the generated Hermes gateway contract and provenance.

## 0.3.2 (9) - 18 November 2026 preview candidate

- Optional bounded conversation timings and offline baseline/candidate summaries.
- Fast/Balanced/Deep per-session presets on enabled existing OpenAI-Codex routes, with advanced settings retained.
- Shared speech ownership, Speak replies, exactly correlated typed readback and safe Type instead draft handoff.
- Observed background-task tray, child transcript reads, specific stop requests and deduplicated terminal notifications.
- Accessible disabled/voice status announcements, wrapping playback actions and explicit transient playback audio focus.
- Native duplex voice remains deferred behind canonical-history and included-credit hard-stop gates. No latency improvement or phone acceptance is claimed.

## 0.3.1 (8) - 17 November 2026

- Preserve draft images through delayed deletion cleanup and protect composer text when opening queued edits.
- Keep running replies intact during authority refresh and retire failed subscription acquisitions safely.
- Add request-owned Cancel/Android-back handling for secure input.
- Release completed stream buffers and clear recovered storage warnings without hiding unrelated errors.
- Give smoke probes unique fixture ownership, centralize credential parsing, and include plugin checks in the offline aggregate.
- Share preference persistence and secure UUID generation; advertise the actual app version to the gateway.
- Build/review and artifact acceptance are recorded in the release note; installation remains separate.

## Public repository preparation - 17 November 2026

- Public source repository, README, MIT license, contribution/security guidance and retained upstream notices.
- Architecture, setup, verification, release records and retrospective ADRs.
- Explicit host-tool gateway/notification origins and configurable Hermes home; personal setup records stay local.
- Offline CI checks on Linux and Windows. No app runtime or installed APK changes in this preparation.

## 0.3.0 (7) - 17 November 2026

- Long-press message actions, native text selection, sharing and quotes appended to the current draft.
- Find/highlight/previous-next navigation in loaded visible messages.
- All/Running/Needs you/Unread/Drafts filters, including saved image-only drafts.
- Android text/URL/image sharing with explicit recipient review, private inbox and bounded provider I/O.
- Durable image drafts and recovery across session aliases/cache reconciliation and failed sends.
- Provider-specific local model favourites and explicit Hermes reasoning choices with effective-level reporting.
- Installed successfully after owner Play Protect review; new phone behaviour remains owner acceptance.

## 0.2.4 (6) - 17 November 2026

- Real microphone levels, room calibration, speech/pause feedback and Finish speaking fallback.
- Noise-relative hands-free endpoint detection and safe handling of saturated calibrated noise.
- Recognized sent words and elapsed reply waiting; manual voice keeps its exact reply watcher for long tasks.
- Installed; hands-free acoustic behaviour still requires owner confirmation.

## 0.2.3 (5) - 17 November 2026

- Session titles, bounded expandable reply previews and distinct stopped/failed/request notification copy.
- Latest reply replaces earlier completion alerts within the same origin/session.
- Installed; owner confirmed the improved notification worked.

## 0.2.2 (4) - 17 November 2026

- Composer grows with wrapping/newlines to approximately six lines, then scrolls internally.
- Enter inserts a newline; Send remains explicit; action controls stay bottom-aligned. Installed.

## 0.2.1 (3) - 17 November 2026

- Both model pickers retain OpenAI and saved custom/local providers while excluding borrowed CLI logins.
- Preserves provider identity and unavailable states. Installed.

## 0.2.0 (2) - 17 November 2026

- Opt-in foreground hands-free voice in existing sessions, retaining selected settings.
- Installed version, actual permission/monitor status, dismissible sheets, action icons/colours and haptics.
- Scroll-intent handling, compact new-chat selectors, empty-chat welcome and correct queued/started presentation.
- Installed; later endpoint and feedback repair is recorded under 0.2.4.

## Earlier dated builds

Initial shared-session UI, provisioning, recovery/security repairs, notifications, Warm Forest and
manual voice/playback work preceded this versioned sequence. Multiple historical candidates were
recorded by date/hash. Consult the [preserved journal](docs/history/PC_SETUP_HISTORY.md) and dated
audit reports rather than assuming all earlier APKs have uniquely identifying version metadata.

## Documentation consolidation - 17 November 2026

Added a documentation map, current status, architecture, ten retrospective ADRs, development and
verification guides, current setup runbook, release evidence and preserved history. No runtime code,
APK, signing key, machine configuration or service changed during this documentation-only work.
