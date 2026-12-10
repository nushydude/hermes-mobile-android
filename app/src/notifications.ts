import notifee, {
  AndroidForegroundServiceType,
  AndroidImportance,
  AndroidStyle,
  AndroidVisibility,
  EventType,
  type Event,
} from "@notifee/react-native";
import { AppState, Linking } from "react-native";
import * as SQLite from "expo-sqlite";
import { appManager } from "./state";
import {
  eventKey,
  routeFromUrl,
  safeChoices,
  sessionUrl,
  taskTerminalKey,
} from "./notificationCore";
import { getMonitorMode, subscribeMonitorMode } from "./preferences";
import { notificationText, notificationLiteral } from "./notificationText";
import { monitorStatus } from "./components/monitorStatus";
import { formatMonitorPulse } from "./components/monitorPulse";
import { missionControlNative } from "./components/missionControlNative";
import { initializeNtfy, setNtfyActive, setNtfyHandlers } from "./ntfyClient";
import type { NtfyMessageFrame } from "./ntfyCore";

let db: SQLite.SQLiteDatabase | null = null;
const seenFallback = new Set<string>();
function getDb(): SQLite.SQLiteDatabase | null {
  if (db) return db;
  try {
    const opened = SQLite.openDatabaseSync("hermes-notifications.db");
    opened.execSync(
      "CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY NOT NULL, created INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS seen_created ON seen(created);",
    );
    db = opened;
  } catch {
    return null;
  }
  return db;
}
function hasSeen(key: string): boolean {
  const database = getDb();
  if (!database) return seenFallback.has(key);
  try {
    return Boolean(database.getFirstSync("SELECT key FROM seen WHERE key = ?", key));
  } catch {
    return seenFallback.has(key);
  }
}
const urgentChannel = "hermes-urgent";
const eventsChannel = "hermes-events";
const tasksChannel = "hermes-tasks";
const serviceChannel = "hermes-monitor";
const idFor = (origin: string, session: string, prompt: string) =>
  `prompt:${encodeURIComponent(JSON.stringify([origin, session, prompt]))}`;
let runnerResolve: (() => void) | null = null;
let lastPulseKey = "";
let started = false,
  starting = false,
  idle: ReturnType<typeof setTimeout> | null = null;
let serviceTail = Promise.resolve();
let notificationTail = Promise.resolve();
let monitorWatchInstalled = false,
  monitorFailed = false;
let clearedMissionSnapshot = false;
const monitorListeners = new Set<() => void>();
export type DeepLinkAction = "inbox" | "ops";
const deepLinkListeners = new Set<(action: DeepLinkAction) => void>();
let pendingDeepLinkAction: DeepLinkAction | null = null;
let routeGeneration = 0;
const CROSS_PATH_DEDUP_MS = 15_000;
const recentGatewayAlertAt = new Map<string, number>();

function syncNtfyActive() {
  setNtfyActive(AppState.currentState === "active" || started);
}

function wireNtfy() {
  setNtfyHandlers({
    onMessage: handleNtfyMessage,
    onClear: handleNtfyClear,
  });
  void initializeNtfy()
    .then(() => syncNtfyActive())
    .catch(() => {});
}

function handleNtfyMessage(frame: NtfyMessageFrame) {
  return enqueue(() => handleNtfyMessageNow(frame));
}

async function handleNtfyMessageNow(frame: NtfyMessageFrame) {
  const key = `ntfy:${frame.id}`;
  if (hasSeen(key)) return;
  const parsedRoute = frame.click ? routeFromUrl(frame.click) : null;
  const sessionId = parsedRoute?.kind === "session" ? parsedRoute.sessionId : null;
  if (sessionId && visibleSession(sessionId)) {
    remember(key);
    return;
  }
  if (sessionId && appManager.getState().connection === "ready") {
    const lastGatewayAt = recentGatewayAlertAt.get(sessionId);
    if (lastGatewayAt !== undefined && Date.now() - lastGatewayAt < CROSS_PATH_DEDUP_MS) {
      remember(key);
      return;
    }
  }
  await channels();
  if (sessionId && visibleSession(sessionId)) {
    remember(key);
    return;
  }
  const configuredOrigin = appManager.getConfiguredOrigin() ?? "";
  await notifee.displayNotification({
    id: frame.sequence_id ? `ntfy-seq:${frame.sequence_id}` : `ntfy:${frame.id}`,
    title: notificationLiteral(frame.title || "Hermes"),
    body: notificationLiteral(frame.message || "Hermes update"),
    data: {
      url: frame.click || "hermesmobile://ops",
      origin: configuredOrigin,
      source: "ntfy",
    },
    android: {
      channelId: frame.priority >= 4 ? urgentChannel : eventsChannel,
      pressAction: { id: "default" },
      visibility: AndroidVisibility.PRIVATE,
    },
  });
  remember(key);
}

function handleNtfyClear(sequenceId: string) {
  return enqueue(async () => {
    await notifee.cancelNotification(`ntfy-seq:${sequenceId}`);
  });
}
export function subscribeDeepLinkAction(listener: (action: DeepLinkAction) => void): () => void {
  deepLinkListeners.add(listener);
  if (pendingDeepLinkAction !== null) {
    const action = pendingDeepLinkAction;
    pendingDeepLinkAction = null;
    listener(action);
  }
  return () => {
    deepLinkListeners.delete(listener);
  };
}
function emitDeepLinkAction(action: DeepLinkAction) {
  if (deepLinkListeners.size === 0) {
    pendingDeepLinkAction = action;
    return;
  }
  for (const listener of deepLinkListeners) listener(action);
}
function emitMonitorStatus() {
  for (const listener of monitorListeners) listener();
}
export function getMonitorStatus() {
  return monitorStatus({
    mode: getMonitorMode(),
    started,
    starting,
    idle: !!idle,
    configured: appManager.getState().credentialsConfigured,
    active: AppState.currentState === "active",
    failed: monitorFailed,
  });
}
export function subscribeMonitorStatus(listener: () => void) {
  let previous = getMonitorStatus();
  const notify = () => {
    const next = getMonitorStatus();
    if (next === previous) return;
    previous = next;
    listener();
  };
  monitorListeners.add(notify);
  const unstate = appManager.subscribe(notify),
    unmode = subscribeMonitorMode(notify),
    appState = AppState.addEventListener("change", notify);
  return () => {
    monitorListeners.delete(notify);
    unstate();
    unmode();
    appState.remove();
  };
}
function installMonitorWatch() {
  if (monitorWatchInstalled) return;
  monitorWatchInstalled = true;
  appManager.subscribe(reconcileService);
  subscribeMonitorMode(reconcileService);
  AppState.addEventListener("change", reconcileService);
}
function enqueue(work: () => Promise<void>) {
  notificationTail = notificationTail.catch(() => {}).then(work);
  return notificationTail;
}
function channelForEvent(type: string, payload: Record<string, unknown>): string {
  if (type === "approval.request" || type === "clarify.request" || type === "tool.output_risk")
    return urgentChannel;
  if (type === "message.complete") {
    return payload.status && payload.status !== "complete" && payload.status !== "interrupted"
      ? urgentChannel
      : eventsChannel;
  }
  if (type === "subagent.complete") {
    return payload.status === "failed" || payload.status === "error" || payload.status === "timeout"
      ? urgentChannel
      : tasksChannel;
  }
  return eventsChannel;
}
async function channels() {
  await notifee.createChannel({
    id: urgentChannel,
    name: "Hermes urgent actions",
    importance: AndroidImportance.HIGH,
  });
  await notifee.createChannel({
    id: eventsChannel,
    name: "Hermes updates",
    importance: AndroidImportance.DEFAULT,
  });
  await notifee.createChannel({
    id: tasksChannel,
    name: "Hermes background tasks",
    importance: AndroidImportance.LOW,
  });
  await notifee.createChannel({
    id: serviceChannel,
    name: "Connection monitor",
    importance: AndroidImportance.LOW,
  });
}
function visibleSession(session: string) {
  return AppState.currentState === "active" && appManager.getState().activeSessionId === session;
}
function remember(key: string) {
  const database = getDb();
  if (!database) {
    seenFallback.add(key);
    if (seenFallback.size > 512) {
      const first = seenFallback.values().next().value;
      if (first !== undefined) seenFallback.delete(first);
    }
    return;
  }
  try {
    database.runSync("INSERT OR IGNORE INTO seen (key, created) VALUES (?, ?)", key, Date.now());
    database.runSync("DELETE FROM seen WHERE created < ?", Date.now() - 30 * 86400000);
    database.runSync(
      "DELETE FROM seen WHERE rowid IN (SELECT rowid FROM seen ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET 4096)",
    );
  } catch {
    seenFallback.add(key);
  }
}
function stopService() {
  if (!started && !starting && !idle) return;
  if (idle) clearTimeout(idle);
  idle = null;
  emitMonitorStatus();
  serviceTail = serviceTail
    .catch(() => {})
    .then(async () => {
      if (!started && !starting) return;
      await notifee.stopForegroundService();
      started = false;
      starting = false;
      lastPulseKey = "";
      syncNtfyActive();
      emitMonitorStatus();
      runnerResolve?.();
      runnerResolve = null;
      if (getMonitorMode() !== "off" && AppState.currentState === "active") reconcileService();
    })
    .catch(() => {});
}
function reconcileService() {
  syncNtfyActive();
  const state = appManager.getState();
  if (!state.credentialsConfigured) {
    pendingDeepLinkAction = null;
    if (missionControlNative.available && !clearedMissionSnapshot) {
      clearedMissionSnapshot = true;
      void missionControlNative.clearSnapshot().catch(() => {});
    }
  } else {
    clearedMissionSnapshot = false;
  }
  const mode = getMonitorMode();
  if (mode === "off") return stopService();
  const pulse = formatMonitorPulse(state);
  const nextPulseKey = `${pulse.title}\0${pulse.body}`;
  const busy = pulse.runningCount > 0 || pulse.urgentCount > 0;
  if (started && nextPulseKey !== lastPulseKey) {
    lastPulseKey = nextPulseKey;
    serviceTail = serviceTail
      .catch(() => {})
      .then(async () => {
        if (!started || getMonitorMode() === "off") return;
        const latest = formatMonitorPulse(appManager.getState());
        const latestKey = `${latest.title}\0${latest.body}`;
        await notifee.displayNotification({
          id: "hermes-monitor",
          title: notificationLiteral(latest.title),
          body: notificationLiteral(latest.body),
          android: {
            channelId: serviceChannel,
            asForegroundService: true,
            foregroundServiceTypes: [
              AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
            ],
            ongoing: true,
            onlyAlertOnce: true,
            pressAction: { id: "default" },
          },
        });
        lastPulseKey = latestKey;
      })
      .catch(() => {
        lastPulseKey = "";
      });
  }
  if (mode === "whileturnruns" && !busy) {
    if (started && !idle) {
      idle = setTimeout(stopService, 3 * 60 * 1000);
      emitMonitorStatus();
    }
    return;
  }
  if (idle) {
    clearTimeout(idle);
    idle = null;
    emitMonitorStatus();
  }
  if (AppState.currentState !== "active" || started || starting || !state.credentialsConfigured)
    return;
  starting = true;
  monitorFailed = false;
  emitMonitorStatus();
  serviceTail = serviceTail
    .catch(() => {})
    .then(async () => {
      if (AppState.currentState !== "active" || getMonitorMode() === "off") {
        starting = false;
        emitMonitorStatus();
        return;
      }
      await channels();
      const current = appManager.getState();
      const startPulse = formatMonitorPulse(current);
      if (
        AppState.currentState !== "active" ||
        getMonitorMode() === "off" ||
        (getMonitorMode() === "whileturnruns" &&
          startPulse.runningCount === 0 &&
          startPulse.urgentCount === 0)
      ) {
        starting = false;
        emitMonitorStatus();
        return;
      }
      await notifee.displayNotification({
        id: "hermes-monitor",
        title: notificationLiteral(startPulse.title),
        body: notificationLiteral(startPulse.body),
        android: {
          channelId: serviceChannel,
          asForegroundService: true,
          foregroundServiceTypes: [
            AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
          ],
          ongoing: true,
          onlyAlertOnce: true,
          pressAction: { id: "default" },
        },
      });
      started = true;
      starting = false;
      lastPulseKey = `${startPulse.title}\0${startPulse.body}`;
      syncNtfyActive();
      emitMonitorStatus();
    })
    .catch(() => {
      starting = false;
      monitorFailed = true;
      emitMonitorStatus();
    });
}
export function registerNotifications() {
  wireNtfy();
  notifee.registerForegroundService(
    () =>
      new Promise<void>((resolve) => {
        runnerResolve = resolve;
        started = true;
        syncNtfyActive();
        emitMonitorStatus();
        installMonitorWatch();
        void appManager
          .initialize()
          .then(reconcileService)
          .catch(() => {});
      }),
  );
  notifee.onBackgroundEvent(async (event) => {
    try {
      await handleEvent(event);
    } catch {}
  });
}
export function setupNotifications() {
  wireNtfy();
  const unlisten = notifee.onForegroundEvent((event) => {
    void handleEvent(event).catch(() => {});
  });
  installMonitorWatch();
  const link = Linking.addEventListener("url", ({ url }) => {
    void route(url).catch(() => {});
  });
  void Linking.getInitialURL()
    .then((url) => (url ? route(url) : undefined))
    .catch(() => {});
  void notifee
    .getInitialNotification()
    .then((initial) =>
      initial?.notification.data ? routeNotification(initial.notification.data) : undefined,
    )
    .catch(() => {});
  reconcileService();
  return () => {
    unlisten();
    link.remove();
  };
}
async function route(url: string) {
  const parsed = routeFromUrl(url);
  if (!parsed) return;
  const gen = ++routeGeneration;
  await appManager.initialize();
  if (gen !== routeGeneration || !appManager.getState().credentialsConfigured) return;
  if (parsed.kind === "session") {
    if (gen !== routeGeneration) return;
    await appManager.openSession(parsed.sessionId, {
      valid: () => gen === routeGeneration && appManager.getState().credentialsConfigured,
    });
    return;
  }
  if (gen !== routeGeneration) return;
  appManager.goHome();
  emitDeepLinkAction(parsed.kind);
}
async function routeNotification(data: Record<string, unknown>) {
  await appManager.initialize();
  const configuredOrigin = appManager.getConfiguredOrigin();
  if (
    typeof data.url === "string" &&
    (data.origin === configuredOrigin ||
      (data.source === "ntfy" && (!data.origin || data.origin === configuredOrigin)))
  )
    await route(data.url);
}
async function handleEvent(event: Event) {
  const data = event.detail.notification?.data;
  if (event.type === EventType.PRESS && data) {
    await routeNotification(data);
    return;
  }
  const choice = event.detail.pressAction?.id;
  if (event.type !== EventType.ACTION_PRESS || !data || (choice !== "once" && choice !== "deny"))
    return;
  try {
    await appManager.respondNotificationApproval(data, choice);
    if (event.detail.notification?.id)
      await notifee.cancelNotification(event.detail.notification.id);
  } catch {
    await channels();
    await notifee.displayNotification({
      title: "Could not respond to approval",
      body: "Open Hermes Mobile to check the request.",
      android: { channelId: urgentChannel, pressAction: { id: "default" } },
    });
  }
}
const notificationTypes = new Set([
  "approval.request",
  "approval.settled",
  "approval.cancelled",
  "clarify.request",
  "clarify.settled",
  "message.complete",
  "subagent.complete",
  "tool.output_risk",
]);
export function notifyEvent(origin: string, event: any) {
  if (!notificationTypes.has(event?.type)) return Promise.resolve();
  return enqueue(() => notifyEventNow(origin, event));
}
async function notifyEventNow(origin: string, event: any) {
  if (appManager.getConfiguredOrigin() !== origin) return;
  const session = event.session_id,
    p = event.payload ?? {};
  if (!session || typeof session !== "string") return;
  if (
    ["approval.settled", "approval.cancelled", "clarify.settled"].includes(event.type) &&
    typeof p.prompt_id === "string"
  ) {
    await notifee.cancelNotification(idFor(origin, session, p.prompt_id));
    return;
  }
  if (
    ![
      "message.complete",
      "approval.request",
      "clarify.request",
      "subagent.complete",
      "tool.output_risk",
    ].includes(event.type)
  )
    return;
  const key =
    event.type === "subagent.complete"
      ? taskTerminalKey(origin, event)
      : (event.type === "approval.request" || event.type === "clarify.request") &&
          typeof p.prompt_id === "string" &&
          Number.isSafeInteger(event.execution_generation)
        ? JSON.stringify([origin, session, p.prompt_id, event.execution_generation, event.type])
        : eventKey(origin, event);
  if (!key) return;
  if (hasSeen(key)) return;
  if (visibleSession(session)) {
    remember(key);
    return;
  }
  await channels();
  if (appManager.getConfiguredOrigin() !== origin) return;
  if (visibleSession(session)) {
    remember(key);
    return;
  }
  const prompt = typeof p.prompt_id === "string" ? p.prompt_id : "";
  const approval = event.type === "approval.request";
  const actions =
    approval && prompt && Number.isSafeInteger(event.execution_generation)
      ? safeChoices(p.choices).map((choice) => ({
          title: choice === "once" ? "Allow once" : "Deny",
          pressAction: { id: choice },
        }))
      : [];
  const state = appManager.getState();
  const info = state.chats[session]?.snapshot?.info;
  const title =
    state.sessions.find((row) => row.id === session)?.title ||
    (info && typeof info === "object" && "title" in info ? info.title : undefined);
  const copy = notificationText(event.type, p, title);
  await notifee.displayNotification({
    id: prompt
      ? idFor(origin, session, prompt)
      : event.type === "subagent.complete"
        ? `task:${encodeURIComponent(key)}`
        : event.type === "tool.output_risk"
          ? `risk:${encodeURIComponent(key)}`
          : `turn:${encodeURIComponent(JSON.stringify([origin, session]))}`,
    title: notificationLiteral(copy.title),
    body: notificationLiteral(copy.body),
    data: {
      url: sessionUrl(session),
      origin,
      session,
      prompt,
      generation: String(event.execution_generation ?? ""),
    },
    android: {
      channelId: channelForEvent(event.type, p),
      pressAction: { id: "default" },
      actions,
      visibility: AndroidVisibility.PRIVATE,
      style: { type: AndroidStyle.BIGTEXT, text: notificationLiteral(copy.expanded) },
    },
  });
  const now = Date.now();
  recentGatewayAlertAt.set(session, now);
  if (recentGatewayAlertAt.size > 64) {
    for (const [keySession, ts] of recentGatewayAlertAt) {
      if (now - ts >= CROSS_PATH_DEDUP_MS) recentGatewayAlertAt.delete(keySession);
    }
  }
  remember(key);
}
export async function requestNotificationPermission() {
  return notifee.requestPermission();
}
export async function getNotificationPermission() {
  return notifee.getNotificationSettings();
}
export async function openNotificationSettings() {
  return notifee.openNotificationSettings();
}

export function reconcileSnapshot(origin: string, session: string, snapshot: any) {
  return enqueue(() => reconcileSnapshotNow(origin, session, snapshot));
}
async function reconcileSnapshotNow(origin: string, session: string, snapshot: any) {
  if (appManager.getConfiguredOrigin() !== origin) return;
  const active = new Set(
    (Array.isArray(snapshot.prompts) ? snapshot.prompts : [])
      .map((p: any) => p?.prompt_id)
      .filter((id: any) => typeof id === "string"),
  );
  for (const p of Array.isArray(snapshot.prompts) ? snapshot.prompts : []) {
    if (!p || typeof p.prompt_id !== "string") continue;
    const type =
      p.question || String(p.kind ?? p.type ?? "").includes("clarify")
        ? "clarify.request"
        : "approval.request";
    await notifyEventNow(origin, {
      type,
      session_id: session,
      execution_generation: p.execution_generation ?? snapshot.execution_generation,
      payload: p,
    });
  }
  const shown = await notifee.getDisplayedNotifications();
  if (appManager.getConfiguredOrigin() !== origin) return;
  for (const entry of shown) {
    const data = entry.notification?.data;
    if (
      data?.origin === origin &&
      data.session === session &&
      typeof data.prompt === "string" &&
      data.prompt &&
      !active.has(data.prompt) &&
      entry.notification?.id
    )
      await notifee.cancelNotification(entry.notification.id);
  }
}
