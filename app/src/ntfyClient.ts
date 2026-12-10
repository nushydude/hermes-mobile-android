import { useSyncExternalStore } from "react";
import NetInfo from "@react-native-community/netinfo";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import {
  ntfyBackoffMs,
  parseNtfyFrame,
  parseNtfySubscriptionUrl,
  type NtfyMessageFrame,
  type ParsedNtfySubscription,
} from "./ntfyCore";

export type NtfyStatus = "unconfigured" | "connecting" | "connected" | "reconnecting" | "error";

export interface NtfyState {
  loaded: boolean;
  configured: boolean;
  hostLabel: string | null;
  status: NtfyStatus;
  errorMessage: string | null;
}

export interface NtfyHandlers {
  onMessage?: (frame: NtfyMessageFrame) => void | Promise<void>;
  onClear?: (sequenceId: string) => void | Promise<void>;
}

const SUBSCRIPTION_KEY = "hermes_ntfy_subscription_v1";
const LAST_ID_META_KEY = "last_ntfy_id";

let db: SQLite.SQLiteDatabase | null = null;
let lastIdFallback: string | null = null;

function getMetaDb(): SQLite.SQLiteDatabase | null {
  if (db) return db;
  try {
    const opened = SQLite.openDatabaseSync("hermes-notifications.db");
    opened.execSync(
      "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);",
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

let state: NtfyState = {
  loaded: false,
  configured: false,
  hostLabel: null,
  status: "unconfigured",
  errorMessage: null,
};

const listeners = new Set<() => void>();

function setState(next: NtfyState): void {
  if (
    state.loaded === next.loaded &&
    state.configured === next.configured &&
    state.hostLabel === next.hostLabel &&
    state.status === next.status &&
    state.errorMessage === next.errorMessage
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

let subscription: ParsedNtfySubscription | null = null;
let active = false;
let socket: WebSocket | null = null;
let socketGeneration = 0;
let configGeneration = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let netInfoUnsub: (() => void) | null = null;
let initPromise: Promise<void> | null = null;
let handlers: NtfyHandlers = {};

export function setNtfyHandlers(next: NtfyHandlers): void {
  handlers = { ...next };
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function closeSocket(): void {
  socketGeneration += 1;
  clearReconnectTimer();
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

function ensureNetInfo(): void {
  if (netInfoUnsub) return;
  try {
    netInfoUnsub = NetInfo.addEventListener((netState) => {
      if (netState.isConnected && active && subscription && state.status === "reconnecting") {
        retryNtfyNow();
      }
    });
  } catch {
    // NetInfo unavailable in this environment.
  }
}

function scheduleReconnect(gen: number): void {
  if (!active || !subscription || gen !== socketGeneration) return;
  socketGeneration += 1;
  const scheduledGen = socketGeneration;
  clearReconnectTimer();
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

function connect(fromBackoff = false): void {
  if (!active || !subscription) return;
  closeSocket();
  const gen = socketGeneration;
  const currentSub = subscription;
  const lastId = readLastId();
  const url = lastId ? `${currentSub.wsUrl}?since=${encodeURIComponent(lastId)}` : currentSub.wsUrl;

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

  ws.onmessage = (event) => {
    if (gen !== socketGeneration) return;
    if (typeof event.data !== "string") return;
    const frame = parseNtfyFrame(event.data);
    if (!frame) return;

    if (frame.event === "open") {
      attempt = 0;
      setState({
        loaded: true,
        configured: true,
        hostLabel: currentSub.hostLabel,
        status: "connected",
        errorMessage: null,
      });
      return;
    }

    if (frame.event === "message") {
      const result = handlers.onMessage?.(frame);
      if (result && typeof (result as Promise<void>).then === "function") {
        void (result as Promise<void>)
          .then(() => {
            if (gen === socketGeneration) writeLastId(frame.id);
          })
          .catch(() => {});
      } else {
        writeLastId(frame.id);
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
          ensureNetInfo();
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
    ensureNetInfo();
    if (subscription) {
      attempt = 0;
      connect();
    }
  } else {
    closeSocket();
  }
}

export function retryNtfyNow(): void {
  if (!subscription) return;
  attempt = 0;
  if (active) {
    ensureNetInfo();
    connect();
  }
}

export async function saveNtfySubscription(rawUrl: string): Promise<ParsedNtfySubscription> {
  const parsed = parseNtfySubscriptionUrl(rawUrl);
  await SecureStore.setItemAsync(SUBSCRIPTION_KEY, parsed.normalizedUrl);
  configGeneration += 1;
  closeSocket();
  clearLastId();
  subscription = parsed;
  attempt = 0;
  setState({
    loaded: true,
    configured: true,
    hostLabel: parsed.hostLabel,
    status: active ? "connecting" : "reconnecting",
    errorMessage: null,
  });
  if (active) {
    ensureNetInfo();
    connect();
  }
  return parsed;
}

export async function clearNtfySubscription(): Promise<void> {
  await SecureStore.deleteItemAsync(SUBSCRIPTION_KEY);
  configGeneration += 1;
  closeSocket();
  clearLastId();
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
