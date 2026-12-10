# Embedded Tailnet-Only ntfy Listener in Hermes Mobile (Single App)

- **Date:** 10 December 2026 (Australia/Sydney)
- **Status:** Implemented & verified offline (pending owner APK build/install and handset acceptance)
- **Repository / Subsystem:** `hermes-mobile` (`app/` notification runtime, preferences/secure storage, Settings → Connection UI, docs)
- **Baseline:** Branch `main` (note: working tree has pre-existing uncommitted changes in `app/` and `tools/notifications/plugin/phone-notify/__init__.py` that must be preserved; stage only files belonging to this task)
- **Related records:** [NOTIFICATIONS.md](../../NOTIFICATIONS.md), [ADR 0005](../adr/0005-notifications.md), [HOOK_CONTRACT.md](../../tools/notifications/HOOK_CONTRACT.md), [Warm forest v1 design](../designs/warm-forest-v1/DESIGN.md)
- **Design references:** [Preview PNG (v2)](../designs/embedded-ntfy-v1/preview.png), [Editable HTML preview](../designs/embedded-ntfy-v1/preview.html)

## 1. Context and agreed outcome

### Problem
Hermes Mobile currently uses a two-tier notification architecture ([ADR 0005](../adr/0005-notifications.md)):
1. In-app Notifee local notifications driven by the live gateway WebSocket and optional `remoteMessaging` foreground service (`Connection monitor`).
2. A separate PC-to-ntfy path (`ntfy.exe` on Tailscale HTTPS Serve + `phone-notify` Hermes user plugin) delivered to the phone via a **separate `ntfy` Android app**.

The owner prefers a **single-app experience** (Hermes Mobile only, no separate `ntfy` Android app) while staying **100% tailnet-only with no Google/Firebase account** (Option B).

### Agreed scope
- Embed a lightweight ntfy WebSocket subscriber directly inside Hermes Mobile (`app/src/ntfyCore.ts` + `app/src/ntfyClient.ts`), wired into [notifications.ts](../../app/src/notifications.ts).
- Add a **PC alerts (ntfy)** `SettingsCard` in **Settings → Connection** ([SettingsScreen.tsx](../../app/src/screens/SettingsScreen.tsx)) supporting QR scan (`expo-camera`), masked manual URL entry, connection status, monitor-mode coupling guidance, atomic replacement, and disconnect.
- Store the private subscription URL in `expo-secure-store` (never plaintext SQLite) and never display the secret topic after saving.
- Deduplicate ntfy alerts against seen IDs, open foreground sessions, and recently delivered live gateway alerts; support `message_clear` cancellation by `sequence_id`.
- Maintain web parity via no-op stubs in [notifications.web.ts](../../app/src/notifications.web.ts) and a read-only card on `Platform.OS === "web"`.
- Update [NOTIFICATIONS.md](../../NOTIFICATIONS.md) and [ADR 0005](../adr/0005-notifications.md) to document the embedded single-app path.

### Material exclusions
- **No PC-side changes:** Existing `ntfy.exe`, Tailscale Serve mapping, `phone-notify` Hermes plugin, and `tools/notifications/show-subscription-qr.ps1` remain unchanged.
- **No Firebase / FCM / external accounts.**
- **No Hermes gateway core changes.**
- **Android OS boundary:** Without FCM, Android can still stop a force-killed app; background PC alerts rely on Hermes Mobile's `Connection monitor` foreground service set to **Always** (surfaced explicitly in the Settings UI).

## 2. Result and UI design contract

### Design revision & visual references
- **Approved revision:** `embedded-ntfy-v2`
- **Saved visual assets:** [preview.png](../designs/embedded-ntfy-v1/preview.png) and [preview.html](../designs/embedded-ntfy-v1/preview.html) (synthetic 390dp phone-frame preview using `app/src/theme.ts`, `UI.tsx`, and `SettingsScreen.tsx` tokens; not a native screenshot).

### Component and token map
| Element | Existing primitive / source | Tokens & constraints |
| --- | --- | --- |
| Card container | `SettingsCard` in `app/src/screens/SettingsScreen.tsx` | `colors.surface`, `borderRadius: 22`, hairline `colors.border`, `padding: 16`, `gap: 12`; `iconTile` 38×38 `borderRadius: 13`, Ionicons `flash-outline` in `colors.accent` on `colors.accentSurface`. **No header pill badge.** |
| Status & body text | `styles.description` in `SettingsScreen.tsx` | `accessibilityLiveRegion="polite"` on status and validation error lines. Colors: `colors.muted` (idle/unconfigured), `colors.accent` (`Connected · <host>`), `colors.warning` (`Reconnecting · <host>`), `colors.danger` (terminal/config/validation error). |
| Action buttons | `Button` in `app/src/components/UI.tsx` | `minHeight: 48`, `borderRadius: 16`. Primary (`colors.accent`/`colors.ink`) for **Scan QR code**, **Save**, **Turn on Always**; `secondary` (`colors.raised`/`colors.text`) for **Enter subscription URL**, **Cancel**, **Retry now**, **Replace subscription**, **Disconnect**. Stack vertically (no side-by-side buttons) for 320dp / `fontScale > 1.2` safety. Disable buttons while async operations are in flight. |
| Manual URL input | `TextInput` styled with `ui.input` (`UI.tsx`) | `secureTextEntry={true}`, placeholder `ntfy://host.ts.net/topic`, `autoCapitalize="none"`, `autoCorrect={false}`, `accessibilityLabel="ntfy subscription URL"`. Clear component state immediately on Save/Cancel. |
| QR scanner | `CameraView` + `useCameraPermissions` (`expo-camera`) | Match `PlaceVisitsSettings.tsx:287–308`: `height: 230`, `borderRadius: 12`, `barcodeScannerSettings={{ barcodeTypes: ["qr"] }}`, `Cancel scan` secondary button, permission denial and `onMountError` handling. |
| Monitor warning callout | Inline `View` matching `DESIGN.md` warning card | `colors.warningSurface` background, `colors.warning` border/text. Shown whenever configured and `monitorMode !== "always"` (distinct copy for `off` vs `whileturnruns`), with one-tap **Turn on Always** wrapped in `try/catch` + `Alert.alert("Could not save setting")`. |
| Destructive confirm | `Alert.alert` | Confirm before **Disconnect** (clears SecureStore, stops WebSocket, resets cursor). |
| Web (`Platform.OS === "web"`) | `SettingsCard` | Minimal read-only card: `"PC alerts are available in the Android app."` with no action buttons. |

### State transitions & edge cases
1. **Mutually exclusive setup sub-states:** `idle` (shows `Not set up`, **Scan QR code**, **Enter subscription URL**), `scanning` (`CameraView` + **Cancel scan**), and `manualEntry` (`secureTextEntry` input + inline validation error + stacked **Save** / **Cancel**).
2. **Connected / Reconnecting / Error:** Displays `Connected · <host[:port]>` or `Reconnecting · <host[:port]>` (never the topic). Always keeps **Replace subscription** (atomic: only overwrites SecureStore after new QR/URL validates) and **Disconnect** available.
3. **Notification permission coupling:** When PC alerts are configured and Android notification permission is `"blocked"` or `"request"`, show a brief hint pointing to the adjacent **Notifications** card.

## 3. Independent planning design review

- **Review rounds:**
  - `embedded-ntfy-v1` → Verdict: `changes_requested` (5 required blockers, 4 optional suggestions).
  - `embedded-ntfy-v2` (delta) → Verdict: **`clear`** (0 remaining blockers).
- **Reviewer:** Fresh independent `research` subagent (`Independent Design Reviewer`, conversation `ef590b3e-b2c5-4782-97ba-fe265eb06b3f`, model: inherited session model).
- **Resolved blockers from v1 → v2:**
  1. Separated `idle` and `manualEntry` into mutually exclusive sub-states and stacked `Save` above `Cancel` vertically.
  2. Removed non-standard header pill badge (`Not set up` moved to standard status line) and aligned `Disconnect` to standard `Button` `secondary` + confirmation `Alert.alert`.
  3. Replaced unimplementable partial-mask input preview with `secureTextEntry={true}` + clear-on-save.
  4. Extended monitor-mode warning callout to cover `whileturnruns` as well as `off`, with `try/catch` around `setMonitorMode("always")`.
  5. Preserved **Replace subscription** in Reconnecting/Error states with atomic SecureStore replacement.
- **Adopted optional suggestions:** `colors.warning` for transient reconnect vs `colors.danger` for terminal/validation errors; in-flight button disabling; read-only web card; notification-permission hint.
- **Residual preview limits (verify during implementation):** Active `CameraView` QR scanning, Ionicons `flash-outline` rendering, `accessibilityLiveRegion` announcements, and 320dp / `fontScale > 1.2` native layout.

## 4. Execution steps and technical design

### Step 1: Pure ntfy protocol & validation core (`app/src/ntfyCore.ts`, `app/src/ntfyCore.test.ts`)
- `parseNtfySubscriptionUrl(raw: string)`:
  - Accepts `ntfy://<host.ts.net[:port]>/<topic>` or `https://<host.ts.net[:port]>/<topic>`.
  - Enforces private `*.ts.net` hostname (case-insensitive, non-empty label before `.ts.net`), optional valid port, single path segment matching `/^[A-Za-z0-9_-]{1,64}$/`, and rejects username, password, query, fragment, backslashes, or nested paths (consistent with `tools/config.mjs` and `tools/notifications/plugin/phone-notify/__init__.py`).
  - Returns `{ hostLabel, wsUrl, topic }` without embedding credentials in error messages.
- `parseNtfyFrame(raw: string)`:
  - Parses JSON frames from ntfy WebSocket (`open`, `keepalive`, `message`, `message_clear`).
  - Extracts `id`, `title`, `message`, `priority` (1–5), `click` (validated via `routeFromUrl` from `app/src/notificationCore.ts`), and `sequence_id`.
- Bounded exponential backoff helper (e.g., 2s → 4s → 8s → 16s → 30s cap with jitter).

### Step 2: Embedded WebSocket subscriber & SecureStore adapter (`app/src/ntfyClient.ts`, `app/src/ntfyClient.test.ts`)
- Store/read/delete subscription URL in `expo-secure-store` under a dedicated key (e.g., `hermes_ntfy_subscription_v1`).
- Track status via `useSyncExternalStore`-compatible store: `{ configured, hostLabel, status: "unconfigured" | "connecting" | "connected" | "reconnecting" | "error", errorMessage?: string }`.
- Manage `WebSocket` connection to `${wsUrl}${lastId ? "?since=" + encodeURIComponent(lastId) : ""}`:
  - First-ever connect (no persisted `lastId`): connect live-only (no `since` query) so old history is not replayed.
  - Persist `last_ntfy_id` in `hermes-notifications.db` (key-value table `meta`) after processing each `message` frame so reconnects catch missed alerts without replay storms.
  - Subscribe to `@react-native-community/netinfo` to trigger immediate reconnect when connectivity returns.
  - Expose `start()`, `stop()`, `retryNow()`, `saveSubscription(rawUrl)` (atomic validate → save → reconnect), and `clearSubscription()` (delete SecureStore → stop → clear cursor).

### Step 3: Integrate with notification runtime & deduplication (`app/src/notifications.ts`, `app/src/notifications.web.ts`, `app/src/notifications.test.ts`)
- Wire `ntfyClient` lifecycle into `setupNotifications()`, `registerNotifications()` foreground runner, and `reconcileService()`:
  - Keep `ntfyClient` active while the app is in the foreground OR while the `Connection monitor` foreground service is running; stop cleanly when disconnected or unconfigured.
- Handle incoming ntfy `message` frames:
  - Deduplicate via `seen` table key `ntfy:${frame.id}`.
  - If `click` resolves to `{ kind: "session", sessionId }` and `visibleSession(sessionId)` is true, mark seen and suppress.
  - Cross-path dedup: track a short in-memory timestamp map of recently delivered live gateway notifications per `sessionId` (e.g., 15s window while gateway is connected); suppress redundant generic ntfy alerts for the same session within that window, while always delivering alerts for unsubscribed/Desktop-only sessions or when the gateway is disconnected.
  - Display via Notifee: `channelId = frame.priority >= 4 ? urgentChannel : eventsChannel`, `id = frame.sequence_id ? "ntfy-seq:" + frame.sequence_id : "ntfy:" + frame.id`, `visibility: AndroidVisibility.PRIVATE`, `data: { url: validatedClick, origin: configuredOrigin }`.
- Handle `message_clear` frames:
  - Cancel `notifee.cancelNotification("ntfy-seq:" + frame.sequence_id)`.
- Add matching no-op exports to `app/src/notifications.web.ts` so `webParity.typecheck.ts` and `test:web` pass.

### Step 4: Settings → Connection UI (`app/src/screens/SettingsScreen.tsx`)
- Implement the **PC alerts (ntfy)** `SettingsCard` strictly following `embedded-ntfy-v2` and the component/token map above.
- Keep `SettingsScreen` clean and modular (extract `NtfyAlertsCard` into `app/src/components/NtfyAlertsCard.tsx` if helpful to keep `SettingsScreen.tsx` focused).

### Step 5: Documentation updates
- Update [NOTIFICATIONS.md](../../NOTIFICATIONS.md) to document subscribing directly inside Hermes Mobile (**Settings → Connection → PC alerts (ntfy)**) alongside the optional separate-app note.
- Add a brief refinement note to [ADR 0005](../adr/0005-notifications.md) recording the single-app embedded tailnet ntfy subscriber.

## 5. Acceptance criteria and verification

### Automated checks (during execution)
Run from repository root:
1. `npm run typecheck`
2. `npm run format:check`
3. `npm run test:host` (including new `ntfyCore.test.ts`, `ntfyClient.test.ts`, and updated `notifications.test.ts`)
4. `npm run test:web` (verifying Settings → Connection renders cleanly on web without unexpected WebSockets or console errors)
5. `npm run build:android:bundle`
6. `npm run test:android -- -Offline` (or full `npm run test:android` if cache needs refresh) + verify Gradle teardown per `AGENTS.md`

### Owner handset acceptance (after APK build/install)
1. Open **Settings → Connection → PC alerts (ntfy)**, scan QR from `pwsh -NoProfile -File tools/notifications/show-subscription-qr.ps1`, confirm `Connected · <host.ts.net[:port]>` (no topic visible).
2. Set **Background monitor** to **Always** (verify warning callout disappears).
3. Background Hermes Mobile, trigger a Desktop Hermes turn and an approval request, verify alert arrives in Hermes Mobile, tapping opens the session, and resolving the request clears the notification.
4. Confirm no duplicate alerts when viewing the chat in foreground or when live gateway alert already fired.
5. Uninstall the separate `ntfy` Android app.

## 6. Execution handoff

- **Orchestrator:** `$orchestrate` (main chat orchestrating; main runs verification checks and owns integration).
- **Recommended main model / effort:** GPT-6.2 Sol / Medium (selected in composer/CLI; this plan does not switch models).
- **Specialist roles:**
  - **Implementor:** Scoped to `app/src/ntfyCore*`, `app/src/ntfyClient*`, `app/src/notifications*.ts`, `app/src/screens/SettingsScreen.tsx` (and optional `app/src/components/NtfyAlertsCard.tsx`), and doc updates, preserving all existing uncommitted work in the checkout.
  - **Independent code reviewer (zero-tool):** Reviews the diff, tests, and UI implementation against the saved `embedded-ntfy-v2` contract and [preview.png](../designs/embedded-ntfy-v1/preview.png).
- **User actions required:** None until implementation and preview APK build are ready; then perform the handset QR scan and acceptance checks above.
- **Execution invocation:**

```text
$orchestrate docs/plans/2026-12-10-embedded-ntfy.md
```
