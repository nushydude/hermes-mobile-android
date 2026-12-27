# Security

## Reporting a vulnerability

Please do not post credentials, setup QR codes, transcripts or exploit details in
a public issue. Use GitHub's **Report a vulnerability** option in this repository's
Security tab if available. If private reporting is unavailable, open a minimal issue
asking the maintainer for a private reporting channel, without sensitive details.

Include the affected app and gateway versions, reproduction steps and impact.
Only the current development line receives fixes.

## Trust boundaries

- Use your own HTTPS gateway reachable over a private network such as Tailscale.
  Android cleartext transport is disabled. Keep the gateway private to the tailnet.
- A setup QR contains the reusable gateway deployment token. The display clears after two minutes.
  The app names the address in a scanned code and asks before it connects, because your messages go there.
  A copy remains usable until the token is rotated or revoked. Display it only locally and rotate
  the token if it leaks. Keep setup QR codes out of issue attachments.
- The origin and token are stored in Android SecureStore. Cached chat history,
  drafts, attachments and the outbox are private app data but do not have separate
  app-level database encryption. Secure the device and its backups accordingly.
- **App lock** in Settings asks for the phone's own fingerprint, face or PIN when the app opens and after
  a minute away, and keeps chats out of the app switcher. It guards against someone who holds the unlocked
  phone. It does not encrypt anything. Alerts, their **Deny** button, the widget, the Quick Settings tile,
  recent chats on the app icon and in Android's share sheet, and voice that is already running are not
  behind it. Those places name chats only after you turn on **Show chat names** in Settings, except alerts.
  A chat that you put on the home screen stays there after you turn the names off or erase the gateway. It
  is then named only "Chat", and you remove its icon yourself. While a share sheet or a permission question
  of Android is open above the app, the last screen stays in view. Without a screen lock on the phone it
  does nothing. Before Android 13 it also blocks screenshots.
- **Disconnect and erase** in connection setup removes a gateway's token, chats, drafts, task results
  and alerts from the phone, and all pictures that the app has loaded. The same screen erases what an earlier gateway left. This does not revoke
  the token: [rotate it](PC_SETUP.md#rotate-a-token-or-change-gateways) on the PC if the phone was lost
  or shared. Place Visits is paired separately and is not affected. Saved prompts belong to no gateway and
  stay until you delete them.
- **Share this chat** in the chat settings gives a file with the messages and command output to an app
  that you choose. Hermes replaces the passwords and keys that it recognizes, unless you turn that off. It
  cannot recognize every secret or private detail. The app deletes its own copy the next time you leave it after an hour.
- A file that you attach or share to a chat is copied to the PC at once, before you send the message. Hermes
  keeps the copy there, also when you delete the draft or the chat on the phone.
- Local notification previews can contain chat titles, response text and
  clarification questions. Android controls lock-screen and watch visibility.
  Approval alerts can deny a request but not approve it. The risk line on an approval is a hint from
  known patterns: read the command, and treat "Not rated" as unknown, not as safe.
- Voice recordings/transcripts and speech generation use your configured Hermes
  gateway and its speech providers. Their privacy and retention settings apply.
- The optional PC notification hook sends generic alerts and session links through
  ntfy. Keep the publisher token and subscription URL private. The default private
  server setup grants read access to anyone who knows the topic and can reach the
  server. See [PC notification setup](NOTIFICATIONS.md#optional-pc-to-ntfy-path).
- Place Visits uses a separate Home Dashboard credential encrypted with an Android
  Keystore key in backup-excluded storage. Location databases also stay in private,
  backup-excluded storage. Saved-place sync sends named-place events, while opt-in
  Automatic Stops sends timestamped location readings to the paired Dashboard. The
  optional commute brief is made on the phone and sends nothing. Its notification
  has counts only, no names of chats or places.
  See [the location decision](docs/adr/0013-private-place-visits.md).
- Preview builds are signed with the debug key that comes with Expo. That key is
  public, so Android cannot tell an update by someone else from a real one. Install
  only an APK that you built or checked yourself. A key of our own is proposed in
  [ADR 0016](docs/adr/0016-private-signing-key.md).

## Before publishing changes

Check both staged files and any existing Git history. Ignore rules do not remove
previously committed secrets. Keep `.env`, `auth.json`, local config, keys, QR codes,
build artifacts, chat exports and location data out of Git. Review HTTP/WebSocket
captures and probe output for credentials, private origins, session identifiers and
content before sharing them.
