import { useSyncExternalStore } from "react";
import NetInfo from "@react-native-community/netinfo";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import {
  NTFY_OPEN_MS,
  ntfyBackoffMs,
  parseNtfyFrame,
  parseNtfySubscriptionUrl,
  type NtfyMessageFrame,
  type ParsedNtfySubscription,
} from "./ntfyCore";
import { SECURE_DELETE } from "./secureDelete";
import { vpnStatus } from "./state/vpnStatus";

export type NtfyStatus = "unconfigured" | "connecting" | "connected" | "reconnecting" | "error";

export interface NtfyState {
  loaded: boolean;
  configured: boolean;
  hostLabel: string | null;
  status: NtfyStatus;
  errorMessage: string | null;
  /** When the listener last connected or lost its connection. Null before the first connection. */
  changedAt: number | null;
  /** Since when the app has tried to listen without success. A pause in the background does not end
   * that, or short visits to the app would never add up. Null once it listens. */
  failingSince: number | null;
}

export interface NtfyFrameContext {
  subscriptionGeneration: number;
}

export type NtfyDeliveredFrame = NtfyMessageFrame & {
  tags?: string[];
  event_id?: string;
  prompt_id?: string;
  turn_id?: string;
};

export interface NtfyHandlers {
  onMessage?: (frame: NtfyDeliveredFrame, context?: NtfyFrameContext) => void | Promise<void>;
  onClear?: (sequenceId: string, context?: NtfyFrameContext) => void | Promise<void>;
  onSubscriptionChange?: (subscriptionGeneration: number) => void;
}

const SUBSCRIPTION_KEY = "hermes_ntfy_subscription_v1";
const LAST_ID_META_KEY = "last_ntfy_id";
const SUB_GEN_META_KEY = "ntfy_sub_gen";
const MAX_FRAME_RETRIES = 3;
const MAX_FAILED_FRAMES = 128;

interface FailedFrameRecord {
  frameId: string;
  attempts: number;
  deadLetter: boolean;
  lastError: string;
  updatedAt: number;
}

let db: SQLite.SQLiteDatabase | null = null;
let lastIdFallback: string | null = null;
let subscriptionGenerationFallback = 1;
const failedFramesFallback = new Map<string, FailedFrameRecord>();

function getMetaDb(): SQLite.SQLiteDatabase | null {
  if (db) return db;
  try {
    const opened = SQLite.openDatabaseSync("hermes-notifications.db");
    opened.execSync(
      SECURE_DELETE +
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS ntfy_failed_frames (frame_id TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, dead_letter INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);",
    );
    db = opened;
    return db;
  } catch {
    return null;
  }
}

function readLastId(): string | null {
  const database = getMetaDb();
  if (!database) return lastIdFallback;
  try {
    const row = database.getFirstSync<{ value: string }>(
      "SELECT value FROM meta WHERE key = ?",
      LAST_ID_META_KEY,
    );
    if (row && typeof row.value === "string" && row.value.length > 0) {
      lastIdFallback = row.value;
      return row.value;
    }
    return null;
  } catch {
    return lastIdFallback;
  }
}

function writeLastId(id: string): void {
  lastIdFallback = id;
  const database = getMetaDb();
  if (!database) return;
  try {
    database.runSync(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      LAST_ID_META_KEY,
      id,
    );
  } catch {
    // Fallback already updated in memory.
  }
}

function clearLastId(): void {
  lastIdFallback = null;
  const database = getMetaDb();
  if (!database) return;
  try {
    database.runSync("DELETE FROM meta WHERE key = ?", LAST_ID_META_KEY);
  } catch {
    // Fallback already cleared in memory.
  }
}

function readSubscriptionGeneration(): number {
  const database = getMetaDb();
  if (!database) return subscriptionGenerationFallback;
  try {
    const row = database.getFirstSync<{ value: string }>(
      "SELECT value FROM meta WHERE key = ?",
      SUB_GEN_META_KEY,
    );
    if (row && typeof row.value === "string") {
      const parsed = Number.parseInt(row.value, 10);
      if (Number.isSafeInteger(parsed) && parsed >= 1) {
        subscriptionGenerationFallback = parsed;
        return parsed;
      }
    }
    return subscriptionGenerationFallback;
  } catch {
    return subscriptionGenerationFallback;
  }
}

function writeSubscriptionGeneration(gen: number): void {
  subscriptionGenerationFallback = gen;
  const database = getMetaDb();
  if (!database) return;
  try {
    database.runSync(
      "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
      SUB_GEN_META_KEY,
      String(gen),
    );
  } catch {
    // Fallback already updated in memory.
  }
}

function sanitizeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Handler failed";
  return raw.replace(/https?:\/\/\S+/gi, "[url]").slice(0, 120) || "Handler failed";
}

function boundFailedFallback(): void {
  while (failedFramesFallback.size > MAX_FAILED_FRAMES) {
    const oldest = failedFramesFallback.keys().next().value;
    if (oldest === undefined) break;
    failedFramesFallback.delete(oldest);
  }
}

function readFailedFrame(frameId: string): FailedFrameRecord | null {
  const database = getMetaDb();
  if (!database) return failedFramesFallback.get(frameId) ?? null;
  try {
    const row = database.getFirstSync<{
      frame_id: string;
      attempts: number;
      dead_letter: number;
      last_error: string;
      updated_at: number;
    }>(
      "SELECT frame_id, attempts, dead_letter, last_error, updated_at FROM ntfy_failed_frames WHERE frame_id = ?",
      frameId,
    );
    if (!row) return null;
    const record: FailedFrameRecord = {
      frameId: row.frame_id,
      attempts: Number.isFinite(row.attempts) ? row.attempts : 0,
      deadLetter: Boolean(row.dead_letter) || row.attempts >= MAX_FRAME_RETRIES,
      lastError: typeof row.last_error === "string" ? row.last_error : "",
      updatedAt: Number.isFinite(row.updated_at) ? row.updated_at : Date.now(),
    };
    failedFramesFallback.delete(frameId);
    failedFramesFallback.set(frameId, record);
    boundFailedFallback();
    return record;
  } catch {
    return failedFramesFallback.get(frameId) ?? null;
  }
}

function recordFailedFrame(frameId: string, error: unknown): FailedFrameRecord {
  const existing = readFailedFrame(frameId);
  const attempts = (existing?.attempts ?? 0) + 1;
  const record: FailedFrameRecord = {
    frameId,
    attempts,
    deadLetter: attempts >= MAX_FRAME_RETRIES,
    lastError: sanitizeError(error),
    updatedAt: Date.now(),
  };
  failedFramesFallback.delete(frameId);
  failedFramesFallback.set(frameId, record);
  boundFailedFallback();

  const database = getMetaDb();
  if (!database) return record;
  try {
    database.runSync(
      "INSERT OR REPLACE INTO ntfy_failed_frames (frame_id, attempts, dead_letter, last_error, updated_at) VALUES (?, ?, ?, ?, ?)",
      record.frameId,
      record.attempts,
      record.deadLetter ? 1 : 0,
      record.lastError,
      record.updatedAt,
    );
    database.runSync(
      "DELETE FROM ntfy_failed_frames WHERE frame_id NOT IN (SELECT frame_id FROM ntfy_failed_frames ORDER BY updated_at DESC, rowid DESC LIMIT ?)",
      MAX_FAILED_FRAMES,
    );
  } catch {
    // Fallback already updated in memory.
  }
  return record;
}

function deleteFailedFrame(frameId: string): void {
  failedFramesFallback.delete(frameId);
  const database = getMetaDb();
  if (!database) return;
  try {
    database.runSync("DELETE FROM ntfy_failed_frames WHERE frame_id = ?", frameId);
  } catch {
    // Fallback already updated in memory.
  }
}

function clearFailedFrames(): void {
  failedFramesFallback.clear();
  const database = getMetaDb();
  if (!database) return;
  try {
    database.runSync("DELETE FROM ntfy_failed_frames");
  } catch {
    // Fallback already cleared in memory.
  }
}

let state: NtfyState = {
  loaded: false,
  configured: false,
  hostLabel: null,
  status: "unconfigured",
  errorMessage: null,
  changedAt: null,
  failingSince: null,
};

const listeners = new Set<() => void>();

function setState(
  change: Omit<NtfyState, "changedAt" | "failingSince">,
  firstUse = !change.configured,
): void {
  const changed = (change.status === "connected") !== (state.status === "connected");
  const changedAt = firstUse ? null : changed ? Date.now() : state.changedAt;
  const failing = change.configured && change.status !== "connected";
  const before = firstUse || !failing ? null : state.failingSince;
  const failingSince = before ?? (failing && active ? Date.now() : null);
  const next = { ...change, changedAt, failingSince };
  if (
    state.loaded === next.loaded &&
    state.configured === next.configured &&
    state.hostLabel === next.hostLabel &&
    state.status === next.status &&
    state.errorMessage === next.errorMessage &&
    state.changedAt === next.changedAt &&
    state.failingSince === next.failingSince
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}

export function getNtfyState(): NtfyState {
  return state;
}

export function subscribeNtfyState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNtfyState(): NtfyState {
  return useSyncExternalStore(subscribeNtfyState, getNtfyState, getNtfyState);
}

type PendingFrameStatus = "pending" | "acked" | "failed" | "dead_letter";

interface PendingFrameEntry {
  id: string;
  status: PendingFrameStatus;
}

let subscription: ParsedNtfySubscription | null = null;
let active = false;
let socket: WebSocket | null = null;
let socketGeneration = 0;
let configGeneration = 0;
let subscriptionGeneration = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let openTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
/** Server time, in seconds, of the first connection. Only used until an alert gives an ID. */
let firstOpenTime: number | null = null;
let netInfoUnsub: (() => void) | null = null;
let vpnActive: boolean | null = null;
let initPromise: Promise<void> | null = null;
let handlers: NtfyHandlers = {};
let pendingFrames: PendingFrameEntry[] = [];

export function setNtfyHandlers(next: NtfyHandlers): void {
  handlers = { ...next };
  if (subscriptionGeneration > 0) {
    handlers.onSubscriptionChange?.(subscriptionGeneration);
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function clearOpenTimer(): void {
  if (openTimer !== null) {
    clearTimeout(openTimer);
    openTimer = null;
  }
}

function closeSocket(): void {
  socketGeneration += 1;
  pendingFrames = [];
  clearReconnectTimer();
  clearOpenTimer();
  const current = socket;
  socket = null;
  if (current) {
    current.onopen = null;
    current.onmessage = null;
    current.onerror = null;
    current.onclose = null;
    try {
      current.close();
    } catch {
      // Ignore close errors on already-closing sockets.
    }
  }
}

/** Call when the app or the network comes back, to skip the rest of a backoff. An open socket is
 * left alone: the native ping fails it if its route died (`SocketPing.kt`). */
export function checkNtfyConnection(): void {
  if (active && subscription && state.status === "reconnecting") retryNtfyNow();
}

function watchRoute(): void {
  if (netInfoUnsub) return;
  try {
    netInfoUnsub = NetInfo.addEventListener((netState) => {
      if (netState.isConnected) checkNtfyConnection();
    });
    // The server is only reachable over Tailscale, so a restored or replaced VPN
    // means that the open socket belongs to a route that no longer exists.
    void vpnStatus?.getVpnState().then(
      (vpn) => (vpnActive ??= vpn),
      () => {},
    );
    vpnStatus?.addListener("onVpnChanged", ({ active: vpn, routeChanged }) => {
      const restored = vpn === true && (vpnActive === false || routeChanged === true);
      if (vpn !== null) vpnActive = vpn;
      if (restored) retryNtfyNow();
      else if (vpn) checkNtfyConnection();
    });
  } catch {
    // NetInfo unavailable in this environment.
  }
}

function scheduleReconnect(gen: number): void {
  if (!active || !subscription || gen !== socketGeneration) return;
  socketGeneration += 1;
  pendingFrames = [];
  const scheduledGen = socketGeneration;
  clearReconnectTimer();
  clearOpenTimer();
  if (socket) {
    const stale = socket;
    socket = null;
    stale.onopen = null;
    stale.onmessage = null;
    stale.onerror = null;
    stale.onclose = null;
    try {
      stale.close();
    } catch {
      // Ignore close errors.
    }
  }
  setState({
    loaded: true,
    configured: true,
    hostLabel: subscription.hostLabel,
    status: "reconnecting",
    errorMessage: null,
  });
  const delay = ntfyBackoffMs(attempt);
  attempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (active && subscription && scheduledGen === socketGeneration) {
      connect(true);
    }
  }, delay);
}

function enrichDeliveredFrame(raw: string, frame: NtfyMessageFrame): NtfyDeliveredFrame {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return frame;
    const tags = Array.isArray(parsed.tags)
      ? parsed.tags.filter(
          (tag): tag is string =>
            typeof tag === "string" && tag.trim().length > 0 && tag.length <= 256,
        )
      : undefined;
    const event_id =
      typeof parsed.event_id === "string" &&
      parsed.event_id.trim().length > 0 &&
      parsed.event_id.length <= 256
        ? parsed.event_id.trim()
        : undefined;
    const prompt_id =
      typeof parsed.prompt_id === "string" &&
      parsed.prompt_id.trim().length > 0 &&
      parsed.prompt_id.length <= 256
        ? parsed.prompt_id.trim()
        : undefined;
    const turn_id =
      typeof parsed.turn_id === "string" &&
      parsed.turn_id.trim().length > 0 &&
      parsed.turn_id.length <= 256
        ? parsed.turn_id.trim()
        : undefined;
    if (!tags?.length && !event_id && !prompt_id && !turn_id) return frame;
    return {
      ...frame,
      ...(tags?.length ? { tags } : {}),
      ...(event_id ? { event_id } : {}),
      ...(prompt_id ? { prompt_id } : {}),
      ...(turn_id ? { turn_id } : {}),
    };
  } catch {
    return frame;
  }
}

function advanceContiguousCursor(gen: number, subGen: number): void {
  if (gen !== socketGeneration || subGen !== subscriptionGeneration) return;
  let highestContiguousId: string | null = null;
  while (pendingFrames.length > 0) {
    const head = pendingFrames[0];
    if (head.status !== "acked" && head.status !== "dead_letter") {
      break;
    }
    highestContiguousId = head.id;
    pendingFrames.shift();
  }
  if (highestContiguousId !== null) {
    writeLastId(highestContiguousId);
  }
  if (pendingFrames.length > 2) {
    const collapsed: PendingFrameEntry[] = [];
    for (const item of pendingFrames) {
      const prev = collapsed[collapsed.length - 1];
      if (
        prev &&
        (prev.status === "acked" || prev.status === "dead_letter") &&
        (item.status === "acked" || item.status === "dead_letter")
      ) {
        collapsed[collapsed.length - 1] = item;
      } else {
        collapsed.push(item);
      }
    }
    pendingFrames = collapsed;
  }
}

function connect(fromBackoff = false): void {
  if (!active || !subscription) return;
  closeSocket();
  const gen = socketGeneration;
  const subGen = subscriptionGeneration;
  const currentSub = subscription;
  // A first connection starts with new alerts. Until one gives an ID to resume from,
  // ask for everything since that connection.
  const since = readLastId() ?? firstOpenTime?.toString();
  const url = since ? `${currentSub.wsUrl}?since=${encodeURIComponent(since)}` : currentSub.wsUrl;

  if (!fromBackoff) {
    setState({
      loaded: true,
      configured: true,
      hostLabel: currentSub.hostLabel,
      status: "connecting",
      errorMessage: null,
    });
  }

  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch {
    scheduleReconnect(gen);
    return;
  }
  socket = ws;
  openTimer = setTimeout(() => scheduleReconnect(gen), NTFY_OPEN_MS);

  ws.onmessage = (event) => {
    if (gen !== socketGeneration || subGen !== subscriptionGeneration) return;
    if (typeof event.data !== "string") return;
    const frame = parseNtfyFrame(event.data);
    if (!frame) return;
    clearOpenTimer();
    attempt = 0;
    setState({
      loaded: true,
      configured: true,
      hostLabel: currentSub.hostLabel,
      status: "connected",
      errorMessage: null,
    });

    if (frame.event === "open") {
      firstOpenTime ??= frame.time ?? null;
      return;
    }

    if (frame.event === "message") {
      const existingFailed = readFailedFrame(frame.id);
      if (existingFailed?.deadLetter) {
        pendingFrames.push({ id: frame.id, status: "dead_letter" });
        advanceContiguousCursor(gen, subGen);
        return;
      }

      const entry: PendingFrameEntry = { id: frame.id, status: "pending" };
      pendingFrames.push(entry);

      const markAcked = () => {
        if (gen !== socketGeneration || subGen !== subscriptionGeneration) return;
        entry.status = "acked";
        for (const item of pendingFrames) {
          if (item.id === frame.id && item.status === "failed") {
            item.status = "acked";
          }
        }
        deleteFailedFrame(frame.id);
        advanceContiguousCursor(gen, subGen);
      };

      const markFailed = (err: unknown) => {
        if (gen !== socketGeneration || subGen !== subscriptionGeneration) return;
        const failed = recordFailedFrame(frame.id, err);
        entry.status = failed.deadLetter ? "dead_letter" : "failed";
        advanceContiguousCursor(gen, subGen);
      };

      const deliveredFrame = enrichDeliveredFrame(event.data, frame);
      try {
        const result = handlers.onMessage?.(deliveredFrame, { subscriptionGeneration: subGen });
        if (result && typeof (result as Promise<void>).then === "function") {
          void (result as Promise<void>).then(markAcked, markFailed);
        } else {
          markAcked();
        }
      } catch (err) {
        markFailed(err);
      }
      return;
    }

    if (frame.event === "message_clear") {
      void Promise.resolve(handlers.onClear?.(frame.sequence_id)).catch(() => {});
    }
  };

  ws.onerror = () => {
    if (gen !== socketGeneration) return;
    scheduleReconnect(gen);
  };

  ws.onclose = () => {
    if (gen !== socketGeneration) return;
    scheduleReconnect(gen);
  };
}

export function initializeNtfy(): Promise<void> {
  if (initPromise) return initPromise;
  const startGen = configGeneration;
  initPromise = (async () => {
    try {
      const saved = await SecureStore.getItemAsync(SUBSCRIPTION_KEY);
      if (configGeneration !== startGen) return;
      subscriptionGeneration = Math.max(subscriptionGeneration, readSubscriptionGeneration());
      handlers.onSubscriptionChange?.(subscriptionGeneration);
      if (!saved) {
        subscription = null;
        setState({
          loaded: true,
          configured: false,
          hostLabel: null,
          status: "unconfigured",
          errorMessage: null,
        });
        return;
      }
      try {
        const parsed = parseNtfySubscriptionUrl(saved);
        subscription = parsed;
        setState({
          loaded: true,
          configured: true,
          hostLabel: parsed.hostLabel,
          status: "connecting",
          errorMessage: null,
        });
        if (active) {
          watchRoute();
          connect();
        }
      } catch {
        subscription = null;
        setState({
          loaded: true,
          configured: true,
          hostLabel: null,
          status: "error",
          errorMessage: "Saved subscription is invalid. Replace or disconnect it.",
        });
      }
    } catch {
      if (configGeneration !== startGen) return;
      subscription = null;
      setState({
        loaded: true,
        configured: false,
        hostLabel: null,
        status: "error",
        errorMessage: "Could not read saved subscription.",
      });
    }
  })();
  return initPromise;
}

export function setNtfyActive(nextActive: boolean): void {
  if (active === nextActive) return;
  active = nextActive;
  if (active) {
    watchRoute();
    if (subscription) {
      attempt = 0;
      connect();
    }
  } else {
    closeSocket();
    // The listener stops here, so this is when alerts stopped, not when the app opens again.
    setState({ ...state, status: state.status === "connected" ? "reconnecting" : state.status });
  }
}

export function retryNtfyNow(): void {
  if (!subscription) return;
  attempt = 0;
  if (active) {
    watchRoute();
    connect();
  }
}

export async function saveNtfySubscription(rawUrl: string): Promise<ParsedNtfySubscription> {
  const parsed = parseNtfySubscriptionUrl(rawUrl);
  await SecureStore.setItemAsync(SUBSCRIPTION_KEY, parsed.normalizedUrl);
  configGeneration += 1;
  subscriptionGeneration = Math.max(subscriptionGeneration, readSubscriptionGeneration()) + 1;
  writeSubscriptionGeneration(subscriptionGeneration);
  closeSocket();
  clearLastId();
  clearFailedFrames();
  firstOpenTime = null;
  handlers.onSubscriptionChange?.(subscriptionGeneration);
  subscription = parsed;
  attempt = 0;
  setState(
    {
      loaded: true,
      configured: true,
      hostLabel: parsed.hostLabel,
      status: active ? "connecting" : "reconnecting",
      errorMessage: null,
    },
    true,
  );
  if (active) {
    watchRoute();
    connect();
  }
  return parsed;
}

export async function clearNtfySubscription(): Promise<void> {
  await SecureStore.deleteItemAsync(SUBSCRIPTION_KEY);
  configGeneration += 1;
  subscriptionGeneration = Math.max(subscriptionGeneration, readSubscriptionGeneration()) + 1;
  writeSubscriptionGeneration(subscriptionGeneration);
  closeSocket();
  clearLastId();
  clearFailedFrames();
  firstOpenTime = null;
  handlers.onSubscriptionChange?.(subscriptionGeneration);
  subscription = null;
  attempt = 0;
  setState({
    loaded: true,
    configured: false,
    hostLabel: null,
    status: "unconfigured",
    errorMessage: null,
  });
}
