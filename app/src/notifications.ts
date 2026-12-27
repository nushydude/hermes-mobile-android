import notifee, {
  AndroidForegroundServiceType,
  AndroidImportance,
  AndroidStyle,
  AndroidVisibility,
  EventType,
  type Event,
  type Notification,
} from "@notifee/react-native";
import { AppState, Linking } from "react-native";
import * as SQLite from "expo-sqlite";
import { appManager } from "./state";
import {
  eventKey,
  offersDeny,
  routeFromUrl,
  sessionUrl,
  taskTerminalKey,
} from "./notificationCore";
import { getMonitorMode, isMonitorModeKnown, subscribeMonitorMode } from "./preferences";
import { notificationText, notificationLiteral } from "./notificationText";
import { monitorStatus } from "./components/monitorStatus";
import { formatMonitorPulse } from "./components/monitorPulse";
import { missionControlNative } from "./components/missionControlNative";
import { secureRequestChat } from "./components/secureRequest";
import { APPROVAL_CHECK_MINUTES } from "./components/alertCoverage";
import { fleetStore } from "./state/fleetStore";
import { SECURE_DELETE } from "./secureDelete";
import type { SecureRequest } from "./types";
import {
  checkNtfyConnection,
  initializeNtfy,
  setNtfyActive,
  setNtfyHandlers,
  type NtfyDeliveredFrame,
  type NtfyFrameContext,
} from "./ntfyClient";

let db: SQLite.SQLiteDatabase | null = null;
const seenFallback = new Set<string>();
function getDb(): SQLite.SQLiteDatabase | null {
  if (db) return db;
  try {
    const opened = SQLite.openDatabaseSync("hermes-notifications.db");
    opened.execSync(
      SECURE_DELETE +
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
const SECURE_ALERT = "secure:";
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
let connected = false;
let clearedMissionSnapshot = false;
const monitorListeners = new Set<() => void>();
const CHECK_MS = APPROVAL_CHECK_MINUTES * 60 * 1000;
/** After a connection, let the recent chats subscribe again first. */
const CHECK_SETTLE_MS = 10 * 1000;
let checkTimer: ReturnType<typeof setTimeout> | null = null,
  checking = false,
  lastCheck = 0;
export type DeepLinkAction = "inbox" | "ops";
const deepLinkListeners = new Set<(action: DeepLinkAction) => void>();
let pendingDeepLinkAction: DeepLinkAction | null = null;
let routeGeneration = 0;
let currentNtfySubscriptionGen: number | null = null;
const CROSS_PATH_CORRELATION_TTL_MS = 15 * 60 * 1000;
const MAX_CROSS_PATH_ENTRIES = 512;
const recentGatewayCrossKeys = new Map<string, number>();
const recentNtfyCrossKeys = new Map<string, number>();

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function utf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(input);
  }
  const encoded = unescape(encodeURIComponent(input));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) {
    out[i] = encoded.charCodeAt(i);
  }
  return out;
}

function sha256HexPrefix32(input: string): string {
  const bytes = utf8Bytes(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = "";
  for (let i = 0; i < 4; i += 1) {
    hex += h[i].toString(16).padStart(8, "0");
  }
  return hex;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function gatewayCorrelationKeys(origin: string, event: any): string[] {
  if (!origin) return [];
  const keys = new Set<string>();
  const session = nonEmptyString(event?.session_id);
  const p = event?.payload && typeof event.payload === "object" ? event.payload : {};
  const eventId = nonEmptyString(event?.event_id) ?? nonEmptyString(p.event_id);
  if (eventId) {
    keys.add(JSON.stringify([origin, "event", eventId]));
  }
  if (event?.type === "approval.request" || event?.type === "clarify.request") {
    const promptId = nonEmptyString(p.prompt_id) ?? nonEmptyString(p.request_id);
    if (session && promptId) {
      keys.add(JSON.stringify([origin, "req", sha256HexPrefix32(`${session}\0${promptId}`)]));
      keys.add(JSON.stringify([origin, "session-prompt", session, promptId]));
    }
  } else if (event?.type === "message.complete") {
    const turnId = nonEmptyString(p.turn_id) ?? nonEmptyString(event?.turn_id);
    if (session && turnId) {
      keys.add(JSON.stringify([origin, "turn", sha256HexPrefix32(`${session}\0turn\0${turnId}`)]));
      keys.add(JSON.stringify([origin, "session-turn", session, turnId]));
    }
  } else if (event?.type === "subagent.complete") {
    const subId = nonEmptyString(p.subagent_id) ?? nonEmptyString(p.task_id);
    // The hook on the PC knows the task by its session only, and can name another parent.
    const child = nonEmptyString(p.child_session_id);
    if (child)
      keys.add(JSON.stringify([origin, "subagent", sha256HexPrefix32(`\0subagent\0${child}`)]));
    for (const id of [subId, child])
      if (session && id) keys.add(JSON.stringify([origin, "session-subagent", session, id]));
  }
  return Array.from(keys);
}

function ntfyCorrelationKeys(
  origin: string,
  frame: NtfyDeliveredFrame,
  sessionId: string | null,
): string[] {
  const keys = new Set<string>();
  const addGenericEventId = (id: string) => {
    keys.add(JSON.stringify([origin, "event", id]));
    if (sessionId) {
      keys.add(JSON.stringify([origin, "session-prompt", sessionId, id]));
      keys.add(JSON.stringify([origin, "session-turn", sessionId, id]));
      keys.add(JSON.stringify([origin, "session-subagent", sessionId, id]));
    }
  };

  const explicitEventId = nonEmptyString(frame.event_id);
  if (explicitEventId) {
    addGenericEventId(explicitEventId);
  }

  for (const rawTag of frame.tags ?? []) {
    const tag = nonEmptyString(rawTag);
    if (!tag) continue;
    if (tag.startsWith("hermes-event:req:")) {
      const hash = tag.slice("hermes-event:req:".length).trim().toLowerCase();
      if (hash) keys.add(JSON.stringify([origin, "req", hash]));
    } else if (tag.startsWith("hermes-event:turn:")) {
      const hash = tag.slice("hermes-event:turn:".length).trim().toLowerCase();
      if (hash) keys.add(JSON.stringify([origin, "turn", hash]));
    } else if (tag.startsWith("hermes-event:subagent:")) {
      const hash = tag.slice("hermes-event:subagent:".length).trim().toLowerCase();
      if (hash) keys.add(JSON.stringify([origin, "subagent", hash]));
    } else if (tag.startsWith("hermes-event:")) {
      const id = tag.slice("hermes-event:".length).trim();
      if (id) addGenericEventId(id);
    } else if (tag.startsWith("event_id:")) {
      const id = tag.slice("event_id:".length).trim();
      if (id) addGenericEventId(id);
    } else if (tag.startsWith("event:")) {
      const id = tag.slice("event:".length).trim();
      if (id) addGenericEventId(id);
    }
  }

  const seq = nonEmptyString(frame.sequence_id);
  if (seq) {
    if (seq.startsWith("turn-")) {
      const hash = seq.slice(5).trim().toLowerCase();
      if (hash) keys.add(JSON.stringify([origin, "turn", hash]));
    } else if (seq.startsWith("subagent-")) {
      const hash = seq.slice(9).trim().toLowerCase();
      if (hash) keys.add(JSON.stringify([origin, "subagent", hash]));
    } else if (/^[0-9a-f]{32}$/i.test(seq)) {
      keys.add(JSON.stringify([origin, "req", seq.toLowerCase()]));
    }
    if (sessionId) {
      keys.add(JSON.stringify([origin, "session-prompt", sessionId, seq]));
    }
  }

  const promptId = nonEmptyString(frame.prompt_id);
  if (promptId && sessionId) {
    keys.add(JSON.stringify([origin, "req", sha256HexPrefix32(`${sessionId}\0${promptId}`)]));
    keys.add(JSON.stringify([origin, "session-prompt", sessionId, promptId]));
  }

  const turnId = nonEmptyString(frame.turn_id);
  if (turnId && sessionId) {
    keys.add(JSON.stringify([origin, "turn", sha256HexPrefix32(`${sessionId}\0turn\0${turnId}`)]));
    keys.add(JSON.stringify([origin, "session-turn", sessionId, turnId]));
  }

  return Array.from(keys);
}

function pruneCrossPathMap(map: Map<string, number>, now: number): void {
  for (const [k, ts] of map) {
    if (now - ts >= CROSS_PATH_CORRELATION_TTL_MS) {
      map.delete(k);
    }
  }
  while (map.size > MAX_CROSS_PATH_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function recordCrossPathKeys(map: Map<string, number>, keys: string[]): void {
  if (keys.length === 0) return;
  const now = Date.now();
  for (const k of keys) {
    map.delete(k);
    map.set(k, now);
  }
  pruneCrossPathMap(map, now);
}

function hasRecentCrossPathKey(map: Map<string, number>, keys: string[]): boolean {
  if (keys.length === 0) return false;
  const now = Date.now();
  pruneCrossPathMap(map, now);
  return keys.some((k) => {
    const ts = map.get(k);
    return ts !== undefined && now - ts < CROSS_PATH_CORRELATION_TTL_MS;
  });
}

function isStaleNtfyDelivery(capturedOrigin: string, capturedSubGen: number | null): boolean {
  const currentOrigin = appManager.getConfiguredOrigin() ?? "";
  if (currentOrigin !== capturedOrigin) return true;
  if (
    capturedSubGen !== null &&
    currentNtfySubscriptionGen !== null &&
    capturedSubGen !== currentNtfySubscriptionGen
  ) {
    return true;
  }
  return false;
}

function syncNtfyActive() {
  setNtfyActive(AppState.currentState === "active" || started);
}

function wireNtfy() {
  setNtfyHandlers({
    onMessage: handleNtfyMessage,
    onClear: handleNtfyClear,
    onSubscriptionChange: (gen) => {
      currentNtfySubscriptionGen = gen;
    },
  });
  void initializeNtfy()
    .then(() => syncNtfyActive())
    .catch(() => {});
}

function handleNtfyMessage(frame: NtfyDeliveredFrame, context?: NtfyFrameContext) {
  const capturedOrigin = appManager.getConfiguredOrigin() ?? "";
  let capturedSubGen: number | null = currentNtfySubscriptionGen;
  if (typeof context?.subscriptionGeneration === "number") {
    capturedSubGen = context.subscriptionGeneration;
    if (
      currentNtfySubscriptionGen === null ||
      context.subscriptionGeneration > currentNtfySubscriptionGen
    ) {
      currentNtfySubscriptionGen = context.subscriptionGeneration;
    }
  }
  return enqueue(() => handleNtfyMessageNow(frame, capturedOrigin, capturedSubGen));
}

async function handleNtfyMessageNow(
  frame: NtfyDeliveredFrame,
  capturedOrigin: string,
  capturedSubGen: number | null,
) {
  if (isStaleNtfyDelivery(capturedOrigin, capturedSubGen)) return;
  const key = `ntfy:${frame.id}`;
  if (hasSeen(key)) return;
  const parsedRoute = frame.click ? routeFromUrl(frame.click) : null;
  const sessionId = parsedRoute?.kind === "session" ? parsedRoute.sessionId : null;
  if (sessionId && visibleSession(sessionId)) {
    remember(key);
    return;
  }
  const corrKeys = ntfyCorrelationKeys(capturedOrigin, frame, sessionId);
  if (hasRecentCrossPathKey(recentGatewayCrossKeys, corrKeys)) {
    remember(key);
    return;
  }
  await channels();
  if (isStaleNtfyDelivery(capturedOrigin, capturedSubGen)) return;
  if (sessionId && visibleSession(sessionId)) {
    remember(key);
    return;
  }
  if (hasRecentCrossPathKey(recentGatewayCrossKeys, corrKeys)) {
    remember(key);
    return;
  }
  await showAlert({
    id: frame.sequence_id ? `ntfy-seq:${frame.sequence_id}` : `ntfy:${frame.id}`,
    title: notificationLiteral(frame.title || "Hermes"),
    body: notificationLiteral(frame.message || "Hermes update"),
    data: {
      url: frame.click || "hermesmobile://ops",
      origin: capturedOrigin,
      source: "ntfy",
      ...(capturedSubGen !== null ? { subscriptionGeneration: capturedSubGen } : {}),
    },
    android: {
      channelId: frame.priority >= 4 ? urgentChannel : eventsChannel,
      pressAction: { id: "default" },
      visibility: AndroidVisibility.PRIVATE,
    },
  });
  recordCrossPathKeys(recentNtfyCrossKeys, corrKeys);
  remember(key);
}

function handleNtfyClear(sequenceId: string, context?: NtfyFrameContext) {
  const capturedOrigin = appManager.getConfiguredOrigin() ?? "";
  let capturedSubGen: number | null = currentNtfySubscriptionGen;
  if (typeof context?.subscriptionGeneration === "number") {
    capturedSubGen = context.subscriptionGeneration;
    if (
      currentNtfySubscriptionGen === null ||
      context.subscriptionGeneration > currentNtfySubscriptionGen
    ) {
      currentNtfySubscriptionGen = context.subscriptionGeneration;
    }
  }
  return enqueue(async () => {
    if (isStaleNtfyDelivery(capturedOrigin, capturedSubGen)) return;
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
  AppState.addEventListener("change", (next) => {
    reconcileService();
    if (next === "active") checkNtfyConnection();
  });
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
let channelsReady: Promise<unknown> | null = null;
/** Android keeps the channels, so one time for each start of the app is enough. */
function channels() {
  channelsReady ??= notifee
    .createChannels([
      { id: urgentChannel, name: "Hermes urgent actions", importance: AndroidImportance.HIGH },
      { id: eventsChannel, name: "Hermes updates", importance: AndroidImportance.DEFAULT },
      { id: tasksChannel, name: "Hermes background tasks", importance: AndroidImportance.LOW },
      { id: serviceChannel, name: "Connection monitor", importance: AndroidImportance.LOW },
    ])
    .catch((error) => {
      channelsReady = null;
      throw error;
    });
  return channelsReady;
}
function visibleSession(session: string) {
  return AppState.currentState === "active" && appManager.getState().activeSessionId === session;
}
/** Old entries are removed at the first alert after a start and then once in 64. */
let remembered = 0;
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
    if (remembered++ % 64 === 0)
      database.runSync(
        "DELETE FROM seen WHERE created < ? OR rowid IN (SELECT rowid FROM seen ORDER BY created DESC, rowid DESC LIMIT -1 OFFSET 4096)",
        Date.now() - 30 * 86400000,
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
function canCheckApprovals() {
  const { credentialsConfigured, connection } = appManager.getState();
  return (
    credentialsConfigured &&
    connection === "ready" &&
    (started || AppState.currentState === "active")
  );
}
/** Check the chats without live events while the monitor runs or the app is open. */
function scheduleApprovalCheck() {
  if (!canCheckApprovals()) {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = null;
    return;
  }
  if (checkTimer || checking) return;
  // A clock that was set back must not postpone the next check beyond the interval.
  const wait = Math.min(Math.max(CHECK_SETTLE_MS, lastCheck + CHECK_MS - Date.now()), CHECK_MS);
  checkTimer = setTimeout(() => {
    checkTimer = null;
    if (!canCheckApprovals()) return; // the monitor can stop without another event
    checking = true;
    lastCheck = Date.now();
    void checkUnwatchedChats()
      .catch(() => {})
      .finally(() => {
        checking = false;
        scheduleApprovalCheck();
      });
  }, wait);
}
async function checkUnwatchedChats() {
  const origin = appManager.getConfiguredOrigin() ?? "";
  const found = await fleetStore.findUnwatchedApprovals(appManager.getEndpointEpoch());
  if (!found) return;
  await enqueue(async () => {
    for (const { sessionId, title, approvals } of found.answers) {
      // A chat opened during the check gets its alerts from live events.
      if (appManager.isWatching(sessionId)) continue;
      for (const { kind, prompt_id, question } of approvals)
        await notifyEventNow(origin, {
          type: kind === "clarify" ? "clarify.request" : "approval.request",
          session_id: sessionId,
          title,
          unwatched: true,
          payload: { prompt_id, question },
        });
    }
    if (appManager.getConfiguredOrigin() !== origin) return;
    // No event reports that such a request was settled, so a later check clears its alert.
    for (const { notification } of await notifee.getDisplayedNotifications()) {
      const data = notification?.data;
      if (!notification?.id || !data?.unwatched || data.origin !== origin) continue;
      const session = String(data.session);
      const answer = found.answers.find(({ sessionId }) => sessionId === session);
      const waiting = answer
        ? answer.approvals.some(({ prompt_id }) => prompt_id === data.prompt)
        : found.running.includes(session) || appManager.isWatching(session);
      if (!waiting) await notifee.cancelNotification(notification.id);
    }
  });
}
function reconcileService() {
  syncNtfyActive();
  scheduleApprovalCheck();
  const state = appManager.getState();
  if (!state.credentialsConfigured) {
    pendingDeepLinkAction = null;
    if (missionControlNative.available && !clearedMissionSnapshot) {
      clearedMissionSnapshot = true;
      void missionControlNative.clearSnapshot().catch(() => {});
    }
    // Also false while the app starts, when the monitor may already run.
    if (connected) {
      connected = false;
      stopService();
      return;
    }
  } else {
    connected = true;
    clearedMissionSnapshot = false;
  }
  const mode = getMonitorMode();
  if (mode === "off") {
    if (isMonitorModeKnown()) stopService();
    return;
  }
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
  void enqueue(clearOldSecureAlerts).catch(() => {});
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
    .then((initial) => {
      // Android also keeps a press on an action that did not open the app, until the next start.
      const answered = ["deny", "once"].includes(initial?.pressAction?.id ?? "");
      return initial && !answered ? followTap(initial.notification, "start") : undefined;
    })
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
  const configuredOrigin = appManager.getConfiguredOrigin() ?? "";
  if (typeof data.url !== "string") return;
  if (data.source === "ntfy") {
    const dataOrigin = typeof data.origin === "string" ? data.origin : "";
    if (dataOrigin !== configuredOrigin) return;
    if (
      typeof data.subscriptionGeneration === "number" &&
      currentNtfySubscriptionGen !== null &&
      data.subscriptionGeneration !== currentNtfySubscriptionGen
    ) {
      return;
    }
    await route(data.url);
    return;
  }
  if (data.origin === configuredOrigin) {
    await route(data.url);
  }
}
/** Shows an alert that opens something. IDs are used again, so the data tells one showing from the next. */
const showAlert = (alert: Notification) =>
  notifee.displayNotification({ ...alert, data: { ...alert.data, shown: String(Date.now()) } });
/**
 * When each tapped alert was followed. Android reports the tap that opened the app twice: as an event
 * and as the notification that the screen starts with. It keeps the second for later screens too.
 */
const tapsFollowed = new Map<string, { at: number; from: "event" | "start" }>();
const SAME_TAP_MS = 10_000;
async function followTap(alert: Notification, from: "event" | "start") {
  const { id, data } = alert;
  if (!data) return;
  if (id) {
    const showing = `${id}\0${data.shown ?? ""}`;
    const before = tapsFollowed.get(showing);
    if (
      before &&
      (from === "start" || (before.from === "start" && Date.now() - before.at < SAME_TAP_MS))
    )
      return;
    tapsFollowed.set(showing, { at: Date.now(), from });
  }
  await routeNotification(data);
}
async function handleEvent(event: Event) {
  const { notification: alert, pressAction } = event.detail;
  if (!alert?.data) return;
  if (event.type === EventType.PRESS) {
    await followTap(alert, "event");
    return;
  }
  const action = pressAction?.id;
  if (event.type !== EventType.ACTION_PRESS) return;
  if (action === "review") {
    await followTap(alert, "event");
    if (alert.id) await notifee.cancelNotification(alert.id);
    return;
  }
  // "once" can only come from an alert posted by an older version. It must not approve.
  if (action !== "deny" && action !== "once") return;
  try {
    if (action !== "deny") throw new Error("Approvals need review in the app");
    const result = await appManager.denyNotificationApproval(alert.data);
    if (alert.id) await notifee.cancelNotification(alert.id);
    if (result === "denied") return;
    await channels();
    await showAlert({
      // Not in place of the alert, because news about its request would remove it unread.
      id: `settled:${alert.id}`,
      title: "Nothing to deny",
      body: "The request was already answered, or its turn ended. Open the chat to see what happened.",
      data: { url: alert.data.url, origin: alert.data.origin },
      android: {
        channelId: eventsChannel,
        pressAction: { id: "default" },
        visibility: AndroidVisibility.PRIVATE,
        timeoutAfter: 10 * 60_000,
      },
    });
  } catch {
    await channels();
    await showAlert({
      // In place of the alert, so that it also goes away when the request is settled.
      id: alert.id,
      title: "Could not respond to approval",
      body: "Open the chat to check the request.",
      data: alert.data,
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
  const request =
    (event.type === "approval.request" || event.type === "clarify.request") &&
    typeof p.prompt_id === "string" &&
    !!p.prompt_id;
  const key =
    event.type === "subagent.complete"
      ? taskTerminalKey(origin, event)
      : request && Number.isSafeInteger(event.execution_generation)
        ? JSON.stringify([origin, session, p.prompt_id, event.execution_generation, event.type])
        : eventKey(origin, event);
  // The check of other chats knows no generation, so it and live events match on the ID alone.
  const idKey = (by: "live" | "check") =>
    request ? JSON.stringify([origin, session, p.prompt_id, event.type, by]) : null;
  const own = event.unwatched ? idKey("check") : key;
  const other = idKey(event.unwatched ? "live" : "check");
  if (!own || hasSeen(own) || (other && hasSeen(other))) return;
  const settle = () => {
    remember(own);
    const live = event.unwatched ? null : idKey("live");
    if (live) remember(live);
  };
  const corrKeys = gatewayCorrelationKeys(origin, event);
  if (hasRecentCrossPathKey(recentNtfyCrossKeys, corrKeys)) return settle();
  if (visibleSession(session)) return settle();
  await channels();
  if (appManager.getConfiguredOrigin() !== origin) return;
  if (hasRecentCrossPathKey(recentNtfyCrossKeys, corrKeys)) return settle();
  if (visibleSession(session)) return settle();
  const prompt = typeof p.prompt_id === "string" ? p.prompt_id : "";
  const approval = event.type === "approval.request";
  const actions: { title: string; pressAction: { id: string; launchActivity?: string } }[] = [];
  if (approval) {
    // Without launchActivity, Android would not open the app from an action button.
    actions.push({
      title: "Review",
      pressAction: { id: "review", launchActivity: "default" },
    });
    if (prompt && Number.isSafeInteger(event.execution_generation) && offersDeny(p.choices))
      actions.push({ title: "Deny", pressAction: { id: "deny" } });
  }
  const state = appManager.getState();
  const info = state.chats[session]?.snapshot?.info;
  const title =
    state.sessions.find((row) => row.id === session)?.title ||
    (info && typeof info === "object" && "title" in info ? info.title : undefined) ||
    event.title;
  const copy = notificationText(event.type, p, title);
  await showAlert({
    id: prompt
      ? idFor(origin, session, prompt)
      : event.type === "subagent.complete"
        ? `task:${encodeURIComponent(own)}`
        : event.type === "tool.output_risk"
          ? `risk:${encodeURIComponent(own)}`
          : `turn:${encodeURIComponent(JSON.stringify([origin, session]))}`,
    title: notificationLiteral(copy.title),
    body: notificationLiteral(copy.body),
    data: {
      url: sessionUrl(session),
      origin,
      session,
      prompt,
      generation: String(event.execution_generation ?? ""),
      ...(event.unwatched ? { unwatched: "1" } : {}),
    },
    android: {
      channelId: channelForEvent(event.type, p),
      pressAction: { id: "default" },
      actions,
      visibility: AndroidVisibility.PRIVATE,
      style: { type: AndroidStyle.BIGTEXT, text: notificationLiteral(copy.expanded) },
    },
  });
  recordCrossPathKeys(recentGatewayCrossKeys, corrKeys);
  settle();
}
/** Removes the shown alerts of a gateway that is no longer connected. They lead nowhere. */
export function clearGatewayAlerts(origin: string) {
  return enqueue(async () => {
    for (const { notification } of await notifee.getDisplayedNotifications())
      if (notification?.id && notification.data?.origin === origin)
        await notifee.cancelNotification(notification.id);
  });
}
/** The same, and forgets which of its events were announced. */
export async function eraseGatewayAlerts(origin: string) {
  await clearGatewayAlerts(origin);
  await enqueue(async () => {
    const quoted = JSON.stringify(origin);
    for (const keys of [seenFallback, recentGatewayCrossKeys, recentNtfyCrossKeys])
      for (const key of keys.keys()) if (key.includes(quoted)) keys.delete(key);
    const database = getDb();
    if (!database) throw new Error("Local storage is unavailable");
    database.runSync("DELETE FROM seen WHERE instr(key, ?) > 0", quoted);
    // Versions without SECURE_DELETE left deleted rows in the file.
    await database.execAsync("VACUUM").catch(() => {});
  });
}
/**
 * Alert once when an agent waits for a password, secret or code and the app is in the background, or
 * goes there before the request is answered. Call the result once the request is answered or
 * withdrawn. The alert names the chat and nothing else from the request, because the lock screen can
 * show it.
 */
export function alertSecureRequest(origin: string, request: SecureRequest): () => void {
  const id = `${SECURE_ALERT}${request.id}`;
  let waiting = true;
  let shown = false;
  const due = () =>
    waiting &&
    !shown &&
    AppState.currentState !== "active" &&
    appManager.getConfiguredOrigin() === origin;
  const show = async () => {
    if (!due()) return;
    await channels();
    if (!due()) return;
    const copy = notificationText(
      "secure.request",
      {},
      secureRequestChat(request, appManager.getState()),
    );
    const session = request.params.session_id;
    await notifee.displayNotification({
      id,
      title: notificationLiteral(copy.title),
      body: notificationLiteral(copy.body),
      // Opening the app is enough: the request then covers every screen, also one put aside before.
      data: typeof session === "string" && session ? { url: sessionUrl(session), origin } : {},
      android: {
        channelId: urgentChannel,
        pressAction: { id: "default" },
        visibility: AndroidVisibility.PRIVATE,
      },
    });
    shown = true;
  };
  const alertIfAway = () => void enqueue(show).catch(() => {});
  const appState = AppState.addEventListener("change", alertIfAway);
  alertIfAway();
  return () => {
    waiting = false;
    appState.remove();
    void enqueue(() => notifee.cancelNotification(id)).catch(() => {});
  };
}
/** A request ends with its process, so an alert from an earlier one has nothing left to answer. */
async function clearOldSecureAlerts() {
  for (const { notification } of await notifee.getDisplayedNotifications())
    if (notification?.id?.startsWith(SECURE_ALERT))
      await notifee.cancelNotification(notification.id);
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
