# ADR 0014: Replace the archived Notifee library

- **Status:** Proposed
- **Recorded:** 26 December 2026
- **Decision makers:** Implementer proposes; the owner decides

## Context

`@notifee/react-native` shows every local alert and runs the connection monitor's foreground service.
Invertase archived its repository on 7 April 2026, and its last release is 9.1.8 of December 2024.
It will not follow new versions of Android or React Native, or a security report. It
works today with React Native 0.88 and Android's current rules.

The app needs these features. All calls are in [notifications.ts](../../app/src/notifications.ts).

| Feature | Use |
| --- | --- |
| Channels with an importance | Four: urgent actions, updates, background tasks, connection monitor |
| Show, replace, list and cancel alerts by ID | Every alert, and clearing the alerts of a request that ended |
| Long text, private visibility, removal after a time | Previews, lock screen, the "Nothing to deny" notice |
| Action buttons, one that opens the app and one that does not | **Review** and **Deny** |
| Press events with the app open, in the background and stopped | Opening the right chat, denying |
| The alert that opened the app, and which of its buttons | Opening the chat after a start, and not after **Deny** |
| HTML in the title and the text | Names of chats are escaped, so that they show as they are |
| Foreground service of type `remoteMessaging` | The connection monitor |
| A JavaScript task that runs inside that service | Keeping the connection while the app is in the background |
| Notification permission and settings | Settings |

## Decision

Move to [`react-native-notify-kit`](https://github.com/marcocrupi/react-native-notify-kit), the fork
that Notifee's own README names as its replacement, at an exact version.

- It keeps the interface of Notifee, so the change is the import, the package, the lockfile and two test
  files that replace the library. It also keeps the service class and the database class that
  [withNotifications.js](../../app/plugins/withNotifications.js) and the
  [release check](../../tools/android/release-expectations.json) name. Two build details differ: it asks
  for one permission less (`BROADCAST_CLOSE_SYSTEM_DIALOGS`), and it declares the service without a type,
  so the plugin has to add the type and not replace one.
- It is developed: 10.11.0 is from 15 December 2026. Its records name builds with React Native 0.88.1 and
  Expo SDK 58 for 10.10.2, as debug builds only.
- It ships its Android code as source, not as a finished binary, so it can be read and patched here.
- It fixes the stored tap that opened a chat twice (its issue 88), which the app now works around
  (BL-084, BL-096).

Its versions must stay pinned. One person maintains it and publishes it without provenance, so each
update needs a look at the published changes. If it stops too, use the alternative below.

Keep `react-native-markdown-display` for now. Its last release is from December 2023, but it is plain
JavaScript without native code, and the app supplies its own `markdown-it` and most drawing rules.
Look again when a React upgrade breaks it. Then either copy its small source into the app or move to
the maintained fork `@ronradtke/react-native-markdown-display`.

## Alternatives

- **`expo-notifications`:** maintained by Expo and already matched to the SDK. It has channels, actions
  and press events, but no foreground service, so the connection monitor would need native code of its
  own as well.
- **A Kotlin module of our own:** no third party, and the app has four such modules already. The table
  above is the whole scope, but it would have to handle taps and buttons while the app is stopped, where
  most of the fork's fixes are. It stays the way out if the fork is abandoned.
- **Stay on Notifee:** no work now. The first Android or React Native change that breaks it would then
  stop all alerts, with no time to test a replacement.

## Consequences

The migration has two backlog items. BL-100 replaces the library and checks a release build. BL-101
checks it on a phone, and then removes the workarounds of BL-084 and BL-096 that it makes needless. The
phone check covers each alert kind, both buttons with the app open, in the background and stopped, the
connection monitor over a night, and an update over an installed version with alerts showing. Until then
the app stays on 9.1.8.

## Evidence

Checked on 26 December 2026: the repository state and release dates on GitHub and npm, the fork's
changelog, and its published 10.11.0 package, which was read and not built or run. Nothing in the app
has changed.
