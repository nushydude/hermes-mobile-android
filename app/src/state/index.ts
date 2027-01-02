import { useCallback, useRef, useSyncExternalStore } from "react";
import { AppState as NativeAppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import {
  CanonicalClient,
  JsonRpcGatewayError,
  SessionUnavailableError,
  isUndeliveredCorrectionRefusal,
  randomUUID,
  type GatewayEvent,
  type PendingSubmission,
  type VerificationStatusInfo,
} from "@hermes-mobile/protocol";
import type {
  AppState,
  ChatState,
  DeliveryStep,
  QueuedDraft,
  QueuedEdit,
  SecureRequest,
  SessionRow,
} from "../types";
import {
  compactActivity,
  emptyChat,
  historyRowKey,
  historyRows,
  mergeSessions,
  reduceEvent,
  snapshotChat,
  sortSessionRows,
  time,
  userSubmissionId,
} from "./reducer";
import { ImageReads } from "./imageReads";
import { modelNotice, type ModelNotice } from "./modelNotice";
import { savedChats } from "./savedChats";
import { chatRowOrigin, chatRowRange, joinChats, splitChats } from "./chatRows";
import {
  endWithoutAnswer,
  joinDeliveries,
  mayHaveArrived,
  noteDelivery,
  receiptStep,
  startDelivery,
  withoutDelivery,
} from "./deliveries";
import { queuedEditRefusal, savedQueuedDrafts, withAcceptedEdit } from "./queuedEdits";
import { unsentWork, type UnsentWork } from "./unsentWork";
import { alertSecureRequest, notifyEvent, reconcileSnapshot } from "../notifications";
import { readArchivedChats, type ArchivedChat } from "./archivedChats";
import { limitedText, ResponseTooLargeError } from "./voiceHttp";
import { maxImageDataLength } from "../components/images";
import { conversationDiagnostics, type DiagnosticTimer } from "./conversationDiagnostics";
import { canDenyFromAlert, isSettled } from "../notificationCore";
import { isQuestionPrompt, type AnswerOutcome } from "../components/agentRequest";
import { MOST_SECURE_REQUESTS } from "../components/secureRequest";
import { withCommandResult } from "../components/commandResult";
import {
  fileForm,
  isFileReference,
  MAX_FILE_BYTES,
  uploadName,
  type PhoneFile,
} from "../components/fileAttachments";
import { SEARCH_LIMIT } from "../components/chatRow";
import { describeError, WORKING } from "../components/describeError";
import {
  lastOwnTurn,
  MOVED_ON,
  sameTurn,
  typedText,
  undoRefusal,
  withoutTurn,
  type OwnTurn,
} from "../components/lastTurn";
import { placeVisitsNative } from "../components/placeVisitsNative";
import { buildVersion } from "../buildVersion";
import { SECURE_DELETE } from "../secureDelete";
import { vpnStatus } from "./vpnStatus";
import { within } from "./within";

const BASE = "hermes.baseUrl",
  TOKEN = "hermes.token",
  CONFIG = "hermes.config.v1";
export const PROVISIONAL_SESSION_PREFIX = "creating:";
export function isProvisionalSessionId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(PROVISIONAL_SESSION_PREFIX);
}
type DraftImages = NonNullable<ChatState["draftAttachments"]>;
type LocalWork = Pick<AppState, "chats" | "drafts">;
/** Whether a chat that the gateway has not created yet holds text or images to keep. */
const hasUnstartedWork = ({ chats, drafts }: LocalWork, id: string) =>
  !!drafts[id]?.trim() || !!chats[id]?.draftAttachments?.length;
/** Drop chats that were never created and hold nothing, except those that `keep` names. */
function withoutEmptyUnstarted(work: LocalWork, keep = (_id: string) => false): LocalWork {
  const ids = new Set([...Object.keys(work.chats), ...Object.keys(work.drafts)]);
  const empty = [...ids].filter(
    (id) => isProvisionalSessionId(id) && !keep(id) && !hasUnstartedWork(work, id),
  );
  if (!empty.length) return { chats: work.chats, drafts: work.drafts };
  const chats = { ...work.chats };
  const drafts = { ...work.drafts };
  for (const id of empty) {
    delete chats[id];
    delete drafts[id];
  }
  return { chats, drafts };
}
/** Mark chats whose creation can no longer finish, so that they offer Retry instead of waiting. */
function interruptUnstarted({ chats, drafts }: LocalWork): LocalWork {
  const next = { ...chats };
  for (const id of new Set([...Object.keys(chats), ...Object.keys(drafts)]))
    if (isProvisionalSessionId(id))
      next[id] = {
        ...(chats[id] ?? emptyChat()),
        creating: false,
        createError:
          chats[id]?.createError || "The app closed or the connection changed before it started.",
      };
  return { chats: next, drafts };
}
/** How the gateway contract says no to a request for a password, secret or code. */
const DECLINED = "";
type Credentials = { version: 1; origin: string; token: string };
type CreateOptions = NonNullable<ChatState["createOptions"]>;
type StoredPage = { sessions: SessionRow[]; next_cursor?: string | null };
const cacheKey = (origin: string) => `state:${origin}`;
const usesTailscale = (origin: string) =>
  new URL(origin).hostname.replace(/\.$/, "").endsWith(".ts.net");
const initial = (): AppState => ({
  started: false,
  historyTruncated: false,
  credentialsConfigured: false,
  connection: "offline",
  vpnActive: null,
  error: null,
  sessions: [],
  pendingSessionTitles: {},
  archivedTitles: {},
  activeSessionId: null,
  chats: {},
  drafts: {},
  chatsWithoutUpdates: [],
  outbox: [],
  queuedEdits: [],
  queuedDrafts: {},
  secureRequest: null,
  secureWaiting: 0,
});
const mergeDraftImages = (
  a: ChatState["draftAttachments"] = [],
  b: ChatState["draftAttachments"] = [],
) => [...new Map([...a, ...b].map((image) => [image.path, image])).values()];
/** For two IDs that turned out to be one chat. Both can have got the same entry. */
const joinEntries = <T extends { id: string }>(older: T[] = [], newer: T[] = []) => [
  ...older.filter((entry) => !newer.some((other) => other.id === entry.id)),
  ...newer,
];
/** A chat shows the result of its last command only. */
const joinReplies = (older: ChatState["btwReplies"], newer: ChatState["btwReplies"]) => {
  const ran = newer?.some((reply) => reply.kind === "command");
  return joinEntries(ran ? older?.filter((reply) => reply.kind !== "command") : older, newer).slice(
    -10,
  );
};
const asObject = (v: unknown): Record<string, any> =>
  v && typeof v === "object" ? (v as Record<string, any>) : {};
export const MAX_AUTO_CONFIRM_PAGES = 4;
export const MAX_AUTO_CONFIRM_ROWS = 200;
export const MAX_AUTO_CONFIRM_MS = 5000;
export type CapturedDraft = { epoch: number; version: number; text: string; origin?: string };
type TranscriptPage = { rows: unknown[]; next_cursor: string | null; reset?: boolean };
function isValidTranscriptPage(page: unknown): page is TranscriptPage {
  if (!page || typeof page !== "object" || Array.isArray(page)) return false;
  const candidate = page as Record<string, unknown>;
  if (!Array.isArray(candidate.rows)) return false;
  if (
    candidate.next_cursor !== undefined &&
    candidate.next_cursor !== null &&
    typeof candidate.next_cursor !== "string"
  )
    return false;
  return true;
}
function draftOperationKey(epoch: number, sessionId: string, version: number): string {
  return JSON.stringify([epoch, sessionId, version]);
}
function extractPromptChoices(choices: unknown): string[] {
  if (!Array.isArray(choices)) return [];
  return choices
    .map((c) =>
      typeof c === "string"
        ? c
        : c && typeof c === "object"
          ? String(
              (c as Record<string, unknown>).value ??
                (c as Record<string, unknown>).id ??
                (c as Record<string, unknown>).label ??
                "",
            )
          : "",
    )
    .filter((v) => v.length > 0);
}
function prependTranscriptRows(older: unknown[], current: unknown[]) {
  const existing = new Set(current.map(historyRowKey));
  return [
    ...older.filter((row) => {
      const key = historyRowKey(row);
      return key === undefined || !existing.has(key);
    }),
    ...current,
  ];
}
function restorePosition<T extends { submission_id: string; enqueue_order: number }>(
  current: T[],
  item: T,
): T[] {
  if (current.some((x) => x.submission_id === item.submission_id)) return current;
  return [...current, item].sort((a, b) => a.enqueue_order - b.enqueue_order);
}
const id = randomUUID;

export const IMAGE_TOO_LARGE = "Image too large";
const PARTLY_REFUSED =
  "Hermes refused it now, but it may have arrived before. Retry does not send it twice.";
/** The 100,000 characters that the share sheet takes, and the names of ten files on the PC. */
const MAX_SHARED_TEXT = 200_000;
const FILE_TOO_LARGE = "The file is too large. Hermes takes up to 16 MB in one file.";
/** The waits before another try of a chat that the gateway refused, or did not answer for. */
const LATER_TRIES_MS = [5_000, 30_000, 120_000, 300_000];
/** How long to wait for Hermes to say what the last turn is, and to take it back. */
// Messages wait while one of these runs.
const UNDO_CHECK_MS = 15_000,
  UNDO_MS = 30_000,
  MODE_MS = 30_000;
export class AppManager {
  // Submission ID -> diagnostic trace. `owned` traces were begun by sendWork and end here on
  // completion; others belong to the caller (voice), which marks and ends them itself.
  private diagnosticSubmissions = new Map<
    string,
    { trace: number; sessionId: string; owned: boolean; admission?: string }
  >();
  private state = initial();
  private listeners = new Set<() => void>();
  private voiceListeners = new Set<(event: GatewayEvent) => void>();
  subscribeVoiceEvents = (listener: (event: GatewayEvent) => void) => {
    this.voiceListeners.add(listener);
    return () => {
      this.voiceListeners.delete(listener);
    };
  };
  private client: CanonicalClient | null = null;
  private baseUrl = "";
  private credentials: Credentials | null = null;
  private endpointEpoch = 0;
  private navigationRevision = 0;
  private inventoryRevision = 0;
  private pinStates = new Map<
    string,
    { confirmed: boolean; desired: boolean; version: number; pending: number; tail: Promise<void> }
  >();
  private modelCatalogue: { scope: string; value: unknown; fetchedAt: number } | null = null;
  private modelCatalogueFlight: { scope: string; promise: Promise<unknown> } | null = null;
  private configuring = false;
  private commitSource: string | null = null;
  private commitTarget: string | null = null;
  private commitTargetPayload: any = null;
  private pendingCaches = new Map<string, { key: string; data: string; origin: string }>();
  private disposed = false;
  getEndpointEpoch = () => this.endpointEpoch;
  getNavigationRevision = () => this.navigationRevision;
  getConfiguredOrigin = () => this.baseUrl;
  assertEndpointEpoch = (epoch: number) => {
    if (epoch !== this.endpointEpoch || this.disposed) throw new Error("Gateway changed");
  };
  private db: SQLite.SQLiteDatabase | null = null;
  private writes: Promise<void> = Promise.resolve();
  private mutations: Promise<void> = Promise.resolve();
  private nextOrdinal = 1;
  private draftRevision = 0;
  /** Counts saved chat lists, as draftRevision counts saved drafts. */
  private listRevision = 0;
  /** The list as it was last prepared for storage. */
  private listData: {
    sessions: unknown;
    historyTruncated: boolean;
    list: string;
    data: string;
  } | null = null;
  /** What storage holds of the connected gateway besides its main row, by row. */
  private stored = new Map<string, unknown>();
  private imageReads = new ImageReads();
  private queueMutation<T>(work: () => Promise<T>): Promise<T> {
    const result = this.mutations.catch(() => {}).then(work);
    this.mutations = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  private queueForEndpoint<T>(work: () => Promise<T>) {
    const epoch = this.endpointEpoch;
    return this.queueMutation(() => {
      this.assertEndpointEpoch(epoch);
      return work();
    });
  }
  private initPromise: Promise<void> | null = null;
  private operationVersions = new Map<string, number>();
  private draftVersions = new Map<string, number>();
  private closingDrafts = new Map<string, QueuedDraft>();
  private draftOperations = new Map<string, { token: symbol; kind: "send" | "steer" | "btw" }>();
  private transcriptVersions = new Map<string, number>();
  private transcriptReads = new Map<string, { navigation?: number }>();
  private transcriptConnectionRevision = 0;
  private pendingCreates = new Map<
    string,
    {
      promise: Promise<string>;
      options: Record<string, unknown>;
      epoch: number;
      revision: number;
    }
  >();
  private promotedCreates = new Map<string, string>();
  private inventoryFlight: {
    client: CanonicalClient;
    epoch: number;
    again: boolean;
    promise: Promise<void>;
  } | null = null;
  private version(key: string) {
    const value = (this.operationVersions.get(key) ?? 0) + 1;
    this.operationVersions.set(key, value);
    return value;
  }
  private draining = false;
  private drainEpoch = -1;
  private drainRequested = false;
  /** Chats that the gateway refused, or did not answer for, while connected. */
  private laterTries = new Map<string, { tries: number; due: number }>();
  private laterTimer: ReturnType<typeof setTimeout> | null = null;
  private recent: string[] = [];
  private events: GatewayEvent[] = [];
  private snapshotCutoffs = new Map<
    string,
    { epoch: string; sequence: number; running: boolean }
  >();
  private eventTimer: ReturnType<typeof setTimeout> | null = null;
  private cacheTimer: ReturnType<typeof setTimeout> | null = null;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private draftsUnsaved = false;
  /** New chats whose model and workspace are in storage with their first text. */
  private savedUnstarted = new Set<string>();
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  private listRefreshedAt = -Infinity;
  /** Whether the list holds chats beyond the first page, which a refresh does not read again. */
  private pastFirstPage = false;
  /** What the last read of the first page contained. */
  private firstPage = new Set<string>();
  private pageFlight: Promise<void> | null = null;
  private cleanup: Array<() => void> = [];
  /** Password, secret and code requests in arrival order. The first one is shown. */
  private secrets: Array<{ request: SecureRequest; settle: (answer: string | Error) => void }> = [];
  private secretId = 0;
  private warningVersions = new Map<string, number>();
  private storageWarning: {
    kind: string;
    message: string;
    revision: number;
    epoch: number;
  } | null = null;
  private clearCoveredWarning(coverage: "draft" | "full", revision: number, epoch: number) {
    const warning = this.storageWarning;
    if (
      !warning ||
      warning.epoch !== epoch ||
      this.endpointEpoch !== epoch ||
      warning.revision > revision ||
      this.draftRevision > revision ||
      (coverage === "draft" && warning.kind !== "draft") ||
      this.state.error !== warning.message
    )
      return;
    this.storageWarning = null;
    this.update({ error: null });
  }
  private checkpointWarning(kind: string, write: Promise<void>, message: string) {
    const epoch = this.endpointEpoch;
    const revision = this.draftRevision;
    const version = (this.warningVersions.get(kind) ?? 0) + 1;
    this.warningVersions.set(kind, version);
    return write.catch((error) => {
      if (this.endpointEpoch === epoch && this.warningVersions.get(kind) === version) {
        this.storageWarning = { kind, message, revision, epoch };
        this.update({ error: message });
      }
      throw error;
    });
  }
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private update(patch: Partial<AppState>) {
    if ("error" in patch && patch.error !== this.storageWarning?.message)
      this.storageWarning = null;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private savedList = () => ({
    sessions: this.pinStates.size
      ? sortSessionRows(
          this.state.sessions.map((row) => {
            const pin = this.pinStates.get(row.id);
            return pin ? { ...row, pinned: pin.confirmed } : row;
          }),
        )
      : this.state.sessions,
    historyTruncated: this.state.historyTruncated,
  });
  /**
   * Saves everything. What exists only on this phone is in the main row. The list and the large parts
   * of each chat have rows of their own, and are written with it when they changed.
   */
  private persist(): Promise<void> {
    const timer = conversationDiagnostics.startTimer();
    const key = this.baseUrl ? cacheKey(this.baseUrl) : "state";
    const work = withoutEmptyUnstarted(this.state);
    const chats = savedChats(work.chats);
    // While the gateway changes, and until that is saved, one row holds all of it.
    const split =
      this.baseUrl && this.commitSource === null && !this.pendingCaches.has(key)
        ? splitChats(this.baseUrl, chats)
        : null;
    const rows = split && new Map([this.listRow(), ...split.rows]);
    const payload = {
      ...(split ? {} : { ...this.savedList(), listRevision: this.listRevision }),
      chats: split?.chats ?? chats,
      drafts: work.drafts,
      draftRevision: ++this.draftRevision,
      outbox: this.state.outbox,
      nextOrdinal: this.nextOrdinal,
      queuedEdits: this.state.queuedEdits,
      queuedDrafts: this.savedQueuedDrafts(),
      recent: this.recent,
    };
    const data = JSON.stringify(
      this.baseUrl ? { version: 1, origin: this.baseUrl, payload } : payload,
    );
    const origin = this.baseUrl,
      epoch = this.endpointEpoch,
      revision = payload.draftRevision;
    if (this.commitSource !== null && origin === this.commitSource) {
      const stash =
        this.commitSource === "" && this.commitTarget
          ? {
              key: cacheKey(this.commitTarget),
              origin: this.commitTarget,
              data: JSON.stringify({
                version: 1,
                origin: this.commitTarget,
                payload: this.commitTargetPayload
                  ? this.mergeUnbound(this.commitTargetPayload, payload)
                  : payload,
              }),
            }
          : { key, data, origin };
      this.pendingCaches.set(stash.key, stash);
    }
    if (this.pendingCaches.has(key)) this.pendingCaches.set(key, { key, data, origin });
    const stored = this.stored;
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        if (!this.db) throw new Error("Local storage is unavailable");
        const pending = this.pendingCaches.get(key);
        const chars = await this.writeRows(stored, rows ?? new Map(), [key, data]);
        conversationDiagnostics.sample("persist_ms", timer, chars);
        if (rows) await this.dropRows(stored, rows);
        else await this.dropChatRows(stored, origin);
        if (pending && pending.data === data && this.pendingCaches.get(key) === pending)
          this.pendingCaches.delete(key);
        this.clearCoveredWarning("full", revision, epoch);
      });
    this.writes = write;
    return write;
  }
  /** Writes the main row, if given, and the rows that changed: all of them or none. */
  private async writeRows(
    stored: Map<string, unknown>,
    rows: Map<string, unknown>,
    main?: [string, string],
  ): Promise<number> {
    const changed = [...rows].filter(([key, value]) => stored.get(key) !== value);
    const values = changed.map(([key, value]): [string, string] => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ]);
    if (main) values.unshift(main);
    if (!values.length) return 0;
    await this.db!.runAsync(
      `INSERT OR REPLACE INTO app_cache (key, value) VALUES ${values.map(() => "(?, ?)").join(", ")}`,
      ...values.flat(),
    );
    for (const [key, value] of changed) stored.set(key, value);
    return values.reduce((sum, [, value]) => sum + value.length, 0);
  }
  /** Removes the rows of chats that this phone no longer keeps. */
  private async dropRows(stored: Map<string, unknown>, rows: Map<string, unknown>) {
    const old = [...stored.keys()].filter((key) => !rows.has(key));
    if (!old.length) return;
    try {
      await this.db!.runAsync(
        `DELETE FROM app_cache WHERE key IN (${old.map(() => "?").join(", ")})`,
        ...old,
      );
      for (const key of old) stored.delete(key);
    } catch {
      // Nothing reads them, and the next save tries again.
    }
  }
  /**
   * Removes the rows of a gateway's chats, whose main row now holds all of them. A chat that was
   * deleted since they were written must not stay in them.
   */
  private async dropChatRows(stored: Map<string, unknown>, origin: string) {
    const [first, end] = chatRowRange(origin);
    try {
      await this.db!.runAsync("DELETE FROM app_cache WHERE key >= ? AND key < ?", first, end);
      for (const key of [...stored.keys()]) if (key >= first && key < end) stored.delete(key);
    } catch {
      // The main row counts, and a later save tries again.
    }
  }
  /** Until a sent edit is queued, storage keeps it as an open edit. */
  private savedQueuedDrafts = () => ({
    ...Object.fromEntries(this.closingDrafts),
    ...this.state.queuedDrafts,
  });
  // Draft checkpoints avoid serializing transcripts on each keypress. A full durable
  // cache checkpoint has a newer revision, so a send/clear cannot revive an old draft.
  private persistDrafts(): Promise<void> {
    if (this.commitSource !== null) return this.persist();
    const origin = this.baseUrl;
    const revision = ++this.draftRevision,
      epoch = this.endpointEpoch;
    const data = JSON.stringify({
      version: 1,
      origin,
      revision,
      drafts: withoutEmptyUnstarted(this.state).drafts,
      queuedDrafts: this.savedQueuedDrafts(),
    });
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        if (!this.db) throw new Error("Local storage is unavailable");
        await this.db.runAsync(
          "INSERT OR REPLACE INTO app_cache (key, value) VALUES (?, ?)",
          `drafts:${origin}`,
          data,
        );
        this.clearCoveredWarning("draft", revision, epoch);
      });
    this.writes = write;
    return write;
  }
  // The chat list changes far more often than the chats, so it is saved without them.
  private persistList(): Promise<void> {
    if (this.commitSource !== null) return this.persist();
    const rows = new Map([this.listRow()]);
    const stored = this.stored;
    const write = this.writes
      .catch(() => {})
      .then(async () => {
        if (!this.db) throw new Error("Local storage is unavailable");
        await this.writeRows(stored, rows);
      });
    this.writes = write;
    return write;
  }
  private listRow(): [string, string] {
    const key = `sessions:${this.baseUrl}`;
    const { sessions, historyTruncated } = this.savedList();
    if (
      this.listData?.sessions !== sessions ||
      this.listData.historyTruncated !== historyTruncated
    ) {
      const list = JSON.stringify({
        version: 1,
        origin: this.baseUrl,
        sessions,
        historyTruncated,
      });
      // Most refreshes bring the same list.
      const data =
        this.listData?.list === list
          ? this.listData.data
          : `{"revision":${++this.listRevision},${list.slice(1)}`;
      this.listData = { sessions, historyTruncated, list, data };
    }
    return [key, this.listData.data];
  }
  /** Adds what is not in the main row of a gateway, and remembers what storage holds. */
  private async withCheckpoints(saved: any, origin: string) {
    const payload = await this.readCheckpoints(saved, origin, () =>
      this.update({ error: "A saved draft checkpoint could not be read." }),
    );
    this.draftRevision = Math.max(this.draftRevision, Number(payload.draftRevision) || 0);
    this.listRevision = Math.max(this.listRevision, Number(payload.listRevision) || 0);
    const rows = await this.db!.getAllAsync<{ key: string; value: string }>(
      "SELECT key, value FROM app_cache WHERE key >= ? AND key < ?",
      ...chatRowRange(origin),
    );
    const { chats, stored } = joinChats(origin, payload.chats ?? {}, rows);
    return { saved: { ...payload, chats }, stored };
  }
  /** A gateway's main row with the later saves of its chat list and drafts. */
  private async readCheckpoints(payload: any, origin: string, onDamagedDrafts?: () => void) {
    const list = await this.db!.getFirstAsync<{ value: string }>(
      "SELECT value FROM app_cache WHERE key = ?",
      `sessions:${origin}`,
    );
    if (list) {
      try {
        const saved = JSON.parse(list.value);
        if (
          saved.version === 1 &&
          saved.origin === origin &&
          Number.isSafeInteger(saved.revision) &&
          saved.revision > (payload.listRevision ?? 0) &&
          Array.isArray(saved.sessions)
        )
          payload = {
            ...payload,
            sessions: saved.sessions,
            historyTruncated: saved.historyTruncated,
            listRevision: saved.revision,
          };
      } catch {
        // The gateway sends the list. Until then, it is empty, or the one in an older main row.
      }
    }
    const row = await this.db!.getFirstAsync<{ value: string }>(
      "SELECT value FROM app_cache WHERE key = ?",
      `drafts:${origin}`,
    );
    if (row) {
      try {
        const saved = JSON.parse(row.value);
        if (
          saved.version === 1 &&
          saved.origin === origin &&
          Number.isSafeInteger(saved.revision) &&
          saved.revision > (payload.draftRevision ?? 0) &&
          saved.drafts &&
          typeof saved.drafts === "object" &&
          !Array.isArray(saved.drafts) &&
          Object.values(saved.drafts).every((value) => typeof value === "string")
        )
          payload = {
            ...payload,
            drafts: saved.drafts,
            queuedDrafts: saved.queuedDrafts,
            draftRevision: saved.revision,
          };
      } catch {
        onDamagedDrafts?.();
      }
    }
    return payload;
  }
  /**
   * Saves the drafts now, and then again at most every half second while the owner types. `flushDrafts`
   * saves what is left when the app is left or the gateway changes.
   */
  private saveDrafts() {
    this.draftsUnsaved = true;
    if (!this.draftTimer) this.flushDrafts();
  }
  private flushDrafts() {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = null;
    if (!this.draftsUnsaved) return;
    this.draftsUnsaved = false;
    this.draftTimer = setTimeout(() => this.flushDrafts(), 500);
    void this.checkpointWarning("draft", this.persistDrafts(), "Could not save your draft.").catch(
      () => {},
    );
  }
  private scheduleCache() {
    if (!this.cacheTimer)
      this.cacheTimer = setTimeout(() => {
        this.cacheTimer = null;
        void this.checkpointWarning("cache", this.persist(), "Could not save local cache.").catch(
          () => {},
        );
      }, 2000);
  }
  initialize = (): Promise<void> => {
    if (this.initPromise) return this.initPromise;
    const flight = this.init().then(
      () => {
        if (!this.disposed) this.update({ started: true });
      },
      (error) => {
        // Storage can fail once, for example while the phone is full. The next call tries again.
        if (this.initPromise === flight) this.initPromise = null;
        throw error;
      },
    );
    this.initPromise = flight;
    return flight;
  };
  private async init() {
    this.db = await SQLite.openDatabaseAsync("hermes-mobile.db");
    await this.db.execAsync(
      SECURE_DELETE +
        "CREATE TABLE IF NOT EXISTS app_cache (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)",
    );
    const raw = await SecureStore.getItemAsync(CONFIG);
    let credentials: Credentials | null = null;
    let legacy = false;
    let invalidConfig = false;
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw);
        const url = new URL(parsed.origin);
        if (
          parsed.version !== 1 ||
          typeof parsed.token !== "string" ||
          !parsed.token ||
          url.protocol !== "https:" ||
          url.origin !== parsed.origin ||
          url.username ||
          url.password
        )
          throw new Error();
        credentials = parsed;
      } catch {
        invalidConfig = true;
        this.update({
          error: "Stored gateway credentials are invalid. Configure the gateway again.",
        });
      }
    } else {
      const [base, token] = await Promise.all([
        SecureStore.getItemAsync(BASE),
        SecureStore.getItemAsync(TOKEN),
      ]);
      if (base && token) {
        try {
          const url = new URL(base);
          if (url.protocol === "https:" && url.origin === base && !url.username && !url.password) {
            credentials = { version: 1, origin: base, token };
            legacy = true;
          }
        } catch {}
      }
    }
    this.credentials = credentials;
    this.baseUrl = credentials?.origin ?? "";
    const restoreTimer = conversationDiagnostics.startTimer();
    let row = invalidConfig
      ? null
      : await this.db.getFirstAsync<{ value: string }>(
          "SELECT value FROM app_cache WHERE key = ?",
          credentials ? cacheKey(credentials.origin) : "state",
        );
    if (!row && legacy)
      row = await this.db.getFirstAsync<{ value: string }>(
        "SELECT value FROM app_cache WHERE key = ?",
        "state",
      );
    if (!invalidConfig) {
      let saved: any = {};
      try {
        if (row) {
          const parsed = JSON.parse(row.value);
          saved =
            parsed.version === 1 && parsed.payload
              ? parsed.origin === credentials?.origin
                ? parsed.payload
                : {}
              : legacy || !credentials
                ? parsed
                : {};
        }
      } catch {
        this.update({ error: "Local cache could not be read." });
      }
      // A failed read stops here: starting without the saved work would write over it.
      const found = await this.withCheckpoints(saved, credentials?.origin ?? "");
      saved = found.saved;
      this.stored = found.stored;
      try {
        this.restoreCache(saved);
        conversationDiagnostics.sample("cache_restore_ms", restoreTimer);
      } catch {
        this.update({ error: "Local cache could not be read." });
      }
    }
    if (row && !credentials) await this.persist();
    if (legacy && credentials) {
      await this.persist();
      await SecureStore.setItemAsync(CONFIG, JSON.stringify(credentials));
      await SecureStore.deleteItemAsync(BASE);
      await SecureStore.deleteItemAsync(TOKEN);
    }
    if (this.disposed) return;
    this.watchConnectivity();
    if (credentials) {
      this.update({
        credentialsConfigured: true,
        gatewayUsesTailscale: usesTailscale(credentials.origin),
      });
      this.startClient(credentials);
      void this.client!.connect().catch(() => {});
    }
  }
  private watchConnectivity() {
    let vpnRevision = 0;
    let lastKnownVpn: boolean | null = null;
    const receiveVpn = (active: boolean | null, routeChanged = false) => {
      if (this.disposed) return;
      const restored = active === true && (lastKnownVpn === false || routeChanged);
      if (active !== null) lastKnownVpn = active;
      if (this.state.vpnActive !== active) this.update({ vpnActive: active });
      // Location uploads go to the PC too, and may be waiting hours for their next attempt.
      if (restored) void placeVisitsNative?.resumeUploads?.().catch(() => {});
      if (restored && this.state.gatewayUsesTailscale)
        void this.client?.reconnectNow({ networkChanged: true }).catch(() => {});
    };
    const refreshVpn = () => {
      const revision = ++vpnRevision;
      void vpnStatus
        ?.getVpnState()
        .then((active) => {
          if (revision === vpnRevision) receiveVpn(active);
        })
        .catch(() => {});
    };
    const vpnListener = vpnStatus?.addListener("onVpnChanged", ({ active, routeChanged }) => {
      vpnRevision++;
      receiveVpn(active, routeChanged);
    });
    if (vpnListener) this.cleanup.push(() => vpnListener.remove());
    refreshVpn();

    const appListener = NativeAppState.addEventListener("change", (state) => {
      if (state !== "active") {
        this.flushDrafts();
        return;
      }
      refreshVpn();
      void this.client?.reconnectNow({ probeIfReady: true }).catch(() => {});
    });
    if (appListener?.remove) this.cleanup.push(() => appListener.remove());
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (!vpnStatus) receiveVpn(state.type === "vpn" && state.isConnected ? true : null);
      if (state.isConnected) void this.client?.reconnectNow().catch(() => {});
    });
    if (unsubscribe) this.cleanup.push(unsubscribe);
  }
  retryConnection = () => {
    if (this.state.connection === "ready") return;
    void this.client?.reconnectNow({ manual: true }).catch(() => {});
  };
  private restoreCache(c: any) {
    this.draftRevision = Math.max(this.draftRevision, Number(c.draftRevision) || 0);
    this.recent = Array.isArray(c.recent) ? c.recent.slice(0, 8) : [];
    const all = [...(c.outbox ?? []), ...(c.queuedEdits ?? [])];
    let next = Math.max(
      1,
      Number(c.nextOrdinal) || 1,
      ...all.map((x: any) => (Number.isSafeInteger(x.enqueue_order) ? x.enqueue_order + 1 : 1)),
    );
    for (const item of all)
      if (!Number.isSafeInteger(item.enqueue_order)) item.enqueue_order = next++;
    this.nextOrdinal = next;
    const ranks = new Map(all.map((x: any) => [x.submission_id, x.enqueue_order]));
    for (const chat of Object.values(c.chats ?? {}) as any[])
      for (const message of chat.localMessages ?? [])
        if (!Number.isSafeInteger(message.enqueue_order))
          message.enqueue_order = ranks.get(message.submission_id) ?? this.nextOrdinal++;
    const chats = Object.fromEntries(
      Object.entries(c.chats ?? {}).map(([id, value]) => {
        const chat = value as ChatState;
        return [
          id,
          {
            ...chat,
            cursor: undefined,
            transcriptIncomplete: false,
            transcriptSyncError: null,
            blocks: compactActivity(chat.blocks ?? []),
          },
        ];
      }),
    );
    this.recent = this.recent.filter((id) => !chats[id]?.sessionUnavailable);
    this.update({
      sessions: (c.sessions ?? []).map((row: SessionRow) => ({
        ...row,
        needs_attention: chats[row.id] ? !!chats[row.id].prompts?.length : !!row.needs_attention,
        session_unavailable: !!chats[row.id]?.sessionUnavailable,
      })),
      ...interruptUnstarted(withoutEmptyUnstarted({ chats, drafts: c.drafts ?? {} })),
      outbox: c.outbox ?? [],
      queuedEdits: c.queuedEdits ?? [],
      queuedDrafts: savedQueuedDrafts(c.queuedDrafts),
      historyTruncated: !!c.historyTruncated,
      activeSessionId: null,
    });
    this.trimIdleChats();
  }
  private trimIdleChats() {
    const keep = new Set(this.recent);
    // Old caches may not have recent membership; keep up to eight useful snapshots.
    for (const id of Object.keys(this.state.chats).reverse()) {
      if (keep.size >= 8) break;
      keep.add(id);
    }
    const chats = { ...this.state.chats };
    let changed = false;
    for (const [id, chat] of Object.entries(chats)) {
      if (
        keep.has(id) ||
        id === this.state.activeSessionId ||
        chat.running ||
        chat.prompts.length ||
        chat.pending.length ||
        chat.sessionUnavailable ||
        chat.localRecovery
      )
        continue;
      const local =
        (this.state.drafts[id] ?? "").length ||
        chat.draftAttachments?.length ||
        chat.importedShareIds?.length ||
        chat.localMessages.length ||
        chat.draftAlternatives?.length ||
        this.state.outbox.some((x) => x.session_id === id) ||
        this.state.queuedEdits.some((x) => x.session_id === id);
      if (local) {
        if (!chat.snapshot && !chat.messages.length && !chat.blocks.length && !chat.liveText)
          continue;
        chats[id] = {
          ...chat,
          snapshot: null,
          messages: [],
          blocks: [],
          liveText: "",
          cursor: undefined,
          transcriptIncomplete: false,
          transcriptSyncError: null,
          usage: null,
          partialUnavailable: false,
          moaStatus: null,
        };
      } else delete chats[id];
      // In-flight pagination/completion refreshes must not refill an evicted chat.
      this.transcriptVersions.set(id, (this.transcriptVersions.get(id) ?? 0) + 1);
      changed = true;
    }
    if (changed) this.update({ chats });
  }
  private mergeUnbound(scoped: any, unbound: any) {
    const conflict = () => {
      throw new Error(
        "Local drafts or queued messages conflict with the saved gateway cache. They have been preserved; resolve the local work before reconnecting.",
      );
    };
    if (!scoped || typeof scoped !== "object" || !unbound || typeof unbound !== "object")
      return conflict();
    const drafts = { ...(scoped.drafts ?? {}) };
    const draftConflicts = new Map<string, string>();
    for (const [id, value] of Object.entries(unbound.drafts ?? {})) {
      if (drafts[id] && value && drafts[id] !== value) {
        let alternate = ((scoped.chats ?? {})[id]?.draftAlternatives ?? []).find(
          (key: string) => key.replace(/^_*/, "").startsWith("unbound:") && drafts[key] === value,
        );
        if (!alternate) {
          alternate = `unbound:${id}`;
          while (alternate in drafts || alternate in (unbound.drafts ?? {}))
            alternate = `_${alternate}`;
          drafts[alternate] = value;
        }
        draftConflicts.set(id, alternate);
      } else if (value || !(id in drafts)) drafts[id] = value;
    }
    const scopedQueue = [...(scoped.outbox ?? []), ...(scoped.queuedEdits ?? [])];
    const incomingQueue = [...(unbound.outbox ?? []), ...(unbound.queuedEdits ?? [])];
    const scopedChats = scoped.chats ?? {};
    const unboundChats = unbound.chats ?? {};
    const scopedLocals = new Map<string, any>();
    for (const chat of Object.values(scopedChats) as any[])
      for (const item of chat.localMessages ?? []) scopedLocals.set(item.submission_id, item);
    const stable = (value: any): any =>
      Array.isArray(value)
        ? value.map(stable)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.keys(value)
                .filter((key) => key !== "enqueue_order")
                .sort()
                .map((key) => [key, stable(value[key])]),
            )
          : value;
    const same = (a: any, b: any) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
    const duplicateQueue = new Set<string>();
    for (const item of incomingQueue) {
      const existing = scopedQueue.find((x: any) => x.submission_id === item.submission_id);
      if (existing) {
        if (!same(existing, item)) conflict();
        duplicateQueue.add(item.submission_id);
      } else if (scopedLocals.has(item.submission_id)) conflict();
    }
    const duplicateLocals = new Set<string>();
    for (const chat of Object.values(unboundChats) as any[])
      for (const item of chat.localMessages ?? []) {
        const existing = scopedLocals.get(item.submission_id);
        if (existing) {
          if (!same(existing, item)) conflict();
          duplicateLocals.add(item.submission_id);
        }
      }
    let next = Math.max(
      1,
      Number(scoped.nextOrdinal) || 1,
      ...scopedQueue.map((x: any) => (Number(x.enqueue_order) || 0) + 1),
      ...(Object.values(scopedChats) as any[]).flatMap((chat) =>
        (chat.localMessages ?? []).map((x: any) => (Number(x.enqueue_order) || 0) + 1),
      ),
    );
    const ordered = new Map<string, number>();
    const incoming = [
      ...incomingQueue,
      ...(Object.values(unboundChats) as any[]).flatMap((chat) => chat.localMessages ?? []),
    ].sort((a: any, b: any) => (a.enqueue_order ?? 0) - (b.enqueue_order ?? 0));
    for (const item of incoming)
      if (!ordered.has(item.submission_id)) {
        const existing =
          scopedQueue.find((x: any) => x.submission_id === item.submission_id) ??
          scopedLocals.get(item.submission_id);
        ordered.set(item.submission_id, existing?.enqueue_order ?? next++);
      }
    const remap = (item: any) => ({ ...item, enqueue_order: ordered.get(item.submission_id) });
    const chats = { ...scopedChats };
    const historyKeys = [
      "snapshot",
      "messages",
      "blocks",
      "prompts",
      "pending",
      "liveText",
      "running",
      "usage",
      "cursor",
      "partialUnavailable",
      "sessionUnavailable",
    ] as const;
    const defaults: Record<string, unknown> = { ...emptyChat(), sessionUnavailable: false };
    const history = (chat: any) =>
      Object.fromEntries(
        historyKeys.map((key) => [key, chat[key] === undefined ? defaults[key] : chat[key]]),
      );
    const canonical = (value: any): any =>
      Array.isArray(value)
        ? value.map(canonical)
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, canonical(value[key])]),
            )
          : value;
    const sameHistory = (a: any, b: any) =>
      JSON.stringify(canonical(history(a))) === JSON.stringify(canonical(history(b)));
    for (const [id, value] of Object.entries(unboundChats)) {
      const source: any = value,
        target: any = chats[id];
      if (target && !sameHistory(source, {}) && !sameHistory(source, target)) conflict();
      chats[id] = {
        ...(target ?? source),
        localRecovery: !!(target?.localRecovery || source.localRecovery),
        localMessages: [
          ...(target?.localMessages ?? []),
          ...(source.localMessages ?? [])
            .filter((x: any) => !duplicateLocals.has(x.submission_id))
            .map(remap),
        ],
        draftAlternatives: [
          ...new Set([...(target?.draftAlternatives ?? []), ...(source.draftAlternatives ?? [])]),
        ],
        draftAttachments: mergeDraftImages(source.draftAttachments, target?.draftAttachments),
        importedShareIds: [
          ...new Set<string>([
            ...(source.importedShareIds ?? []),
            ...(target?.importedShareIds ?? []),
          ]),
        ].slice(-100),
      };
    }
    for (const [id, alternate] of draftConflicts) {
      const chat = chats[id] ?? emptyChat();
      chats[id] = {
        ...chat,
        draftAlternatives: [...new Set([...(chat.draftAlternatives ?? []), alternate])],
      };
    }
    const sessions = [...(scoped.sessions ?? [])];
    for (const row of unbound.sessions ?? [])
      if (!sessions.some((x: any) => x.id === row.id)) sessions.push(row);
    return {
      ...scoped,
      sessions,
      chats,
      drafts,
      outbox: [
        ...(scoped.outbox ?? []),
        ...(unbound.outbox ?? [])
          .filter((x: any) => !duplicateQueue.has(x.submission_id))
          .map(remap),
      ],
      queuedEdits: [
        ...(scoped.queuedEdits ?? []),
        ...(unbound.queuedEdits ?? [])
          .filter((x: any) => !duplicateQueue.has(x.submission_id))
          .map(remap),
      ],
      nextOrdinal: next,
      recent: [...new Set([...(scoped.recent ?? []), ...(unbound.recent ?? [])])].slice(0, 8),
      historyTruncated: !!scoped.historyTruncated || !!unbound.historyTruncated,
      draftRevision: Math.max(
        Number(scoped.draftRevision) || 0,
        Number(unbound.draftRevision) || 0,
      ),
    };
  }
  private hasUnreconciled() {
    return (
      Object.values(this.state.drafts).some((x) => x.length > 0) ||
      this.state.outbox.length > 0 ||
      this.state.queuedEdits.length > 0 ||
      this.closingDrafts.size > 0 ||
      Object.values(this.state.queuedDrafts).some((x) => x.text !== x.original) ||
      Object.values(this.state.chats).some(
        (chat) =>
          !!chat.draftAttachments?.length ||
          (chat.localMessages ?? []).some((message) => message.status !== "completed"),
      )
    );
  }
  /** Whether `configure` refuses another gateway. More than `unsentWork` lists counts here. */
  hasUnfinishedWork = () => this.hasUnreconciled();
  /** What the phone holds for the connected gateway and the gateway does not have. */
  unsentWork = () => unsentWork({ ...this.state, queuedDrafts: this.savedQueuedDrafts() });
  /** The other gateways whose data is still on this phone. */
  savedGateways = async (): Promise<Array<{ origin: string; unsent: UnsentWork[] }>> => {
    await this.initialize();
    await this.writes.catch(() => {});
    const rows = await this.db!.getAllAsync<{ key: string }>("SELECT key FROM app_cache");
    const origins = new Set(
      rows.map(
        ({ key }) => /^(?:state|drafts|sessions):(.+)$/s.exec(key)?.[1] ?? chatRowOrigin(key) ?? "",
      ),
    );
    origins.delete("");
    origins.delete(this.baseUrl);
    return Promise.all(
      [...origins].sort().map(async (origin) => {
        let unsent: UnsentWork[] = [];
        try {
          const row = await this.db!.getFirstAsync<{ value: string }>(
            "SELECT value FROM app_cache WHERE key = ?",
            cacheKey(origin),
          );
          const saved = row ? JSON.parse(row.value).payload : {};
          unsent = unsentWork(await this.readCheckpoints(saved, origin));
        } catch {
          // Damaged data can still be erased.
        }
        return { origin, unsent };
      }),
    );
  };
  /** Whether a draft shows this local file, also a draft of a gateway that is not connected. */
  isDraftImage = async (uri: string): Promise<boolean> => {
    await this.initialize();
    // The folder can have a second address, and each file has a name of its own.
    const name = uri.slice(uri.lastIndexOf("/"));
    const shown = Object.values(this.state.chats).some((chat) =>
      chat.draftAttachments?.some((image) => image.uri.endsWith(name)),
    );
    if (shown || [...this.pendingCaches.values()].some(({ data }) => data.includes(name)))
      return true;
    const saved = await this.db!.getFirstAsync<object>(
      "SELECT 1 FROM app_cache WHERE instr(value, ?) > 0",
      name,
    );
    return !!saved;
  };
  /** Removes what this phone keeps of a gateway that is not connected. */
  eraseSavedGateway = (origin: string) =>
    this.queueMutation(async () => {
      if (!origin || origin === this.baseUrl) throw new Error("Disconnect this gateway first.");
      this.pendingCaches.delete(cacheKey(origin));
      if (!this.baseUrl) {
        // The older copies removed below may have been read, and the next gateway would get them.
        this.openGateway({});
        // Settings that could not be read can still hold a token.
        for (const key of [CONFIG, BASE, TOKEN]) await SecureStore.deleteItemAsync(key);
      }
      const write = this.writes
        .catch(() => {})
        .then(async () => {
          if (!this.db) throw new Error("Local storage is unavailable");
          // Rows without an address are older copies of a gateway's data.
          this.stored.delete("sessions:");
          await this.db.runAsync(
            "DELETE FROM app_cache WHERE key IN (?, ?, ?, 'state', 'drafts:', 'sessions:') OR (key >= ? AND key < ?)",
            cacheKey(origin),
            `drafts:${origin}`,
            `sessions:${origin}`,
            ...chatRowRange(origin),
          );
          // Versions without SECURE_DELETE left deleted text in the file.
          await this.db.execAsync("VACUUM").catch(() => {});
        });
      this.writes = write;
      await write;
    });
  /** Ends the connection. What it saved stays on the phone until `eraseSavedGateway`. */
  disconnect = async () => {
    if (this.configuring) throw new Error("Connection setup is already in progress.");
    this.configuring = true;
    try {
      await this.initialize();
      await this.queueMutation(async () => {
        if (this.disposed) throw new Error("Manager disposed");
        for (const key of [CONFIG, BASE, TOKEN]) await SecureStore.deleteItemAsync(key);
        const previous = this.client;
        this.flushDrafts();
        this.credentials = null;
        this.baseUrl = "";
        this.client = null;
        this.endConnection();
        if (this.cacheTimer) clearTimeout(this.cacheTimer);
        this.cacheTimer = null;
        this.openGateway({});
        this.update({
          credentialsConfigured: false,
          gatewayUsesTailscale: false,
          pendingSessionTitles: {},
          archivedTitles: {},
          connection: "offline",
          historyOpenError: false,
          error: null,
          secureRequest: null,
          secureWaiting: 0,
        });
        previous?.close();
      });
    } finally {
      this.configuring = false;
    }
  };
  /** The next connection opens every chat again. */
  private forgetLaterTries() {
    if (this.laterTimer) clearTimeout(this.laterTimer);
    this.laterTimer = null;
    this.laterTries.clear();
    if (this.state.chatsWithoutUpdates.length) this.update({ chatsWithoutUpdates: [] });
  }
  /** Forgets everything that belongs to the connection that ended. */
  private endConnection() {
    this.endpointEpoch++;
    this.forgetLaterTries();
    this.pinStates.clear();
    this.pendingCreates.clear();
    this.promotedCreates.clear();
    this.modelCatalogue = null;
    this.modelCatalogueFlight = null;
    conversationDiagnostics.setEnabled(false);
    this.diagnosticSubmissions.clear();
    this.imageReads.clear();
    if (this.eventTimer) clearTimeout(this.eventTimer);
    this.eventTimer = null;
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    this.listRefreshedAt = -Infinity;
    this.events = [];
    this.snapshotCutoffs.clear();
    this.transcriptVersions.clear();
    this.transcriptReads.clear();
    this.draftOperations.clear();
    this.rejectSecrets("Gateway changed");
  }
  /** Shows what was saved for a gateway in place of the previous one's data. */
  private openGateway(saved: any, stored = new Map<string, unknown>()) {
    this.closingDrafts.clear();
    this.stored = stored;
    this.listData = null;
    this.restoreCache(saved);
    this.pastFirstPage = false;
    this.pageFlight = null;
    this.update({ sessionList: undefined, sessionCursor: undefined });
  }
  configure = async ({
    baseUrl,
    token,
    discardUnsent = false,
  }: {
    baseUrl: string;
    token: string;
    /** Allows another gateway although work for the current one was not sent. */
    discardUnsent?: boolean;
  }) => {
    if (this.configuring) throw new Error("Connection setup is already in progress.");
    this.configuring = true;
    let candidate: CanonicalClient | null = null;
    try {
      await this.initialize();
      if (this.disposed) throw new Error("Manager disposed");
      const url = new URL(baseUrl.trim());
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== "/" ||
        !token
      )
        throw new Error("Enter an HTTPS gateway URL without credentials, query or fragment.");
      const origin = url.origin;
      const credentials: Credentials = { version: 1, origin, token };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      let response: Response;
      try {
        response = await fetch(`${origin}/api/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          redirect: "error",
        });
      } catch {
        throw new Error("Could not reach the gateway. Check Tailscale and the PC.");
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok)
        throw new Error(
          response.status === 401
            ? "The gateway rejected this token."
            : "Could not verify the gateway connection.",
        );
      const staged = this.makeClient(credentials);
      candidate = staged.client;
      await candidate.connect();
      await this.queueMutation(async () => {
        if (this.disposed) throw new Error("Manager disposed");
        await this.writes.catch(() => {});
        const changing = !!this.baseUrl && this.baseUrl !== origin;
        const mustKeep = changing && !discardUnsent;
        if (mustKeep && this.hasUnreconciled())
          throw new Error("Resolve drafts and pending messages before changing gateways.");
        if (mustKeep) await this.persist();
        let target: any = {};
        let stored = new Map<string, unknown>();
        const binding = !this.baseUrl;
        if (changing || binding) {
          const row = this.pendingCaches.get(cacheKey(origin))
            ? { value: this.pendingCaches.get(cacheKey(origin))!.data }
            : await this.db!.getFirstAsync<{ value: string }>(
                "SELECT value FROM app_cache WHERE key = ?",
                cacheKey(origin),
              );
          if (row) {
            const parsed = JSON.parse(row.value);
            if (parsed.version !== 1 || parsed.origin !== origin || !parsed.payload)
              throw new Error("Gateway cache is invalid.");
            target = parsed.payload;
          }
          ({ saved: target, stored } = await this.withCheckpoints(target, origin));
          target = { ...target, chats: savedChats(target.chats ?? {}) };
        }
        if (binding) {
          this.commitSource = "";
          this.commitTarget = origin;
          this.commitTargetPayload = target;
          const unbound = {
            sessions: this.state.sessions,
            chats: savedChats(this.state.chats),
            drafts: this.state.drafts,
            outbox: this.state.outbox,
            queuedEdits: this.state.queuedEdits,
            historyTruncated: this.state.historyTruncated,
            nextOrdinal: this.nextOrdinal,
            recent: this.recent,
            draftRevision: this.draftRevision,
          };
          target = this.mergeUnbound(target, unbound);
          await this.db!.runAsync(
            "INSERT OR REPLACE INTO app_cache (key, value) VALUES (?, ?)",
            cacheKey(origin),
            JSON.stringify({ version: 1, origin, payload: target }),
          );
        }
        if (this.disposed) throw new Error("Manager disposed");
        if (mustKeep && this.hasUnreconciled())
          throw new Error("Resolve drafts and pending messages before changing gateways.");
        if (changing || !this.baseUrl) {
          this.commitSource = this.baseUrl;
          this.commitTarget = origin;
        }
        await SecureStore.setItemAsync(CONFIG, JSON.stringify(credentials));
        if (this.disposed) {
          this.credentials = credentials;
          this.baseUrl = origin;
          return;
        }
        const previous = this.client;
        this.flushDrafts();
        this.credentials = credentials;
        this.baseUrl = origin;
        this.client = candidate;
        candidate = null;
        this.endConnection();
        if (changing || binding) {
          const pending = this.pendingCaches.get(cacheKey(origin));
          this.openGateway(pending && binding ? JSON.parse(pending.data).payload : target, stored);
        }
        this.update({
          // The owner may have opened setup from a new chat that did not start, and returns to it.
          ...interruptUnstarted(
            withoutEmptyUnstarted(this.state, (id) => id === this.state.activeSessionId),
          ),
          credentialsConfigured: true,
          gatewayUsesTailscale: usesTailscale(origin),
          pendingSessionTitles: {},
          archivedTitles: {},
          connection: staged.client.connectionState,
          historyOpenError: false,
          error: null,
          secureRequest: null,
          secureWaiting: 0,
        });
        previous?.close();
        staged.activate();
        this.commitSource = null;
        this.commitTarget = null;
        this.commitTargetPayload = null;
        try {
          await this.writes;
        } catch {
          /* retry each retained origin below */
        }
        let failed = false;
        for (const [key, stash] of [...this.pendingCaches]) {
          const write = this.writes
            .catch(() => {})
            .then(async () => {
              if (this.pendingCaches.get(key) !== stash) return;
              await this.db!.runAsync(
                "INSERT OR REPLACE INTO app_cache (key, value) VALUES (?, ?)",
                key,
                stash.data,
              );
              await this.dropChatRows(this.stored, stash.origin);
              if (this.pendingCaches.get(key) === stash) this.pendingCaches.delete(key);
            });
          this.writes = write;
          try {
            await write;
          } catch {
            failed = true;
          }
        }
        if (failed)
          this.update({ error: "Could not save a previous gateway draft. It will be retried." });
      });
    } finally {
      if (candidate && !this.baseUrl && this.commitTarget)
        this.pendingCaches.delete(cacheKey(this.commitTarget));
      this.commitSource = null;
      this.commitTarget = null;
      this.commitTargetPayload = null;
      candidate?.close();
      this.configuring = false;
    }
  };
  private startClient(credentials: Credentials) {
    const staged = this.makeClient(credentials);
    this.client = staged.client;
    staged.activate();
  }
  private makeClient(credentials: Credentials) {
    let active = false;
    let dialTimer: DiagnosticTimer | null = null;
    /** Submissions that were saved as sent and are about to leave. */
    const handedOver = new Set<string>();
    const client = new CanonicalClient({
      clientIdentity: { name: "hermes-mobile", version: buildVersion },
      baseUrl: credentials.origin,
      getToken: async () => credentials.token,
      onState: (connection) => {
        if (this.client !== client || !active) return;
        let chats = this.state.chats;
        if (this.state.connection === "ready" && connection !== "ready") {
          this.transcriptConnectionRevision++;
          this.transcriptReads.clear();
          this.forgetLaterTries();
          chats = { ...chats };
          for (const [id, chat] of Object.entries(chats)) {
            if (chat.cursor != null || chat.transcriptIncomplete || chat.transcriptSyncError)
              chats[id] = {
                ...chat,
                cursor: undefined,
                transcriptIncomplete: false,
                transcriptSyncError: null,
              };
          }
        }
        if (connection === "connecting" || connection === "reconnecting")
          dialTimer ??= conversationDiagnostics.startTimer();
        else {
          if (connection === "ready") conversationDiagnostics.sample("connect_ready_ms", dialTimer);
          dialTimer = null;
        }
        this.update({ connection, chats });
        if (active && connection === "ready") {
          void this.refreshSessions().catch(() => {});
          void this.reopen().catch(() => {});
        }
      },
      onSnapshot: (sessionId, snapshot, reason) => {
        if (this.client !== client || !active) return;
        this.markWithoutUpdates(sessionId, false);
        this.transcriptReads.delete(sessionId);
        this.transcriptVersions.set(sessionId, (this.transcriptVersions.get(sessionId) ?? 0) + 1);
        this.flushEvents();
        this.snapshotCutoffs.set(sessionId, {
          epoch: snapshot.replay_epoch,
          sequence: snapshot.last_sequence,
          running: snapshot.running === true,
        });
        this.setChat(
          sessionId,
          snapshotChat(snapshot, this.state.chats[sessionId], reason === "rebuild"),
        );
        if (this.state.activeSessionId === sessionId && this.state.historyOpenError)
          this.update({ historyOpenError: false });
        this.confirmTranscript(sessionId);
        // The end of a message can be among the missed events. After a reconnect, `reopen` asks.
        if (reason === "rebuild" && this.state.connection === "ready")
          void this.recoverReceipts(sessionId, client);
        void reconcileSnapshot(credentials.origin, sessionId, snapshot).catch(() => {});
      },
      onEvent: (event) => {
        if (this.client !== client || !active) return;
        if (this.isCoveredBySnapshot(event)) return;
        const end = endWithoutAnswer(event);
        if (end && event.session_id && event.admission_id) {
          this.note(event.session_id, event.admission_id, end);
          for (const listener of this.voiceListeners) {
            try {
              listener(event);
            } catch {}
          }
          return;
        }
        if (event.type === "message.complete" && event.session_id) {
          const submission =
            asObject(asObject(event.payload).persisted_turn).submission_id ??
            this.state.chats[event.session_id]?.localMessages.find(
              (row) => row.admission_id && row.admission_id === event.admission_id,
            )?.submission_id;
          const trace =
            typeof submission === "string" ? this.diagnosticSubmissions.get(submission) : undefined;
          if (trace !== undefined && trace.sessionId === event.session_id) {
            if (trace.owned) {
              conversationDiagnostics.mark(trace.trace, "reply_complete");
              conversationDiagnostics.end(trace.trace);
            }
            this.diagnosticSubmissions.delete(submission);
          }
        }
        if (
          event.type === "message.delta" &&
          this.diagnosticSubmissions.size &&
          conversationDiagnostics.isEnabled()
        )
          for (const trace of this.diagnosticSubmissions.values())
            if (
              trace.admission !== undefined &&
              trace.admission === event.admission_id &&
              trace.sessionId === event.session_id
            )
              conversationDiagnostics.mark(trace.trace, "first_delta");
        for (const listener of this.voiceListeners) {
          try {
            listener(event);
          } catch {}
        }
        void notifyEvent(credentials.origin, event).catch(() => {});
        if (event.type === "sessions.changed") {
          this.refreshSessionsSoon(client);
          return;
        }
        this.events.push(event);
        if (event.type === "message.complete" && event.session_id)
          void this.refreshTranscript(event.session_id).catch(() => {});
        if ((event.type as string) === "session.updated" && event.session_id)
          this.turnTakenBack(event.session_id, event.payload);
        if (!this.eventTimer) this.eventTimer = setTimeout(() => this.flushEvents(), 50);
      },
      onSessionUnavailable: (sessionId) => {
        if (this.client === client && active) {
          void this.forgetSession(sessionId, true).catch(() => {
            if (this.client === client && active)
              this.update({
                error: "Could not save the unsent work of a chat that Hermes no longer has.",
              });
          });
          if (this.inventoryFlight?.client === client) this.inventoryFlight.again = true;
        }
      },
      onSessionRefused: (sessionId) => {
        if (this.client !== client || !active) return;
        this.reportHistoryOpenFailure(client, sessionId, this.navigationRevision);
        this.chatRefused(sessionId);
      },
      onPartialUnavailable: (sessionId) => {
        if (this.client !== client || !active) return;
        const chat = this.state.chats[sessionId] ?? emptyChat();
        this.setChat(sessionId, { ...chat, partialUnavailable: true });
      },
      persistSubmission: async (submission) => {
        if (this.client !== client || !active) throw new Error("Gateway changed");
        if (!this.state.outbox.some((x) => x.submission_id === submission.submission_id))
          throw new Error("Submission is no longer queued");
        // Saved before it leaves: after a crash the phone must not say that it never left.
        this.note(submission.session_id, submission.submission_id, "sent");
        handedOver.add(submission.submission_id);
        await this.persist();
      },
      onSubmitSent: (submission) => {
        if (this.client !== client || !active) return;
        // The client sends again when no answer comes.
        if (!handedOver.delete(submission.submission_id))
          this.note(submission.session_id, submission.submission_id, "sent");
        const trace = this.diagnosticSubmissions.get(submission.submission_id);
        if (trace) conversationDiagnostics.mark(trace.trace, "submit_sent");
      },
      acknowledgeSubmission: async (submission, receipt) => {
        if (this.client !== client || !active) throw new Error("Gateway changed");
        const key = `outbox:${submission.submission_id}`,
          version = this.version(key),
          saved = this.state.outbox.find((x) => x.submission_id === submission.submission_id);
        const chat = this.state.chats[submission.session_id] ?? emptyChat();
        const admission = asObject(receipt).admission_id;
        const trace = this.diagnosticSubmissions.get(submission.submission_id);
        if (trace && typeof admission === "string") trace.admission = admission;
        this.update({
          chats: {
            ...this.state.chats,
            [submission.session_id]: noteDelivery(
              {
                ...chat,
                localMessages: (chat.localMessages ?? []).map((x) =>
                  x.submission_id === submission.submission_id
                    ? {
                        ...x,
                        status: "accepted",
                        ...(typeof admission === "string" ? { admission_id: admission } : {}),
                      }
                    : x,
                ),
              },
              submission.submission_id,
              "confirmed",
              { admission_id: admission },
            ),
          },
          outbox: this.state.outbox.filter((x) => x.submission_id !== submission.submission_id),
        });
        try {
          await this.persist();
        } catch (error) {
          if (
            this.client === client &&
            saved &&
            this.operationVersions.get(key) === version &&
            !this.state.outbox.some((x) => x.submission_id === submission.submission_id)
          ) {
            this.update({ outbox: restorePosition(this.state.outbox, saved!) });
            try {
              await this.persist();
            } catch {}
          }
          throw error;
        }
      },
      requestSecret: (
        method: "sudo" | "secret" | "vault.code",
        params: Record<string, unknown>,
        signal: AbortSignal,
      ) =>
        new Promise((resolve, reject) => {
          if (this.client !== client || !active || signal.aborted) {
            reject(new Error("Request cancelled"));
            return;
          }
          if (this.secrets.length >= MOST_SECURE_REQUESTS) {
            resolve(DECLINED);
            return;
          }
          const request = { id: ++this.secretId, method, params };
          const clearAlert = alertSecureRequest(credentials.origin, request);
          const onAbort = () => this.settleSecret(request, new Error("Request cancelled"));
          signal.addEventListener("abort", onAbort, { once: true });
          this.secrets.push({
            request,
            settle: (answer) => {
              signal.removeEventListener("abort", onAbort);
              clearAlert();
              if (typeof answer === "string") resolve(answer);
              else reject(answer);
            },
          });
          this.publishSecrets();
        }),
    });
    return {
      client,
      activate: () => {
        active = true;
        if (this.client === client && this.state.connection === "ready") {
          void this.refreshSessions().catch(() => {});
          void this.reopen().catch(() => {});
        }
      },
    };
  }
  private isCoveredBySnapshot(event: GatewayEvent) {
    const cutoff = event.session_id && this.snapshotCutoffs.get(event.session_id);
    if (
      !cutoff ||
      event.replay_epoch !== cutoff.epoch ||
      typeof event.seq !== "number" ||
      event.seq > cutoff.sequence
    )
      return false;
    const type = event.type as string;
    if (
      [
        "session.info",
        "session.usage",
        "approval.request",
        "approval.settled",
        "approval.cancelled",
        "clarify.request",
        "clarify.settled",
        "message.complete",
      ].includes(type)
    )
      return true;
    return !cutoff.running && (type === "message.start" || type === "message.delta");
  }
  private syncRows(
    chats: Record<string, ChatState>,
    affected: Set<string>,
    unread = new Set<string>(),
  ) {
    let changed = false;
    const rows = this.state.sessions.map((row) => {
      if (!affected.has(row.id)) return row;
      const chat = chats[row.id];
      const flags = {
        needs_attention: !!chat?.prompts.length,
        running: !!chat?.running,
        session_unavailable: !!chat?.sessionUnavailable,
        unread: !!row.unread || (row.id !== this.state.activeSessionId && unread.has(row.id)),
      };
      if (Object.entries(flags).every(([key, value]) => !!row[key] === value)) return row;
      changed = true;
      return { ...row, ...flags };
    });
    return changed ? rows : this.state.sessions;
  }
  private setChat(sessionId: string, chat: ChatState) {
    const chats = { ...this.state.chats, [sessionId]: chat };
    this.update({ chats, sessions: this.syncRows(chats, new Set([sessionId])) });
    this.scheduleCache();
  }
  private flushEvents() {
    if (this.eventTimer) clearTimeout(this.eventTimer);
    this.eventTimer = null;
    if (!this.events.length) return;
    const events = this.events.splice(0),
      chats = { ...this.state.chats },
      affected = new Set<string>(),
      unread = new Set<string>();
    let shouldPersist = false;
    for (const event of events)
      if (event.session_id) {
        affected.add(event.session_id);
        chats[event.session_id] = reduceEvent(chats[event.session_id] ?? emptyChat(), event);
        if (["message.complete", "approval.request", "clarify.request"].includes(event.type))
          unread.add(event.session_id);
        if (
          ![
            "message.delta",
            "reasoning.delta",
            "thinking.delta",
            "tool.delta",
            "subagent.progress",
          ].includes(event.type)
        )
          shouldPersist = true;
      }
    this.update({ chats, sessions: this.syncRows(chats, affected, unread) });
    if (shouldPersist) this.scheduleCache();
  }
  private resolveSessionAlias(
    alias: string,
    canonicalId: string,
    client: CanonicalClient,
    openingHistory = false,
  ) {
    this.laterTries.delete(alias);
    this.markWithoutUpdates(alias, false);
    if (alias === canonicalId) {
      const chat = this.state.chats[alias];
      if (chat?.localRecovery) this.setChat(alias, { ...chat, localRecovery: false });
      return Promise.resolve();
    }
    const epoch = this.endpointEpoch;
    return this.queueMutation(async () => {
      this.assertEndpointEpoch(epoch);
      if (this.client !== client) throw new Error("Gateway changed");
      const drafts = { ...this.state.drafts };
      if (drafts[alias] && !drafts[canonicalId]) {
        drafts[canonicalId] = drafts[alias];
        delete drafts[alias];
      }
      const source = this.state.chats[alias],
        target = this.state.chats[canonicalId] ?? source ?? emptyChat();
      const alternatives = new Set([
        ...(target.draftAlternatives ?? []),
        ...(source?.draftAlternatives ?? []),
      ]);
      if (drafts[alias]) alternatives.add(alias);
      const localMessages = [...target.localMessages];
      for (const message of source?.localMessages ?? [])
        if (!localMessages.some((x) => x.submission_id === message.submission_id))
          localMessages.push(message);
      localMessages.sort((a, b) => a.enqueue_order - b.enqueue_order);
      const authoritative = target.messages.map(asObject);
      const unmatched = localMessages.filter(
        (local) =>
          !authoritative.some(
            (row) =>
              userSubmissionId(row) === local.submission_id ||
              (row.row_id != null && local.row_ids?.includes(row.row_id)),
          ),
      );
      const chats = {
        ...this.state.chats,
        [canonicalId]: {
          ...target,
          localRecovery: false,
          localMessages: unmatched,
          draftAlternatives: [...alternatives],
          draftAttachments: mergeDraftImages(source?.draftAttachments, target.draftAttachments),
          ...(source &&
            source !== target && {
              btwReplies: joinReplies(source.btwReplies, target.btwReplies),
              deliveries: joinDeliveries(source.deliveries, target.deliveries),
              riskAlerts: joinEntries(source.riskAlerts, target.riskAlerts).slice(-20),
              reviewSummaries: joinEntries(source.reviewSummaries, target.reviewSummaries).slice(
                -10,
              ),
            }),
          importedShareIds: [
            ...new Set([...(source?.importedShareIds ?? []), ...(target.importedShareIds ?? [])]),
          ].slice(-100),
        },
      };
      delete chats[alias];
      const queuedDrafts = { ...this.state.queuedDrafts };
      if (queuedDrafts[alias]) {
        queuedDrafts[canonicalId] ??= queuedDrafts[alias];
        delete queuedDrafts[alias];
      }
      this.recent = [...new Set(this.recent.map((x) => (x === alias ? canonicalId : x)))];
      this.update({
        drafts,
        chats,
        queuedDrafts,
        outbox: this.state.outbox.map((x) =>
          x.session_id === alias ? { ...x, session_id: canonicalId } : x,
        ),
        queuedEdits: this.state.queuedEdits.map((x) =>
          x.session_id === alias ? { ...x, session_id: canonicalId } : x,
        ),
        ...(this.state.activeSessionId === alias
          ? { activeSessionId: canonicalId, historyOpenError: false }
          : {}),
      });
      if (openingHistory) await this.persistOpenedHistory();
      else await this.persist();
    });
  }
  private async persistOpenedHistory() {
    try {
      await this.checkpointWarning(
        "history",
        this.persist(),
        "Could not cache this chat on the phone.",
      );
    } catch {
      // The gateway transcript is already available in memory.
    }
  }
  private reportHistoryOpenFailure(client: CanonicalClient, sessionId: string, revision: number) {
    if (
      this.client === client &&
      this.navigationRevision === revision &&
      this.state.activeSessionId === sessionId
    )
      this.update({ historyOpenError: true });
  }
  private openHistory(client: CanonicalClient, sessionId: string) {
    const attached = client.getSession(sessionId);
    // An existing subscription can outlive the chat state that receives its snapshot.
    if (attached?.session_id && !this.state.chats[attached.session_id]?.snapshot)
      return client.refreshSession(sessionId);
    return client.openSession(sessionId);
  }
  /** Opens a chat for its updates. False when the connection failed, so the next chat would too. */
  private async reopenChat(client: CanonicalClient, sessionId: string): Promise<boolean> {
    const revision = this.navigationRevision;
    try {
      const snapshot = await this.openHistory(client, sessionId);
      if (this.client !== client) return false;
      await this.resolveSessionAlias(sessionId, snapshot.session_id, client);
      if (this.client !== client) return false;
      this.confirmTranscript(snapshot.session_id);
      void this.recoverReceipts(snapshot.session_id, client);
      return true;
    } catch (error) {
      if (this.client !== client) return false;
      if (error instanceof SessionUnavailableError) return true;
      this.reportHistoryOpenFailure(client, sessionId, revision);
      if (!(error instanceof JsonRpcGatewayError)) return false;
      // The gateway refused this chat alone; the connection still serves the rest.
      this.chatRefused(sessionId);
      return true;
    }
  }
  /** Nothing arrives for this chat now, not even a request for approval, so ask for it again. */
  private chatRefused(sessionId: string) {
    this.markWithoutUpdates(sessionId, true);
    // `drain` counts the tries of a chat with something to send, and says when it gives up.
    if (!this.laterTries.has(sessionId) || !this.hasUnsent(sessionId)) this.tryChatLater(sessionId);
  }
  private async reopen() {
    const client = this.client;
    if (!client) return;
    for (const sessionId of this.recent) {
      if (this.client !== client) return;
      if (!this.recent.includes(sessionId)) continue;
      if (
        this.state.chats[sessionId]?.localRecovery ||
        this.state.chats[sessionId]?.sessionUnavailable
      )
        continue;
      if (!(await this.reopenChat(client, sessionId))) break;
    }
    if (this.client === client) await this.drain();
  }
  private unsent = () =>
    [...this.state.outbox, ...this.state.queuedEdits].filter((item) => !item.error);
  /** Adds to the delivery history of a message, by its submission or admission ID. */
  private note(
    sessionId: string,
    messageId: string,
    step: DeliveryStep,
    more?: { detail?: string; admission_id?: unknown },
  ) {
    const chat = this.state.chats[sessionId];
    if (!chat) return;
    const noted = noteDelivery(chat, messageId, step, more);
    if (noted === chat) return;
    this.update({ chats: { ...this.state.chats, [sessionId]: noted } });
    this.scheduleCache();
  }
  private hasUnsent = (sessionId: string) =>
    this.unsent().some((item) => item.session_id === sessionId);
  private async settleMutations() {
    for (;;) {
      const barrier = this.mutations;
      await barrier;
      if (barrier === this.mutations) return;
    }
  }
  /** Stops sending these messages and edits. Their chat shows the reason and Retry. */
  private async markUnsent(
    which: (item: { session_id: string; submission_id: string }) => boolean,
    refusal: { error: string; reason?: string },
    step: DeliveryStep,
  ) {
    const failed = new Map(
      this.unsent()
        .filter(which)
        .map((item) => [item.submission_id, refusal]),
    );
    const mark = <T extends { submission_id: string }>(items: T[]) =>
      items.map((item) => ({ ...item, ...failed.get(item.submission_id) }));
    const chats = { ...this.state.chats };
    for (const { session_id, submission_id } of this.unsent()) {
      if (!failed.has(submission_id) || !chats[session_id]) continue;
      const noted = noteDelivery(chats[session_id], submission_id, step, { detail: refusal.error });
      chats[session_id] = noted;
      const delivery = noted.deliveries?.find((entry) => entry.id === submission_id);
      // Hermes can refuse the second copy after a restart without a look for the first.
      if (step === "refused" && delivery && mayHaveArrived(delivery))
        failed.set(submission_id, { error: PARTLY_REFUSED });
    }
    for (const { session_id, submission_id } of this.state.outbox) {
      if (!failed.has(submission_id)) continue;
      this.version(`outbox:${submission_id}`);
      const chat = chats[session_id] ?? emptyChat();
      chats[session_id] = {
        ...chat,
        localMessages: (chat.localMessages ?? []).map((x) =>
          x.submission_id === submission_id ? { ...x, status: "failed" } : x,
        ),
      };
    }
    for (const { submission_id } of this.state.queuedEdits)
      if (failed.has(submission_id)) this.version(`edit:${submission_id}`);
    this.update({
      chats,
      outbox: mark(this.state.outbox),
      queuedEdits: mark(this.state.queuedEdits),
    });
    await this.checkpointWarning("queue", this.persist(), "Could not save queue status.").catch(
      () => {},
    );
  }
  private markWithoutUpdates(sessionId: string, stopped: boolean) {
    const marked = this.state.chatsWithoutUpdates;
    if (marked.includes(sessionId) === stopped) return;
    this.update({
      chatsWithoutUpdates: stopped
        ? [...marked, sessionId]
        : marked.filter((marked) => marked !== sessionId),
    });
  }
  /** Plans the next try for a chat. False after the last one, until something else opens the chat. */
  private tryChatLater(sessionId: string): boolean {
    const { tries, due } = this.laterTries.get(sessionId) ?? { tries: 0, due: 0 };
    // A pass for another reason can come between two tries.
    if (Date.now() >= due) {
      if (tries === LATER_TRIES_MS.length) {
        this.laterTries.delete(sessionId);
        return false;
      }
      this.laterTries.set(sessionId, {
        tries: tries + 1,
        due: Date.now() + LATER_TRIES_MS[tries],
      });
    }
    this.waitForLaterTry();
    return true;
  }
  private waitForLaterTry() {
    if (this.laterTimer) clearTimeout(this.laterTimer);
    this.laterTimer = null;
    const now = Date.now();
    // A try that is due belongs to the pass that runs now.
    const next = Math.min(
      ...[...this.laterTries.values()].map(({ due }) => due).filter((due) => due > now),
    );
    if (Number.isFinite(next))
      this.laterTimer = setTimeout(() => void this.runLaterTries(), next - now);
  }
  /** Hermes took a message. The tries end, unless the chat was refused again meanwhile. */
  private answered(sessionId: string) {
    if (!this.state.chatsWithoutUpdates.includes(sessionId)) this.laterTries.delete(sessionId);
  }
  private async runLaterTries() {
    const client = this.client;
    if (!client || this.state.connection !== "ready") return;
    for (const [sessionId, { due }] of [...this.laterTries]) {
      // `drain` opens the chats that have something to send.
      if (due > Date.now() || this.hasUnsent(sessionId)) continue;
      const answered = await this.reopenChat(client, sessionId);
      if (this.client !== client || this.state.connection !== "ready") return;
      if (!answered) this.tryChatLater(sessionId);
    }
    await this.drain();
    if (this.client === client) this.waitForLaterTry();
  }
  /** What the owner asks for does not wait for the next try. */
  private sendNow(sessionId: string) {
    this.laterTries.delete(sessionId);
    void this.drain();
  }
  private async drain() {
    const client = this.client,
      epoch = this.endpointEpoch;
    if (this.draining && this.drainEpoch === epoch) {
      this.drainRequested = true;
      return;
    }
    if (!client || this.state.connection !== "ready") return;
    this.draining = true;
    this.drainEpoch = epoch;
    this.drainRequested = false;
    // The gateway would not open these chats or did not answer for them. What they send waits for
    // their next try and must not hold up other chats.
    const waits = (sessionId: string) => (this.laterTries.get(sessionId)?.due ?? 0) > Date.now();
    try {
      while (
        this.client === client &&
        this.endpointEpoch === epoch &&
        this.state.connection === "ready"
      ) {
        await this.settleMutations();
        const pick = () =>
          [
            ...this.state.outbox
              .filter((x) => !x.error && !waits(x.session_id))
              .map((item) => ({ kind: "submit" as const, item })),
            ...this.state.queuedEdits
              .filter((x) => !x.error && !waits(x.session_id))
              .map((item) => ({ kind: "edit" as const, item })),
          ].sort((a, b) => a.item.enqueue_order - b.item.enqueue_order)[0];
        if (this.client !== client || this.endpointEpoch !== epoch) return;
        const selected = pick();
        if (!selected) break;
        try {
          const revision = this.navigationRevision;
          const snapshot = await client
            .openSession(selected.item.session_id)
            .catch((error: unknown) => {
              if (error instanceof JsonRpcGatewayError) return null;
              throw error;
            });
          if (this.client !== client || this.endpointEpoch !== epoch) return;
          if (!snapshot) {
            const { session_id } = selected.item;
            this.reportHistoryOpenFailure(client, session_id, revision);
            this.markWithoutUpdates(session_id, true);
            if (!this.tryChatLater(session_id))
              await this.markUnsent(
                (item) => item.session_id === session_id,
                { error: "Hermes could not open this chat." },
                "held",
              );
            continue;
          }
          if (snapshot.session_id !== selected.item.session_id) {
            await this.resolveSessionAlias(selected.item.session_id, snapshot.session_id, client);
            continue;
          }
          await this.settleMutations();
          if (this.client !== client || this.endpointEpoch !== epoch) return;
          const current = pick();
          if (!current || current.kind !== selected.kind || current.item !== selected.item)
            continue;
          if (current.kind === "submit") {
            const { session_id, submission_id, text, attachments } = current.item;
            await client.submit({
              session_id,
              submission_id,
              text,
              ...(attachments ? { attachments } : {}),
            });
            this.answered(session_id);
          } else {
            const { session_id, submission_id, admission_id, text, attachments } = current.item;
            // Saved before it leaves, as a message is.
            this.note(session_id, submission_id, "sent");
            await this.persist();
            if (this.client !== client || this.endpointEpoch !== epoch) return;
            if (!this.state.queuedEdits.includes(current.item)) continue;
            const receipt = await client.request("prompt.replace_queued", {
              session_id,
              submission_id,
              admission_id,
              text,
              ...(attachments ? { attachments } : {}),
            });
            if (this.client !== client || this.endpointEpoch !== epoch) return;
            this.answered(session_id);
            const key = `edit:${submission_id}`,
              version = this.version(key);
            const chat = this.state.chats[session_id];
            this.update({
              queuedEdits: this.state.queuedEdits.filter((x) => x.submission_id !== submission_id),
              ...(chat
                ? {
                    chats: {
                      ...this.state.chats,
                      [session_id]: noteDelivery(
                        noteDelivery(
                          withAcceptedEdit(chat, current.item, receipt),
                          admission_id,
                          "withdrawn",
                          { detail: "Your edit took its place." },
                        ),
                        submission_id,
                        "confirmed",
                        { admission_id: asObject(receipt).admission_id },
                      ),
                    },
                  }
                : {}),
            });
            try {
              await this.persist();
            } catch (error) {
              if (this.operationVersions.get(key) === version) {
                this.update({ queuedEdits: restorePosition(this.state.queuedEdits, current.item) });
                try {
                  await this.persist();
                } catch {}
              }
              throw error;
            }
          }
        } catch (error) {
          if (
            error instanceof SessionUnavailableError &&
            this.client === client &&
            this.endpointEpoch === epoch
          )
            continue;
          if (!(error instanceof JsonRpcGatewayError)) {
            // The next connection sends what this one could not.
            if (this.client !== client || this.endpointEpoch !== epoch) return;
            if (this.state.connection !== "ready") return;
            // No answer, or the phone could not save. The message can have been discarded meanwhile.
            const { session_id, submission_id } = selected.item;
            if (
              this.unsent().some((item) => item.submission_id === submission_id) &&
              !this.tryChatLater(session_id)
            ) {
              await this.markUnsent(
                (item) => item.submission_id === submission_id,
                {
                  error:
                    "The gateway did not confirm it, so it may have arrived. Retry does not send it twice.",
                },
                "unanswered",
              );
              await this.markUnsent(
                (item) => item.session_id === session_id,
                { error: "The message before it was not confirmed, so this one was not sent." },
                "held",
              );
            }
            continue;
          }
          await this.settleMutations();
          if (this.client !== client || this.endpointEpoch !== epoch) return;
          const current = pick();
          if (!current || current.kind !== selected.kind || current.item !== selected.item)
            continue;
          await this.markUnsent(
            (item) => item.submission_id === selected.item.submission_id,
            selected.kind === "submit"
              ? { error: "The gateway rejected this message. Copy it to the draft or discard it." }
              : queuedEditRefusal(error),
            "refused",
          );
        }
      }
    } finally {
      if (this.drainEpoch === epoch) {
        this.draining = false;
        if (this.drainRequested) void this.drain();
      }
    }
  }
  private confirmTranscript(sessionId: string) {
    const chat = this.state.chats[sessionId];
    const read = this.transcriptReads.get(sessionId);
    if (
      this.state.activeSessionId === sessionId &&
      this.state.connection === "ready" &&
      chat?.snapshot &&
      chat.cursor === undefined &&
      read?.navigation !== this.navigationRevision
    ) {
      if (chat.snapshot.message_count === 0 && chat.messages.length === 0) {
        this.setChat(sessionId, {
          ...chat,
          cursor: null,
          transcriptIncomplete: false,
          transcriptSyncError: null,
        });
        return;
      }
      void this.refreshTranscript(sessionId, this.navigationRevision).catch(() => {});
    }
  }
  /** Removes a turn that was taken back here or on another device, and reads the end of the chat. */
  private turnTakenBack(sessionId: string, receipt: unknown) {
    const { rewound_count, target_message } = asObject(receipt);
    if (!(rewound_count > 0)) return;
    this.flushEvents();
    const chat = this.state.chats[sessionId];
    if (!chat) return;
    const { id } = asObject(target_message);
    const kept = withoutTurn(chat, id);
    if (kept !== chat) this.setChat(sessionId, kept);
    const isEarlier = (row: unknown) => asObject(row).row_id < id;
    // Also ends a read that began before, which would bring the turn back.
    if (kept.messages !== chat.messages) void this.refreshTranscript(sessionId).catch(() => {});
    // The turn can begin before the messages on the phone, or its own message has no row here yet.
    else if (kept !== chat || !chat.messages.every(isEarlier))
      void this.client?.refreshSession(sessionId).catch(() => {});
  }
  private requestTranscript(client: CanonicalClient, sessionId: string, cursor?: string) {
    return client.request<TranscriptPage>("session.transcript", {
      session_id: sessionId,
      order: "latest",
      limit: 50,
      ...(cursor === undefined ? {} : { cursor }),
    });
  }
  private async refreshTranscript(sessionId: string, navigation?: number, rethrow = false) {
    const client = this.requireClient();
    const version = this.transcriptVersions.get(sessionId);
    const connection = this.transcriptConnectionRevision;
    const before = this.state.chats[sessionId] ?? emptyChat();
    const initial = before.cursor === undefined;
    const active = this.state.activeSessionId === sessionId;
    const confirmAvailability = !initial || active;
    if (active) navigation ??= this.navigationRevision;
    const read = { navigation };
    this.transcriptReads.set(sessionId, read);
    const currentRead = () =>
      this.client === client &&
      this.transcriptConnectionRevision === connection &&
      this.transcriptVersions.get(sessionId) === version &&
      this.transcriptReads.get(sessionId) === read &&
      (navigation === undefined || navigation === this.navigationRevision);

    let oldestConfirmedCursor: string | null | undefined = before.cursor;
    const recordIncomplete = (message: string) => {
      if (!currentRead()) return;
      this.flushEvents();
      if (!currentRead()) return;
      const chat = this.state.chats[sessionId] ?? emptyChat();
      this.setChat(sessionId, {
        ...chat,
        cursor:
          confirmAvailability && oldestConfirmedCursor !== undefined
            ? oldestConfirmedCursor
            : chat.cursor,
        transcriptIncomplete: true,
        transcriptSyncError: message,
        liveText: chat.running ? chat.liveText : "",
      });
    };

    try {
      const previousKeys = new Set(before.messages.map(historyRowKey));
      previousKeys.delete(undefined);
      const boundary = previousKeys.values().next().value;
      let cursor: string | undefined;
      const pages: unknown[][] = [];
      const seenKeys = new Set<string>();
      const readCursors = new Set<string>();
      let pageCount = 0;
      let fetchedRowCount = 0;
      const startedAt = Date.now();

      for (;;) {
        const page = await this.requestTranscript(client, sessionId, cursor);
        if (!currentRead()) return;
        if (!isValidTranscriptPage(page)) {
          const message = "Received a malformed transcript page.";
          recordIncomplete(message);
          if (rethrow) throw new Error(message);
          return;
        }

        pageCount++;
        fetchedRowCount += page.rows.length;
        const reset = cursor !== undefined && page.reset === true;
        if (reset) {
          pages.length = 0;
          seenKeys.clear();
          pages.push(page.rows);
          for (const row of page.rows) {
            const key = historyRowKey(row);
            if (key !== undefined) seenKeys.add(key);
          }
        } else {
          const filtered = page.rows.filter((row) => {
            const key = historyRowKey(row);
            return key === undefined || !seenKeys.has(key);
          });
          for (const row of page.rows) {
            const key = historyRowKey(row);
            if (key !== undefined) seenKeys.add(key);
          }
          pages.unshift(filtered);
        }

        // Resume can already include several pages. Find its oldest displayed row before
        // exposing a cursor. A live refresh only needs to reconnect to the existing tail.
        const reachedHistory = initial
          ? boundary === undefined || page.rows.some((row) => historyRowKey(row) === boundary)
          : page.rows.some((row) => previousKeys.has(historyRowKey(row)));

        if (reset || reachedHistory || page.next_cursor == null) {
          this.flushEvents();
          if (!currentRead()) return;
          const chat = this.state.chats[sessionId] ?? emptyChat();
          const rows = pages.length === 1 ? pages[0] : pages.flat();
          const incoming = new Set(rows.map(historyRowKey));
          incoming.delete(undefined);
          const overlap = chat.messages.findIndex((row) => incoming.has(historyRowKey(row)));
          const hasExistingRows = previousKeys.size > 0;

          if (!reset && !reachedHistory && hasExistingRows && overlap < 0) {
            const message = "Could not confirm full transcript history.";
            this.setChat(sessionId, {
              ...chat,
              cursor: confirmAvailability ? (page.next_cursor ?? chat.cursor ?? null) : chat.cursor,
              transcriptIncomplete: true,
              transcriptSyncError: message,
              liveText: chat.running ? chat.liveText : "",
            });
            if (rethrow) throw new Error(message);
            return;
          }

          const keepBoundary =
            !reset &&
            overlap >= 0 &&
            ((!initial && reachedHistory) || (!reachedHistory && hasExistingRows));
          let mergedRows = rows;
          if (keepBoundary) {
            const anchor = historyRowKey(chat.messages[overlap]);
            const tail = rows.findIndex((row) => historyRowKey(row) === anchor);
            mergedRows = [...chat.messages.slice(0, overlap), ...rows.slice(tail)];
          } else {
            this.transcriptVersions.set(sessionId, (version ?? 0) + 1);
          }

          // Keep the rendered resume projection for matching rows. Paging may omit inline
          // images or return a shortened version of a large row.
          const displayed = new Map(chat.messages.map((row) => [historyRowKey(row), row]));
          displayed.delete(undefined);
          mergedRows = mergedRows.map((row) => {
            const existing = displayed.get(historyRowKey(row));
            if (!existing) return row;
            if (asObject(row).truncated) return existing;
            // Only a snapshot says this.
            if (asObject(existing).archived) row = { ...asObject(row), archived: true };
            if (
              initial &&
              !reset &&
              (Array.isArray(asObject(existing).content) ||
                Object.keys(asObject(existing)).length >= Object.keys(asObject(row)).length)
            )
              return existing;
            return row;
          });

          const incompleteOverlap = !reset && !reachedHistory && hasExistingRows;
          const confirmedToEnd = reachedHistory && page.next_cursor == null;
          const preserveExistingCursor =
            (!initial && !rethrow && !reset && reachedHistory && overlap >= 0) ||
            !confirmAvailability;
          const nextIncomplete = incompleteOverlap
            ? true
            : confirmedToEnd || !keepBoundary || rethrow
              ? false
              : Boolean(chat.transcriptIncomplete);
          const nextSyncError = incompleteOverlap
            ? "Could not confirm full transcript history."
            : confirmedToEnd || !keepBoundary || rethrow
              ? null
              : (chat.transcriptSyncError ?? null);

          this.setChat(sessionId, {
            ...chat,
            messages: mergedRows,
            cursor: preserveExistingCursor ? chat.cursor : (page.next_cursor ?? null),
            transcriptIncomplete: nextIncomplete,
            transcriptSyncError: nextSyncError,
            localMessages: chat.localMessages.filter(
              (local) =>
                !local.row_ids?.some((id) => incoming.has(`row:${id}`)) &&
                !mergedRows.some((row) => userSubmissionId(row) === local.submission_id),
            ),
            liveText: chat.running ? chat.liveText : "",
          });
          return;
        }

        if (readCursors.has(page.next_cursor)) {
          const message = "Transcript history stalled on a repeated cursor.";
          recordIncomplete(message);
          if (rethrow) throw new Error(message);
          return;
        }
        readCursors.add(page.next_cursor);
        oldestConfirmedCursor = page.next_cursor;
        cursor = page.next_cursor;

        if (
          pageCount >= MAX_AUTO_CONFIRM_PAGES ||
          fetchedRowCount >= MAX_AUTO_CONFIRM_ROWS ||
          Date.now() - startedAt >= MAX_AUTO_CONFIRM_MS
        ) {
          recordIncomplete(
            "History confirmation stopped at the automatic sync budget. Load earlier to continue.",
          );
          return;
        }
      }
    } catch (error) {
      if (!currentRead()) return;
      recordIncomplete(describeError(error, "Could not confirm transcript history."));
      if (rethrow) throw error;
    } finally {
      if (this.transcriptReads.get(sessionId) === read) this.transcriptReads.delete(sessionId);
    }
  }
  private async recoverReceipts(sessionId: string, client: CanonicalClient) {
    for (const local of this.state.chats[sessionId]?.localMessages ?? []) {
      if (local.status !== "accepted" || !local.admission_id) continue;
      try {
        const receipt = await client.request<{ status?: string }>("prompt.receipt", {
          session_id: sessionId,
          admission_id: local.admission_id,
          include_result: true,
        });
        if (this.client !== client) return;
        if (receipt.status === "terminal") {
          const chat = this.state.chats[sessionId] ?? emptyChat();
          const { step, detail } = receiptStep(receipt);
          this.setChat(
            sessionId,
            noteDelivery(
              {
                ...chat,
                localMessages: chat.localMessages.map((x) =>
                  x.submission_id === local.submission_id ? { ...x, status: "completed" } : x,
                ),
              },
              local.submission_id,
              step,
              { detail },
            ),
          );
        }
      } catch {
        /* Keep the accepted copy when receipt evidence is unavailable. */
      }
    }
  }
  goHome = () => {
    this.navigationRevision++;
    this.update({ activeSessionId: null, historyOpenError: false, ...this.leaveUnstarted() });
  };
  /** Chats that failed to start stay on Home while they hold text or images. */
  private leaveUnstarted() {
    return withoutEmptyUnstarted(this.state, (id) => this.pendingCreates.has(id));
  }
  /** Show a chat that the gateway has not created: still starting, failed or interrupted. */
  openUnstartedChat = (provisionalId: string) => {
    const promoted = this.promotedCreates.get(provisionalId);
    if (promoted) return this.openSession(promoted);
    if (!isProvisionalSessionId(provisionalId) || !this.state.chats[provisionalId])
      return Promise.reject(new Error("This chat is no longer available."));
    this.flushEvents();
    this.navigationRevision++;
    this.update({ activeSessionId: provisionalId, historyOpenError: false });
    return Promise.resolve(provisionalId);
  };
  /** Remove a chat that did not start, with its draft. */
  discardUnstartedChat = async (provisionalId: string) => {
    if (!isProvisionalSessionId(provisionalId) || this.pendingCreates.has(provisionalId)) return;
    const chats = { ...this.state.chats };
    const drafts = { ...this.state.drafts };
    delete chats[provisionalId];
    delete drafts[provisionalId];
    const active = this.state.activeSessionId === provisionalId;
    if (active) this.navigationRevision++;
    this.update({ chats, drafts, ...(active ? { activeSessionId: null } : {}) });
    // Text is saved in two rows. Rewrite both, so that none of it stays on the phone.
    await this.checkpointWarning(
      "draft",
      Promise.all([this.persist(), this.persistDrafts()]).then(() => {}),
      "Could not remove the saved draft.",
    );
  };
  /** Returns false when the list changed here meanwhile, which makes the answer old. */
  private loadSessions = async (client: CanonicalClient, epoch: number): Promise<boolean> => {
    const revision = this.inventoryRevision;
    const [live, stored] = await Promise.all([
      client.request<{ sessions: SessionRow[] }>("session.list", {
        scope: "live",
        limit: 200,
        picker: true,
      }),
      client.request<StoredPage>("session.list", {
        scope: "stored",
        limit: 200,
        picker: true,
      }),
    ]);
    this.assertEndpointEpoch(epoch);
    if (this.inventoryRevision !== revision) return false;
    const answered = mergeSessions(live.sessions, stored.sessions);
    if (!stored.next_cursor) this.pastFirstPage = false;
    const later = this.pastFirstPage ? this.laterRows(answered) : [];
    this.firstPage = new Set(answered.map((row) => row.id));
    const before = new Map(this.state.sessions.map((row) => [row.id, row]));
    const listed = [...answered, ...later].map((row) => {
      const pin = this.pinStates.get(row.id);
      if (pin) return { ...row, pinned: pin.desired };
      const old = before.get(row.id);
      return row.pinned == null && old?.pinned != null ? { ...row, pinned: old.pinned } : row;
    });
    const recovered = listed.filter((row) => this.state.chats[row.id]?.localRecovery);
    const chats = { ...this.state.chats };
    for (const { id } of recovered) chats[id] = { ...chats[id], localRecovery: false };
    this.update({
      chats,
      sessionList: "loaded",
      ...(this.pastFirstPage
        ? {}
        : {
            sessionCursor: stored.next_cursor || null,
            // Older gateways do not send pages, so a full list may leave chats out.
            historyTruncated:
              !!stored.next_cursor ||
              (stored.next_cursor === undefined && stored.sessions.length >= 200),
          }),
      sessions: sortSessionRows([
        ...listed.map((row) => ({
          ...row,
          unread: !!before.get(row.id)?.unread,
          needs_attention: !!this.state.chats[row.id]?.prompts.length,
        })),
        ...this.state.sessions.filter(
          (row) =>
            this.state.chats[row.id]?.sessionUnavailable &&
            !live.sessions.some((x) => (x.id || x.session_id || x.resolved_id) === row.id) &&
            !stored.sessions.some((x) => (x.id || x.session_id || x.resolved_id) === row.id),
        ),
      ]),
    });
    await (recovered.length ? this.persist() : this.persistList());
    return true;
  };
  /**
   * Chats after the first page. One that left that page while it is newer than the rest of it is gone;
   * an older one was moved to the next page by newer chats.
   */
  private laterRows(firstPage: SessionRow[]) {
    const present = new Set(firstPage.map((row) => row.id));
    const oldest = Math.min(
      ...firstPage
        .filter((row) => !row.is_live && !row.pinned && time(row.last_active_at))
        .map((row) => time(row.last_active_at)),
    );
    return this.state.sessions
      .filter(
        (row) =>
          !present.has(row.id) &&
          !this.state.chats[row.id]?.sessionUnavailable &&
          !(this.firstPage.has(row.id) && time(row.last_active_at) > oldest),
      )
      .map((row) => ({ ...row, is_live: false, running: false }));
  }
  /** Adds the next page of stored chats to the list. */
  loadMoreSessions = (): Promise<void> => {
    if (this.pageFlight) return this.pageFlight;
    const cursor = this.state.sessionCursor;
    if (!cursor) return Promise.resolve();
    const client = this.requireClient(),
      epoch = this.endpointEpoch;
    const flight = (async () => {
      let page: StoredPage, revision: number;
      do {
        // A chat that was deleted or pinned meanwhile makes this answer old.
        revision = this.inventoryRevision;
        page = await client.request<StoredPage>("session.list", {
          scope: "stored",
          limit: 200,
          picker: true,
          cursor,
        });
        this.assertEndpointEpoch(epoch);
        if (this.state.sessionCursor !== cursor) return;
      } while (revision !== this.inventoryRevision);
      const known = new Set(this.state.sessions.map((row) => row.id));
      const added = this.withKnownPins(mergeSessions([], page.sessions)).filter(
        (row) => !known.has(row.id),
      );
      const next = page.next_cursor && page.next_cursor !== cursor ? page.next_cursor : null;
      this.pastFirstPage = true;
      this.update({
        sessions: sortSessionRows([...this.state.sessions, ...added]),
        sessionCursor: next,
        historyTruncated: !!next,
      });
      await this.persistList();
    })().finally(() => {
      if (this.pageFlight === flight) this.pageFlight = null;
    });
    this.pageFlight = flight;
    return flight;
  };
  /** Reads the list from its start, without the later pages. */
  reloadSessions = () => {
    this.pastFirstPage = false;
    return this.refreshSessions();
  };
  /** The gateway announces every change of a chat, so read the list at most once in two seconds. */
  private refreshSessionsSoon(client: CanonicalClient) {
    if (this.listTimer) return;
    // The phone's clock can be set back.
    const wait = Math.min(2_000, this.listRefreshedAt + 2_000 - Date.now());
    const refresh = () => {
      this.listTimer = null;
      if (this.client !== client) return;
      this.listRefreshedAt = Date.now();
      void this.refreshSessions().catch(() => {});
    };
    if (wait > 0) this.listTimer = setTimeout(refresh, wait);
    else refresh();
  }
  refreshSessions = (): Promise<void> => {
    const client = this.requireClient(),
      epoch = this.endpointEpoch;
    if (this.inventoryFlight?.client === client && this.inventoryFlight.epoch === epoch) {
      this.inventoryFlight.again = true;
      return this.inventoryFlight.promise;
    }
    const flight = { client, epoch, again: false, promise: Promise.resolve() };
    this.inventoryFlight = flight;
    if (this.state.sessionList === "failed") this.update({ sessionList: undefined });
    flight.promise = (async () => {
      do {
        flight.again = false;
        if (!(await this.loadSessions(client, epoch))) flight.again = true;
        this.assertEndpointEpoch(epoch);
      } while (flight.again);
    })()
      .catch((error) => {
        if (this.endpointEpoch === epoch && this.state.sessionList !== "loaded")
          this.update({ sessionList: "failed" });
        throw error;
      })
      .finally(() => {
        if (this.inventoryFlight === flight) this.inventoryFlight = null;
      });
    return flight.promise;
  };
  /** The last tests or other checks in the project of a chat. Null when its folder is not known. */
  lastCheck = async (sessionId: string): Promise<VerificationStatusInfo | null> => {
    const cwd = this.state.sessions.find(({ id }) => id === sessionId)?.cwd?.trim();
    // Without a folder, Hermes answers for the one that it runs in itself.
    if (!cwd) return null;
    const session_id = this.client?.getSession(sessionId)?.session_id ?? sessionId;
    const { verification } = await this.request<{ verification: VerificationStatusInfo }>(
      "verification.status",
      { session_id, cwd },
    );
    return verification;
  };
  /** Whether the gateway sends this connection the chat's live events. */
  isWatching = (sessionId: string) => !!this.client?.getSession(sessionId);
  /**
   * Running chats that send this connection no live events, from one request. Their rows are brought
   * up to date, because no event says that such a chat started or finished.
   */
  listUnwatchedRunning = async (): Promise<SessionRow[]> => {
    const client = this.requireClient(),
      epoch = this.endpointEpoch;
    const { sessions } = await client.request<{ sessions: SessionRow[] }>("session.list", {
      scope: "live",
      limit: 200,
      picker: true,
    });
    this.assertEndpointEpoch(epoch);
    const live = new Map(mergeSessions(sessions, []).map((row) => [row.id, row]));
    const rows = this.state.sessions.map((row) => {
      const running = !!live.get(row.id)?.running;
      return this.isWatching(row.id) || !!row.running === running ? row : { ...row, running };
    });
    if (rows.some((row, i) => row !== this.state.sessions[i])) this.update({ sessions: rows });
    return [...live.values()].filter((row) => row.running && !this.isWatching(row.id));
  };
  private withKnownPins(rows: SessionRow[], changed = false) {
    return rows.map((row) => {
      const known = this.state.sessions.find((item) => item.id === row.id);
      const pinned =
        this.pinStates.get(row.id)?.desired ??
        (changed ? (known?.pinned ?? row.pinned) : (row.pinned ?? known?.pinned));
      return pinned == null ? row : { ...row, pinned };
    });
  }
  private async lookUp(params: Record<string, unknown>) {
    const revision = this.inventoryRevision;
    const result = await this.request<StoredPage>("session.list", params);
    const rows = sortSessionRows(
      this.withKnownPins(mergeSessions([], result.sessions), revision !== this.inventoryRevision),
    );
    return { rows, more: !!result.next_cursor };
  }
  findByTitle = async (title: string) => (await this.lookUp({ title })).rows;
  /** Searches all stored chats. Only gateways that send the list in pages know this request. */
  searchSessions = (query: string) =>
    this.lookUp({ scope: "stored", query, limit: SEARCH_LIMIT, picker: true });
  openLocalRecovery = async (sessionId: string, expectedEpoch: number) => {
    this.assertEndpointEpoch(expectedEpoch);
    if (this.state.sessions.some((row) => row.id === sessionId)) return this.openSession(sessionId);
    if (Object.values(this.state.chats).some((chat) => chat.draftAlternatives?.includes(sessionId)))
      throw new Error("This draft moved to another chat.");
    const chat = this.state.chats[sessionId] ?? emptyChat();
    if (
      !(this.state.drafts[sessionId] ?? "").trim() &&
      !chat.draftAttachments?.length &&
      !chat.prompts.length &&
      !chat.pending.some((item) => asObject(item).status === "unknown") &&
      !chat.localMessages.some((item) => item.status === "failed") &&
      !this.state.outbox.some((item) => item.session_id === sessionId) &&
      !this.state.queuedEdits.some((item) => item.session_id === sessionId)
    )
      throw new Error("This local work is no longer available.");
    this.setChat(sessionId, { ...chat, localRecovery: true });
    return this.openSession(sessionId);
  };
  openKnownSession = async (sessionId: string, expectedEpoch: number) => {
    this.assertEndpointEpoch(expectedEpoch);
    const chat = this.state.chats[sessionId];
    if (chat?.localRecovery) this.setChat(sessionId, { ...chat, localRecovery: false });
    return this.openSession(sessionId);
  };
  openSession = async (
    sessionId: string,
    control?: { valid?: () => boolean; onActivated?: (revision: number) => void },
  ) => {
    if (control?.valid && !control.valid()) throw new Error("Navigation cancelled");
    const openTimer = conversationDiagnostics.startTimer();
    this.flushEvents();
    const epoch = this.endpointEpoch;
    const revision = ++this.navigationRevision;
    control?.onActivated?.(revision);
    this.update({
      ...this.leaveUnstarted(),
      activeSessionId: sessionId,
      historyOpenError: false,
      sessions: this.state.sessions.map((row) =>
        row.id === sessionId ? { ...row, unread: false } : row,
      ),
    });
    if (!this.state.chats[sessionId]?.sessionUnavailable)
      this.recent = [sessionId, ...this.recent.filter((x) => x !== sessionId)];
    this.detachIdleChats(sessionId);
    if (
      this.state.connection !== "ready" ||
      this.state.chats[sessionId]?.sessionUnavailable ||
      this.state.chats[sessionId]?.localRecovery
    ) {
      await this.persistOpenedHistory();
      this.assertEndpointEpoch(epoch);
      return sessionId;
    }
    const client = this.requireClient();
    try {
      const snapshot = await this.openHistory(client, sessionId);
      if (this.client !== client) return;
      await this.resolveSessionAlias(sessionId, snapshot.session_id, client, true);
      if (this.client !== client) return;
      this.confirmTranscript(snapshot.session_id);
      void this.recoverReceipts(snapshot.session_id, client);
      conversationDiagnostics.sample("session_open_ms", openTimer);
      if (sessionId === snapshot.session_id) await this.persistOpenedHistory();
      if (this.client !== client) return;
      // Messages wait here when an earlier attempt to open this chat was refused.
      this.sendNow(snapshot.session_id);
      return snapshot.session_id;
    } catch (error) {
      this.reportHistoryOpenFailure(client, sessionId, revision);
      throw error;
    }
  };
  private upsertCreatedSessionRow(
    sessionId: string,
    snapshot: { info?: Record<string, unknown> | null; message_count?: number } | null | undefined,
    options: Record<string, unknown> = {},
  ): SessionRow[] {
    if (this.state.sessions.some((row) => row.id === sessionId)) return this.state.sessions;
    const info = asObject(snapshot?.info);
    const model =
      typeof info.model === "string"
        ? info.model
        : typeof options.model === "string"
          ? options.model
          : null;
    const cwd =
      typeof info.cwd === "string"
        ? info.cwd
        : typeof options.cwd === "string"
          ? options.cwd
          : null;
    const title = typeof info.title === "string" ? info.title : "";
    const row: SessionRow = {
      id: sessionId,
      session_id: sessionId,
      title,
      source: typeof info.source === "string" ? info.source : "gui",
      model,
      cwd,
      workspace: cwd,
      running: false,
      message_count: typeof snapshot?.message_count === "number" ? snapshot.message_count : 0,
      last_active_at: Math.floor(Date.now() / 1000),
      unread: false,
      needs_attention: false,
    };
    return sortSessionRows([row, ...this.state.sessions]);
  }
  private trackRecentSession(sessionId: string) {
    this.recent = [sessionId, ...this.recent.filter((x) => x !== sessionId)];
    this.detachIdleChats(sessionId);
  }
  private detachIdleChats(openId: string) {
    while (this.recent.length > 8) {
      const index = this.recent.findLastIndex(
        (x) =>
          x !== openId &&
          !this.state.chats[x]?.running &&
          !this.state.chats[x]?.prompts.length &&
          !this.state.chats[x]?.pending.length,
      );
      if (index < 0) break;
      const [old] = this.recent.splice(index, 1);
      // It gets no updates by choice now. What it still has to send keeps its tries.
      this.markWithoutUpdates(old, false);
      if (!this.hasUnsent(old)) this.laterTries.delete(old);
      // Two IDs can turn out to be one chat, which stays open under the other.
      const owner = this.client?.getSession(old)?.session_id;
      if (owner && this.recent.some((id) => this.client?.getSession(id)?.session_id === owner))
        continue;
      void this.client?.detachSession(old).catch(() => {});
    }
    this.trimIdleChats();
  }
  private launchProvisionalCreate(
    provisionalId: string,
    options: CreateOptions,
    revision: number,
    repeated = false,
  ): Promise<string> {
    const epoch = this.endpointEpoch;
    const client = this.requireClient();
    let promise!: Promise<string>;
    promise = (async () => {
      let created = false;
      try {
        let snapshot = await client.createSession(options).catch((error: unknown) => {
          // The chat of the first try is gone, or another version of the app asked for it.
          if (!repeated || !(error instanceof JsonRpcGatewayError)) throw error;
          options = { ...options, request_id: randomUUID() };
          return client.createSession(options);
        });
        created = true;
        if (this.endpointEpoch !== epoch || this.client !== client)
          throw new Error("Endpoint changed");
        let realId = snapshot.session_id;
        if (!client.getSession(realId) || !this.state.chats[realId]?.snapshot) {
          snapshot = await this.openHistory(client, realId);
          if (this.endpointEpoch !== epoch || this.client !== client)
            throw new Error("Endpoint changed");
          realId = snapshot.session_id;
        }
        const provisionalDraft = this.state.drafts[provisionalId] ?? "";
        const provisionalAttachments = this.state.chats[provisionalId]?.draftAttachments ?? [];
        const chats = { ...this.state.chats };
        delete chats[provisionalId];
        const baseChat = chats[realId] ?? emptyChat();
        chats[realId] = {
          ...baseChat,
          draftAttachments: provisionalAttachments.length
            ? mergeDraftImages(baseChat.draftAttachments, provisionalAttachments)
            : baseChat.draftAttachments,
          cursor:
            baseChat.cursor === undefined &&
            snapshot.message_count === 0 &&
            baseChat.messages.length === 0
              ? null
              : baseChat.cursor,
        };
        const drafts = { ...this.state.drafts };
        delete drafts[provisionalId];
        if (provisionalDraft) {
          // A repeat can lead to a chat that was used meanwhile.
          drafts[realId] = [drafts[realId], provisionalDraft].filter(Boolean).join("\n\n");
          this.draftVersions.set(realId, (this.draftVersions.get(realId) ?? 0) + 1);
        }
        const sessions = this.upsertCreatedSessionRow(realId, snapshot as any, options);
        const stillViewingProvisional = this.state.activeSessionId === provisionalId;
        this.promotedCreates.set(provisionalId, realId);
        this.update({
          chats,
          drafts,
          sessions,
          ...(stillViewingProvisional ? { activeSessionId: realId, historyOpenError: false } : {}),
        });
        this.trackRecentSession(realId);
        this.confirmTranscript(realId);
        void this.persistOpenedHistory();
        return realId;
      } catch (error) {
        if (
          this.endpointEpoch === epoch &&
          (this.state.activeSessionId === provisionalId ||
            hasUnstartedWork(this.state, provisionalId))
        ) {
          const current = this.state.chats[provisionalId] ?? emptyChat();
          this.setChat(provisionalId, {
            ...current,
            creating: false,
            createError: describeError(error, "Could not start this chat."),
            // Without an answer, the gateway may have created the chat. A refusal is an answer.
            createOptions:
              error instanceof JsonRpcGatewayError && !created
                ? { ...options, request_id: undefined }
                : options,
          });
          this.scheduleCache();
        } else if (this.endpointEpoch === epoch && this.state.chats[provisionalId]) {
          const chats = { ...this.state.chats };
          const drafts = { ...this.state.drafts };
          delete chats[provisionalId];
          delete drafts[provisionalId];
          this.update({ chats, drafts });
        }
        throw error;
      } finally {
        if (this.pendingCreates.get(provisionalId)?.promise === promise)
          this.pendingCreates.delete(provisionalId);
      }
    })();
    this.pendingCreates.set(provisionalId, { promise, options, epoch, revision });
    void promise.catch(() => {});
    return promise;
  }
  beginCreateSession = (options: Record<string, unknown> = {}) => {
    this.requireClient();
    this.flushEvents();
    const provisionalId = `${PROVISIONAL_SESSION_PREFIX}${randomUUID()}`;
    const revision = ++this.navigationRevision;
    const createOptions = {
      ...(typeof options.cwd === "string" ? { cwd: options.cwd } : {}),
      ...(typeof options.model === "string" ? { model: options.model } : {}),
      ...(typeof options.provider === "string" ? { provider: options.provider } : {}),
      request_id: randomUUID(),
    };
    const { chats, drafts } = this.leaveUnstarted();
    this.update({
      activeSessionId: provisionalId,
      historyOpenError: false,
      drafts,
      chats: {
        ...chats,
        [provisionalId]: {
          ...emptyChat(),
          creating: true,
          createError: null,
          createOptions,
        },
      },
    });
    const promise = this.launchProvisionalCreate(provisionalId, createOptions, revision);
    return { provisionalId, promise };
  };
  retryCreateSession = (provisionalId: string) => {
    if (!isProvisionalSessionId(provisionalId)) return Promise.resolve(provisionalId);
    const existing = this.pendingCreates.get(provisionalId);
    if (existing) return existing.promise;
    const promoted = this.promotedCreates.get(provisionalId);
    if (promoted) return Promise.resolve(promoted);
    const chat = this.state.chats[provisionalId];
    if (!chat) return Promise.reject(new Error("This chat is no longer open."));
    const repeated = !!chat.createOptions?.request_id;
    const createOptions = {
      ...chat.createOptions,
      request_id: chat.createOptions?.request_id ?? randomUUID(),
    };
    this.setChat(provisionalId, { ...chat, creating: true, createError: null, createOptions });
    return this.launchProvisionalCreate(
      provisionalId,
      createOptions,
      this.navigationRevision,
      repeated,
    );
  };
  /** The real ID of a chat, once the gateway has created it. Starts a chat again that did not start. */
  resolvePendingCreate = (sessionId: string): Promise<string> => {
    try {
      return this.retryCreateSession(sessionId);
    } catch (error) {
      return Promise.reject(error);
    }
  };
  createSession = async (
    options: Record<string, unknown> = {},
    control?: {
      valid?: () => boolean;
      onCreated?: (id: string) => void;
      onActivated?: (revision: number) => void;
    },
  ) => {
    const epoch = this.endpointEpoch;
    const client = this.requireClient();
    if (control?.valid && !control.valid()) throw new Error("Creation cancelled");
    const snapshot = await client.createSession(options);
    this.assertEndpointEpoch(epoch);
    control?.onCreated?.(snapshot.session_id);
    if (control?.valid && !control.valid()) throw new Error("Creation cancelled after receipt");
    const resolved = await this.openSession(snapshot.session_id, {
      valid: control?.valid,
      onActivated: control?.onActivated,
    });
    const finalId = resolved ?? snapshot.session_id;
    const sessions = this.upsertCreatedSessionRow(finalId, snapshot as any, options);
    if (sessions !== this.state.sessions) this.update({ sessions });
    void this.refreshSessions().catch(() => {});
    return finalId;
  };
  /** The ID that a chat has now. A new chat gets its real ID when the gateway creates it. */
  currentSessionId = (sessionId: string): string =>
    this.promotedCreates.get(sessionId) ?? sessionId;
  /**
   * The ID that owns a draft now, or null if its chat was discarded. A last keystroke or image can
   * arrive for the temporary ID after the chat was created.
   */
  private draftOwner(id: string): string | null {
    const sessionId = this.currentSessionId(id);
    return isProvisionalSessionId(sessionId) && !this.state.chats[sessionId] ? null : sessionId;
  }
  setDraft = (id: string, text: string) => {
    const sessionId = this.draftOwner(id);
    if (sessionId === null) return;
    if (this.state.drafts[sessionId] === text) return;
    // The first text of a chat that has not started also saves its model and workspace.
    const full =
      isProvisionalSessionId(sessionId) &&
      !(this.savedUnstarted.has(sessionId) && hasUnstartedWork(this.state, sessionId));
    this.draftVersions.set(sessionId, (this.draftVersions.get(sessionId) ?? 0) + 1);
    this.update({ drafts: { ...this.state.drafts, [sessionId]: text } });
    if (!full) return this.saveDrafts();
    this.savedUnstarted.add(sessionId);
    void this.checkpointWarning("draft", this.persist(), "Could not save your draft.").catch(() => {
      this.savedUnstarted.delete(sessionId);
    });
  };
  setDraftAttachments = (
    id: string,
    value: DraftImages | ((current: DraftImages) => DraftImages),
  ) => {
    const sessionId = this.draftOwner(id);
    if (sessionId === null) return Promise.resolve();
    const previous = this.state.chats[sessionId]?.draftAttachments ?? [];
    const attachments = typeof value === "function" ? value(previous) : value;
    if (attachments.length > 10 && attachments.length >= previous.length)
      throw new Error("A prompt can include up to 10 images. Remove images before sending.");
    this.version(`attachments:${sessionId}`);
    const chat = this.state.chats[sessionId] ?? emptyChat();
    this.setChat(sessionId, { ...chat, draftAttachments: attachments });
    return this.checkpointWarning(
      "images",
      this.persist(),
      "Could not save draft images. Keep the app open and try again.",
    );
  };
  importSharedDraft = (
    sessionId: string,
    shareId: string,
    text: string,
    images: NonNullable<ChatState["draftAttachments"]>,
    valid?: () => boolean,
    source: "share" | "transcript" = "share",
  ) =>
    this.queueForEndpoint(async () => {
      if (valid && !valid()) throw new Error("Share preparation was cancelled.");
      if (!/^[a-f0-9-]{36}$/i.test(shareId) || text.length > MAX_SHARED_TEXT)
        throw new Error("This share is invalid or too large.");
      const prior = Object.entries(this.state.chats).find(([, chat]) =>
        chat.importedShareIds?.includes(shareId),
      );
      if (prior) {
        if (prior[0] !== sessionId)
          throw new Error("This share was already added to another chat.");
        await this.persist();
        return;
      }
      const chat = this.state.chats[sessionId] ?? emptyChat();
      if (chat.sessionUnavailable || chat.localRecovery)
        throw new Error("This chat is unavailable.");
      const attachments = [...(chat.draftAttachments ?? []), ...images];
      if (attachments.length > 10)
        throw new Error("This draft already has images. A prompt can include up to 10.");
      const existing = this.state.drafts[sessionId] ?? "";
      const combined = text.trim() ? `${existing}${existing ? "\n\n" : ""}${text}` : existing;
      this.draftVersions.set(sessionId, (this.draftVersions.get(sessionId) ?? 0) + 1);
      this.version(`attachments:${sessionId}`);
      this.update({
        drafts: { ...this.state.drafts, [sessionId]: combined },
        chats: {
          ...this.state.chats,
          [sessionId]: {
            ...chat,
            draftAttachments: attachments,
            importedShareIds: [...(chat.importedShareIds ?? []), shareId].slice(-100),
          },
        },
      });
      // Keep the in-memory draft and source inbox on failure. Retrying the same share checkpoints
      // the current draft without appending it twice; no prompt is submitted by importing.
      try {
        await this.persist();
      } catch (error) {
        this.update({
          error:
            source === "transcript"
              ? "Could not save the transcript draft. Retry while it remains open."
              : "Could not save the shared draft. The original share is still in your inbox.",
        });
        throw error;
      }
    });
  swapAliasDraft = (sessionId: string, aliasId: string) => {
    const chat = this.state.chats[sessionId];
    if (!chat?.draftAlternatives?.includes(aliasId)) return;
    const drafts = {
      ...this.state.drafts,
      [sessionId]: this.state.drafts[aliasId] ?? "",
      [aliasId]: this.state.drafts[sessionId] ?? "",
    };
    this.draftVersions.set(sessionId, (this.draftVersions.get(sessionId) ?? 0) + 1);
    this.draftVersions.set(aliasId, (this.draftVersions.get(aliasId) ?? 0) + 1);
    const alternatives = drafts[aliasId]
      ? chat.draftAlternatives
      : chat.draftAlternatives.filter((x) => x !== aliasId);
    this.update({
      drafts,
      chats: { ...this.state.chats, [sessionId]: { ...chat, draftAlternatives: alternatives } },
    });
    void this.persist().catch(() => this.update({ error: "Could not save recovered draft." }));
  };
  replaceDraftIfUnchanged = (sessionId: string, captured: string, replacement: string) => {
    if ((this.state.drafts[sessionId] ?? "") === captured) this.setDraft(sessionId, replacement);
  };
  send = (
    sessionId: string,
    text = this.state.drafts[sessionId] ?? "",
    attachments?: Array<{ path: string; mime: string }>,
    options?: {
      preserveDraft?: boolean;
      consumeAttachments?: boolean;
      valid?: () => boolean;
      /** A caller-owned diagnostic trace (voice) to mark submit_sent and first_delta on. */
      diagnosticTrace?: number | null;
      captured?: CapturedDraft;
    },
  ) => {
    const release = options?.captured
      ? this.beginDraftOperation(sessionId, options.captured, "send")
      : undefined;
    return this.queueForEndpoint(() => {
      if (options?.valid && !options.valid()) throw new Error("Voice session ended");
      return this.sendWork(
        sessionId,
        text,
        attachments,
        !!options?.preserveDraft,
        !!options?.consumeAttachments,
        options?.diagnosticTrace ?? null,
        options?.captured,
      );
    }).finally(() => {
      release?.();
    });
  };
  private sendWork = async (
    sessionId: string,
    text = this.state.drafts[sessionId] ?? "",
    attachments?: Array<{ path: string; mime: string }>,
    preserveDraft = false,
    consumeAttachments = false,
    diagnosticTrace: number | null = null,
    captured?: CapturedDraft,
  ) => {
    if (
      this.state.chats[sessionId]?.sessionUnavailable ||
      this.state.chats[sessionId]?.localRecovery
    )
      throw new Error("This chat is unavailable.");
    // The gateway does not know a temporary ID, so a message queued under one could never leave.
    if (isProvisionalSessionId(sessionId)) throw new Error("This chat has not started yet.");
    if (!text.trim() && !attachments?.length) return;
    if (attachments && attachments.length > 10)
      throw new Error("A prompt can include up to 10 images. Remove images before sending.");
    const submission: PendingSubmission & { enqueue_order: number } = {
      session_id: sessionId,
      submission_id: id(),
      text,
      enqueue_order: this.nextOrdinal++,
      ...(attachments?.length ? { attachments } : {}),
    };
    const trace = preserveDraft ? null : conversationDiagnostics.begin();
    if (trace !== null) conversationDiagnostics.mark(trace, "submission_start");
    const tracked = trace ?? (conversationDiagnostics.isEnabled() ? diagnosticTrace : null);
    if (tracked !== null) {
      this.diagnosticSubmissions.set(submission.submission_id, {
        trace: tracked,
        sessionId,
        owned: trace !== null,
      });
      while (this.diagnosticSubmissions.size > 500)
        this.diagnosticSubmissions.delete(this.diagnosticSubmissions.keys().next().value!);
    }
    const previousDraft = this.state.drafts[sessionId];
    const draftVersion = this.draftVersions.get(sessionId) ?? 0;
    const previousChat = this.state.chats[sessionId] ?? emptyChat();
    const attachmentVersion = this.operationVersions.get(`attachments:${sessionId}`);
    const sentPaths = new Set(
      preserveDraft && !consumeAttachments ? [] : (attachments ?? []).map((a) => a.path),
    );
    const shouldClearCaptured =
      !preserveDraft &&
      (captured
        ? captured.epoch === this.endpointEpoch &&
          (captured.origin === undefined || captured.origin === this.baseUrl) &&
          captured.version === draftVersion &&
          captured.text === (previousDraft ?? "")
        : previousDraft === text);
    const chat = startDelivery(
      {
        ...previousChat,
        draftAttachments: (previousChat.draftAttachments ?? []).filter(
          (a) => !sentPaths.has(a.path),
        ),
        localMessages: [
          ...(previousChat.localMessages ?? []),
          { ...submission, status: "pending" as const },
        ],
      },
      { id: submission.submission_id, kind: "message", text, images: attachments?.length },
      "saved",
    );
    this.update({
      chats: { ...this.state.chats, [sessionId]: chat },
      outbox: [...this.state.outbox, submission],
      drafts: {
        ...this.state.drafts,
        [sessionId]: shouldClearCaptured ? "" : (previousDraft ?? ""),
      },
    });
    try {
      await this.persist();
      conversationDiagnostics.mark(trace, "submission_saved");
    } catch (error) {
      this.diagnosticSubmissions.delete(submission.submission_id);
      conversationDiagnostics.end(trace);
      this.update({
        chats: {
          ...this.state.chats,
          [sessionId]: {
            ...withoutDelivery(
              this.state.chats[sessionId] ?? previousChat,
              submission.submission_id,
            ),
            localMessages: (this.state.chats[sessionId]?.localMessages ?? []).filter(
              (x) => x.submission_id !== submission.submission_id,
            ),
            draftAttachments:
              this.operationVersions.get(`attachments:${sessionId}`) === attachmentVersion
                ? previousChat.draftAttachments
                : mergeDraftImages(
                    (previousChat.draftAttachments ?? []).filter((image) =>
                      sentPaths.has(image.path),
                    ),
                    this.state.chats[sessionId]?.draftAttachments,
                  ),
          },
        },
        outbox: this.state.outbox.filter((x) => x.submission_id !== submission.submission_id),
        drafts: {
          ...this.state.drafts,
          [sessionId]:
            !preserveDraft && (this.draftVersions.get(sessionId) ?? 0) === draftVersion
              ? (previousDraft ?? text)
              : (this.state.drafts[sessionId] ?? ""),
        },
      });
      try {
        await this.persist();
      } catch {}
      throw error;
    }
    if (shouldClearCaptured && (this.draftVersions.get(sessionId) ?? 0) === draftVersion) {
      this.draftVersions.set(sessionId, draftVersion + 1);
    }
    this.sendNow(sessionId);
    return submission.submission_id;
  };
  forgetSession = async (sessionId: string, preserveLocal = false, discardDraft = false) => {
    this.inventoryRevision++;
    this.transcriptVersions.set(sessionId, (this.transcriptVersions.get(sessionId) ?? 0) + 1);
    this.recent = this.recent.filter((x) => x !== sessionId);
    this.laterTries.delete(sessionId);
    this.markWithoutUpdates(sessionId, false);
    const before = this.state.chats[sessionId] ?? emptyChat();
    const drafts = { ...this.state.drafts };
    const queuedDrafts = { ...this.state.queuedDrafts };
    const chat = discardDraft ? { ...before, draftAttachments: [], draftAlternatives: [] } : before;
    if (discardDraft) {
      delete drafts[sessionId];
      delete queuedDrafts[sessionId];
      this.draftVersions.set(sessionId, (this.draftVersions.get(sessionId) ?? 0) + 1);
      this.version(`attachments:${sessionId}`);
    }
    const hasRecovery =
      preserveLocal &&
      (!!(drafts[sessionId] ?? "").length ||
        !!chat.draftAttachments?.length ||
        this.state.outbox.some((x) => x.session_id === sessionId) ||
        this.state.queuedEdits.some((x) => x.session_id === sessionId) ||
        !!queuedDrafts[sessionId] ||
        !!chat.localMessages.length ||
        !!chat.draftAlternatives?.length);
    const chats = { ...this.state.chats };
    if (hasRecovery)
      chats[sessionId] = {
        ...chat,
        sessionUnavailable: true,
        running: false,
        prompts: [],
        pending: [],
        liveText: "",
        blocks: [],
        moaStatus: null,
        localMessages: chat.localMessages.map((x) =>
          this.state.outbox.some((item) => item.submission_id === x.submission_id)
            ? { ...x, status: "failed" as const }
            : x,
        ),
      };
    else {
      delete chats[sessionId];
      delete queuedDrafts[sessionId];
    }
    const existing = this.state.sessions.find((x) => x.id === sessionId);
    const sessions = this.state.sessions.filter((x) => x.id !== sessionId);
    if (hasRecovery)
      sessions.push({
        ...existing,
        id: sessionId,
        is_live: false,
        running: false,
        session_unavailable: true,
      });
    this.update({
      chats,
      sessions,
      queuedDrafts,
      ...(discardDraft ? { drafts } : {}),
      ...(hasRecovery
        ? {
            outbox: this.state.outbox.map((x) =>
              x.session_id === sessionId
                ? {
                    ...x,
                    error: "This chat is unavailable. Copy this message to a draft or discard it.",
                  }
                : x,
            ),
            queuedEdits: this.state.queuedEdits.map((x) =>
              x.session_id === sessionId
                ? {
                    ...x,
                    error: "This chat is unavailable. Copy this edit to a draft or discard it.",
                  }
                : x,
            ),
          }
        : {}),
      ...(!hasRecovery && this.state.activeSessionId === sessionId
        ? { activeSessionId: null }
        : {}),
    });
    // The separately saved list must not keep the title of a deleted chat.
    await Promise.all([this.persist(), this.persistList()]);
  };
  mutate = async (
    sessionId: string,
    operation: string,
    payload: Record<string, unknown>,
    options?: { discardDraft?: boolean },
  ) => {
    if (this.state.chats[sessionId]?.localRecovery)
      throw new Error("This work is only on this phone, because Hermes does not list its chat.");
    if (operation === "rename") return this.renameSession(sessionId, payload.title);
    if (operation === "sidebar" && typeof payload.pinned === "boolean")
      return this.setPinned(sessionId, payload.pinned);
    const deleting = operation === "delete";
    const hasQueuedWork = (id: string) =>
      this.state.outbox.some((x) => x.session_id === id) ||
      this.state.queuedEdits.some((x) => x.session_id === id);
    const draft = deleting && options?.discardDraft ? this.captureDraft(sessionId) : null;
    const attachments = this.state.chats[sessionId]?.draftAttachments;
    const alternatives = this.state.chats[sessionId]?.draftAlternatives;
    if (deleting) {
      if (hasQueuedWork(sessionId))
        throw new Error("Resolve queued messages and edits before deleting this chat.");
      if (
        !draft &&
        ((this.state.drafts[sessionId] ?? "").length || attachments?.length || alternatives?.length)
      )
        throw new Error("Confirm discarding the unsent draft before deleting this chat.");
      if (draft && this.state.chats[sessionId]?.sessionUnavailable) {
        await this.forgetSession(sessionId, false, true);
        return { deleted: true };
      }
    }
    const client = this.requireClient();
    const snapshot = await client.openSession(sessionId);
    if (this.client !== client) throw new Error("Gateway changed");
    if (deleting && (hasQueuedWork(sessionId) || hasQueuedWork(snapshot.session_id)))
      throw new Error("Resolve queued messages and edits before deleting this chat.");
    const result = await client.mutate(sessionId, operation, payload);
    if (this.client !== client) return result;
    if (operation === "delete") {
      await client.detachSession(sessionId).catch(() => {});
      if (this.client !== client) return result;
      await this.forgetSession(
        sessionId,
        true,
        draft !== null &&
          draft.version === (this.draftVersions.get(sessionId) ?? 0) &&
          this.state.chats[sessionId]?.draftAttachments === attachments &&
          this.state.chats[sessionId]?.draftAlternatives === alternatives,
      );
      if (this.client !== client) return result;
      if (this.state.connection === "ready") void this.refreshSessions().catch(() => {});
      return result;
    }
    // This choice takes the place of one that waits.
    if (operation === "model" && asObject(result).status !== "confirmation_required")
      this.setModelNotice(sessionId, undefined);
    if (operation === "archive") {
      // A refresh reads only the first page of the list, which may never have had this row.
      this.inventoryRevision++;
      if (payload.archived === true) {
        this.update({ sessions: this.state.sessions.filter((row) => row.id !== sessionId) });
        void this.persistList().catch(() => {});
      }
      void this.refreshSessions().catch(() => {});
      return result;
    }
    // The change is made, also when the list cannot be read again now.
    await this.refreshSessions().catch(() => {});
    return result;
  };
  private setModelNotice(sessionId: string, modelNotice: ModelNotice | undefined) {
    const chat = this.state.chats[sessionId];
    if (chat && chat.modelNotice !== modelNotice) this.setChat(sessionId, { ...chat, modelNotice });
  }
  dismissModelNotice = (sessionId: string): void => {
    const notice = this.state.chats[sessionId]?.modelNotice;
    if (notice) this.setModelNotice(sessionId, { ...notice, dismissed: true });
  };
  /** Makes a change that Hermes asked about. When the chat has moved on, Hermes asks again. */
  confirmModelChange = async (sessionId: string, notice: ModelNotice): Promise<unknown> => {
    const epoch = this.endpointEpoch;
    const result = asObject(await this.mutate(sessionId, "model", { ...notice.ask }));
    if (this.endpointEpoch === epoch && result.status === "confirmation_required") {
      const asked = modelNotice(undefined, {
        operation: "model",
        payload: notice.ask,
        // It does not name the model of the chat, which may no longer be that of the first question.
        ...result,
      });
      this.setModelNotice(sessionId, asked);
    }
    return result.status;
  };
  /** Archives a chat and returns what undoes it. */
  archiveSession = async (sessionId: string) => {
    const epoch = this.endpointEpoch;
    const row = this.state.sessions.find((item) => item.id === sessionId);
    await this.mutate(sessionId, "archive", { archived: true });
    return () => this.returnToList(sessionId, epoch, row);
  };
  private async returnToList(sessionId: string, epoch: number, row?: SessionRow) {
    this.assertEndpointEpoch(epoch);
    await this.mutate(sessionId, "archive", { archived: false });
    if (!row || this.state.sessions.some((item) => item.id === sessionId)) return;
    this.update({ sessions: sortSessionRows([...this.state.sessions, row]) });
    void this.persistList().catch(() => {});
  }
  listArchived = async (offset: number, epoch: number) => {
    this.assertEndpointEpoch(epoch);
    if (!this.credentials) throw new Error("Configure the gateway first");
    const page = await readArchivedChats(this.credentials, offset);
    this.assertEndpointEpoch(epoch);
    return page;
  };
  openArchivedChat = ({ id, title }: ArchivedChat, epoch: number) => {
    this.assertEndpointEpoch(epoch);
    this.update({ archivedTitles: { ...this.state.archivedTitles, [id]: title } });
    return this.openKnownSession(id, epoch);
  };
  unarchiveSession = ({ id, title, lastActive }: ArchivedChat, epoch: number) =>
    this.returnToList(id, epoch, { id, title, last_active_at: lastActive });
  private setPinned(sessionId: string, desired: boolean): Promise<any> {
    const client = this.requireClient();
    const epoch = this.endpointEpoch;
    let pin = this.pinStates.get(sessionId);
    if (!pin) {
      const current = !!this.state.sessions.find((row) => row.id === sessionId)?.pinned;
      pin = {
        confirmed: current,
        desired: current,
        version: 0,
        pending: 0,
        tail: Promise.resolve(),
      };
      this.pinStates.set(sessionId, pin);
    }
    const entry = pin;
    const version = ++entry.version;
    entry.desired = desired;
    entry.pending++;
    this.inventoryRevision++;
    this.update({
      sessions: sortSessionRows(
        this.state.sessions.map((row) =>
          row.id === sessionId ? { ...row, pinned: desired } : row,
        ),
      ),
    });
    const work = entry.tail
      .catch(() => {})
      .then(async () => {
        this.assertEndpointEpoch(epoch);
        await client.openSession(sessionId);
        this.assertEndpointEpoch(epoch);
        const result = await client.mutate(sessionId, "sidebar", { pinned: desired });
        this.assertEndpointEpoch(epoch);
        entry.confirmed = desired;
        this.inventoryRevision++;
        return result;
      })
      .catch((error) => {
        if (this.endpointEpoch === epoch && entry.version === version) {
          entry.desired = entry.confirmed;
          this.inventoryRevision++;
          this.update({
            sessions: sortSessionRows(
              this.state.sessions.map((row) =>
                row.id === sessionId ? { ...row, pinned: entry.confirmed } : row,
              ),
            ),
          });
        }
        throw error;
      })
      .finally(() => {
        entry.pending--;
        if (this.endpointEpoch === epoch && entry.pending === 0) {
          this.pinStates.delete(sessionId);
          void this.persist().catch(() => {});
        }
      });
    entry.tail = work.then(
      () => {},
      () => {},
    );
    return work;
  }
  private async renameSession(sessionId: string, value: unknown) {
    const title = typeof value === "string" ? value.trim() : "";
    if (!title) throw new Error("Enter a title.");
    const client = this.requireClient();
    const epoch = this.endpointEpoch;
    if (this.state.pendingSessionTitles[sessionId] !== undefined)
      throw new Error("A title change is already being saved.");
    this.update({
      pendingSessionTitles: { ...this.state.pendingSessionTitles, [sessionId]: title },
    });
    try {
      const snapshot = await client.openSession(sessionId);
      this.assertEndpointEpoch(epoch);
      const result = await client.mutate(sessionId, "rename", { title });
      this.assertEndpointEpoch(epoch);
      this.inventoryRevision++;
      this.update({
        sessions: this.state.sessions.map((row) =>
          row.id === sessionId || row.id === snapshot.session_id ? { ...row, title } : row,
        ),
      });
      void this.persist().catch(() => {});
      return result;
    } finally {
      if (this.endpointEpoch === epoch) {
        const pendingSessionTitles = { ...this.state.pendingSessionTitles };
        delete pendingSessionTitles[sessionId];
        this.update({ pendingSessionTitles });
        if (this.state.connection === "ready") void this.refreshSessions().catch(() => {});
      }
    }
  }
  /** Serialize a preset mutation with durable sends at the endpoint boundary. */
  setConversationMode = (
    sessionId: string,
    payload: { model: string; provider: string; reasoning: string; confirm?: string },
  ) =>
    this.queueForEndpoint(async () => {
      const epoch = this.endpointEpoch;
      if (this.state.outbox.some((item) => item.session_id === sessionId))
        throw new Error("Wait for pending messages to be admitted before changing mode.");
      const result = await within(
        this.mutate(sessionId, "model", payload),
        MODE_MS,
        "Hermes did not answer in time. Check which model this chat uses now.",
      );
      this.assertEndpointEpoch(epoch);
      return result;
    });
  /** The draft after an undo that got no answer, and what was in it besides the text. */
  private readonly unsureUndo = new Map<string, { held: string; rest: string }>();
  /**
   * Takes back the owner's last message with everything after it. Its text returns to the draft, or
   * with `again` is sent again. `rowId` is the message that the owner saw as the last one.
   */
  undoLastTurn = (
    sessionId: string,
    seen: Pick<OwnTurn, "rowId" | "newest">,
    {
      again = false,
      command,
    }: {
      again?: boolean;
      /** The command in the draft that asked for this. The text takes its place. */
      command?: string;
    } = {},
  ): Promise<string | undefined> =>
    this.queueForEndpoint(async () => {
      const epoch = this.endpointEpoch;
      const chat = this.state.chats[sessionId];
      if (
        !chat ||
        chat.sessionUnavailable ||
        chat.localRecovery ||
        isProvisionalSessionId(sessionId)
      )
        throw new Error("This chat is unavailable.");
      const waits = (item: { session_id: string }) => item.session_id === sessionId;
      if (this.state.outbox.some(waits) || this.state.queuedEdits.some(waits))
        throw new Error("Send or discard the waiting messages of this chat first.");
      const client = this.requireClient();
      if (this.state.connection !== "ready")
        throw new Error("Hermes is not connected, so nothing was removed.");
      // Every message that the owner sends meanwhile waits for this.
      const snapshot = asObject(
        await within(
          client.refreshSession(sessionId),
          UNDO_CHECK_MS,
          "Hermes did not answer in time, so nothing was removed.",
        ),
      );
      this.assertEndpointEpoch(epoch);
      if (snapshot.running) throw new Error(WORKING);
      const stored: unknown[] = snapshot.messages ?? [];
      const turn = lastOwnTurn(historyRows(snapshot));
      if (!turn || !sameTurn(turn, seen)) throw new Error(MOVED_ON);
      const { rowId } = turn;
      const row = asObject(stored.find((item) => asObject(item).row_id === rowId));
      if (again && !(row.content == null ? turn : typedText(row.content)).sendable)
        throw new Error("A message with images can't be sent again. Undo it and add them again.");
      const before = this.state.drafts[sessionId] ?? "";
      // After a try without an answer, the draft still begins with the text.
      const unsure = this.unsureUndo.get(sessionId);
      const rest = before === command ? "" : before === unsure?.held ? unsure.rest : before;
      const withText = (text: string) => [text, rest].filter((part) => part.trim()).join("\n\n");
      const held = withText(turn.text);
      // What the owner typed meanwhile stays.
      const swapDraft = (from: string, to: string) => {
        if ((this.state.drafts[sessionId] ?? "") === from) this.setDraft(sessionId, to);
      };
      // Hermes forgets the text, so the phone saves it first in case the app stops meanwhile.
      swapDraft(before, held);
      await this.persistDrafts().catch(() => {});
      this.assertEndpointEpoch(epoch);
      let receipt: Record<string, unknown>;
      try {
        receipt = await within(
          client.mutate(sessionId, "rewind", { target_message_id: rowId }),
          UNDO_MS,
          "Timed out",
        );
      } catch (error) {
        this.assertEndpointEpoch(epoch);
        if (error instanceof JsonRpcGatewayError) {
          swapDraft(held, before);
          throw new Error(undoRefusal(error));
        }
        this.unsureUndo.set(sessionId, { held, rest });
        throw new Error(
          "Hermes did not answer in time. Check the chat: your text is in the message box, and your message may still be there too.",
        );
      }
      this.assertEndpointEpoch(epoch);
      this.turnTakenBack(sessionId, receipt);
      if (this.state.connection === "ready") void this.refreshSessions().catch(() => {});
      // Hermes answers with all of the text, which the chat can show shortened.
      const { text: full } = typedText(asObject(receipt.target_message).content);
      const text = turn.kind === "steer" || !full.trim() ? turn.text : full;
      const typed = withText(turn.kind ? turn.text : text);
      swapDraft(held, again ? rest : typed);
      if (!again) return undefined;
      try {
        return await this.sendWork(sessionId, text, undefined, true);
      } catch (error) {
        swapDraft(rest, typed);
        throw error;
      }
    });
  request = async <T = any>(method: string, params: Record<string, unknown> = {}) => {
    if (typeof params.session_id === "string" && this.state.chats[params.session_id]?.localRecovery)
      throw new Error("This work is only on this phone, because Hermes does not list its chat.");
    const client = this.requireClient();
    const epoch = this.endpointEpoch;
    const result = await client.request<T>(method, params);
    this.assertEndpointEpoch(epoch);
    return result;
  };
  denyNotificationApproval = async (
    data: Record<string, unknown>,
  ): Promise<"denied" | "settled"> => {
    const deadline = Date.now() + 15000;
    const timeout = <T>(work: Promise<T>): Promise<T> =>
      within(work, Math.max(0, deadline - Date.now()), "Timed out");
    await timeout(this.initialize());
    const epoch = this.endpointEpoch,
      client = this.requireClient(),
      origin = this.baseUrl;
    if (
      data.origin !== origin ||
      typeof data.session !== "string" ||
      typeof data.prompt !== "string"
    )
      throw new Error("Request no longer matches this gateway");
    await timeout(client.connect());
    this.assertEndpointEpoch(epoch);
    if (this.client !== client || Date.now() >= deadline) throw new Error("Gateway changed");
    const snapshot = await timeout(client.refreshSession(data.session));
    this.assertEndpointEpoch(epoch);
    if (this.client !== client || Date.now() >= deadline) throw new Error("Gateway changed");
    if (isSettled(data, snapshot)) return "settled";
    if (!canDenyFromAlert(data, origin, snapshot))
      throw new Error("This request cannot be denied from its alert");
    const outcome = await timeout(
      this.answerOnce(client, "approval.respond", {
        session_id: data.session,
        execution_generation: snapshot.execution_generation,
        prompt_id: data.prompt,
        choice: "deny",
      }),
    );
    this.assertEndpointEpoch(epoch);
    return outcome === "sent" ? "denied" : "settled";
  };
  /** By request. Chat, the Inbox and an alert can each still show one that has its answer. */
  private readonly answers = new Map<string, Promise<AnswerOutcome>>();
  private answerOnce(
    client: CanonicalClient,
    method: "approval.respond" | "clarify.respond",
    params: { session_id: string; prompt_id: string; [name: string]: unknown },
  ): Promise<AnswerOutcome> {
    const key = JSON.stringify([this.endpointEpoch, params.session_id, params.prompt_id]);
    const earlier = this.answers.get(key);
    if (earlier) return earlier.then(() => "already");
    const sending = client
      .request(method, params)
      .then((result): AnswerOutcome =>
        asObject(result).status === "already_resolved" ? "already" : "sent",
      );
    this.answers.set(key, sending);
    // Hermes answers a second try with "already" when the first one did arrive.
    sending.catch(() => this.answers.delete(key));
    return sending;
  }
  private async resolveAuthoritativePrompt(
    sessionId: string,
    promptId: string,
    kind: "approval" | "clarify",
    options?: {
      expectedGeneration?: number;
      expectedOrigin?: string;
      revalidate?: boolean;
    },
  ): Promise<{
    client: CanonicalClient;
    epoch: number;
    canonicalSessionId: string;
    executionGeneration: number;
    prompt: Record<string, any>;
  }> {
    if (this.state.chats[sessionId]?.localRecovery)
      throw new Error("This work is only on this phone, because Hermes does not list its chat.");
    if (this.state.chats[sessionId]?.sessionUnavailable)
      throw new Error("This chat is unavailable.");
    const client = this.requireClient();
    const epoch = this.endpointEpoch;
    if (options?.expectedOrigin !== undefined && options.expectedOrigin !== this.baseUrl)
      throw new Error("Request no longer matches the active gateway.");
    if (
      options?.expectedGeneration !== undefined &&
      (typeof options.expectedGeneration !== "number" ||
        !Number.isInteger(options.expectedGeneration))
    )
      throw new Error("Prompt generation is invalid.");

    const localChat = this.state.chats[sessionId];
    const attached = client.getSession(sessionId);
    const localPrompt = localChat?.prompts.find((p) => {
      const obj = asObject(p);
      return obj.prompt_id === promptId || obj.request_id === promptId;
    });
    const localObj = localPrompt ? asObject(localPrompt) : null;
    const localGen =
      localObj?.execution_generation ??
      localChat?.snapshot?.execution_generation ??
      attached?.execution_generation;

    let executionGeneration: number;
    let prompt: Record<string, any>;
    let canonicalSessionId: string;

    if (
      !options?.revalidate &&
      this.state.connection === "ready" &&
      attached &&
      localChat?.snapshot &&
      localObj &&
      typeof localGen === "number" &&
      Number.isInteger(localGen)
    ) {
      if (options?.expectedGeneration !== undefined && localGen !== options.expectedGeneration) {
        throw new Error("Prompt is stale: execution generation changed.");
      }
      executionGeneration = localGen;
      prompt = localObj;
      canonicalSessionId = attached.session_id ?? sessionId;
    } else {
      const snapshot = await client.refreshSession(sessionId);
      this.assertEndpointEpoch(epoch);
      if (this.client !== client) throw new Error("Gateway changed");
      if (options?.expectedOrigin !== undefined && options.expectedOrigin !== this.baseUrl)
        throw new Error("Request no longer matches the active gateway.");
      if (
        typeof snapshot?.execution_generation !== "number" ||
        !Number.isInteger(snapshot.execution_generation)
      ) {
        throw new Error("This chat is still loading. Try again in a moment.");
      }
      const matched = Array.isArray(snapshot.prompts)
        ? snapshot.prompts.find((p) => {
            const obj = asObject(p);
            return obj.prompt_id === promptId || obj.request_id === promptId;
          })
        : undefined;
      if (!matched) throw new Error("Prompt is no longer active or already resolved.");
      const matchedObj = asObject(matched);
      if (
        matchedObj.execution_generation != null &&
        (typeof matchedObj.execution_generation !== "number" ||
          !Number.isInteger(matchedObj.execution_generation) ||
          matchedObj.execution_generation !== snapshot.execution_generation)
      ) {
        throw new Error("Prompt is stale: execution generation mismatched.");
      }
      if (
        options?.expectedGeneration !== undefined &&
        snapshot.execution_generation !== options.expectedGeneration
      ) {
        throw new Error("Prompt is stale: execution generation changed.");
      }
      executionGeneration = snapshot.execution_generation;
      prompt = matchedObj;
      canonicalSessionId = snapshot.session_id ?? attached?.session_id ?? sessionId;
    }

    const isClarify = isQuestionPrompt(prompt);
    if (kind === "approval" && isClarify) throw new Error("Prompt is not an approval request.");
    if (kind === "clarify" && !isClarify) throw new Error("Prompt is not a clarification request.");

    return { client, epoch, canonicalSessionId, executionGeneration, prompt };
  }
  respondApproval = async (
    sessionId: string,
    promptId: string,
    choice: string,
    options?: {
      expectedGeneration?: number;
      expectedOrigin?: string;
      revalidate?: boolean;
      /** The scheduled jobs to keep, by number. Hermes refuses an allow without them if it listed jobs. */
      include?: number[];
    },
  ): Promise<AnswerOutcome> => {
    const { client, epoch, canonicalSessionId, executionGeneration, prompt } =
      await this.resolveAuthoritativePrompt(sessionId, promptId, "approval", options);
    if (typeof executionGeneration !== "number" || !Number.isInteger(executionGeneration)) {
      throw new Error("This chat is still loading. Try again in a moment.");
    }
    const permitted = extractPromptChoices(prompt.choices);
    if (permitted.length > 0 && !permitted.includes(choice)) {
      throw new Error(`Choice "${choice}" is not permitted for this approval.`);
    }
    const authoritativePromptId =
      typeof prompt.prompt_id === "string" && prompt.prompt_id.trim()
        ? prompt.prompt_id.trim()
        : promptId;
    const outcome = await this.answerOnce(client, "approval.respond", {
      session_id: canonicalSessionId,
      execution_generation: executionGeneration,
      prompt_id: authoritativePromptId,
      choice,
      ...(options?.include ? { include: options.include } : {}),
    });
    this.assertEndpointEpoch(epoch);
    return outcome;
  };
  respondClarify = async (
    sessionId: string,
    promptId: string,
    answer: unknown,
    options?: {
      expectedGeneration?: number;
      expectedOrigin?: string;
      revalidate?: boolean;
    },
  ): Promise<AnswerOutcome> => {
    const { client, epoch, canonicalSessionId, executionGeneration, prompt } =
      await this.resolveAuthoritativePrompt(sessionId, promptId, "clarify", options);
    if (typeof executionGeneration !== "number" || !Number.isInteger(executionGeneration)) {
      throw new Error("This chat is still loading. Try again in a moment.");
    }
    const authoritativePromptId =
      typeof prompt.prompt_id === "string" && prompt.prompt_id.trim()
        ? prompt.prompt_id.trim()
        : promptId;
    const outcome = await this.answerOnce(client, "clarify.respond", {
      session_id: canonicalSessionId,
      execution_generation: executionGeneration,
      prompt_id: authoritativePromptId,
      answer,
    });
    this.assertEndpointEpoch(epoch);
    return outcome;
  };
  lockClarifyQuestion = async (
    sessionId: string,
    promptId: string,
    questionId: string,
    options?: {
      answer?: unknown;
      expectedGeneration?: number;
      expectedOrigin?: string;
      revalidate?: boolean;
    },
  ): Promise<{
    locked: boolean;
    expired: boolean;
    remaining?: number;
    raw: Record<string, unknown>;
  }> => {
    if (typeof questionId !== "string" || !questionId.trim())
      throw new Error("Question ID is required.");
    const { client, epoch, prompt } = await this.resolveAuthoritativePrompt(
      sessionId,
      promptId,
      "clarify",
      options,
    );
    if (Array.isArray(prompt.questions) && prompt.questions.length > 0) {
      const matchedQuestion = prompt.questions.find((q: unknown) => {
        const obj = asObject(q);
        return obj.qid === questionId || obj.id === questionId || obj.question_id === questionId;
      });
      if (!matchedQuestion)
        throw new Error("Question is no longer active on this clarification prompt.");
    } else if (
      (typeof prompt.question_id === "string" && prompt.question_id !== questionId) ||
      (typeof prompt.qid === "string" && prompt.qid !== questionId)
    ) {
      throw new Error("Question is no longer active on this clarification prompt.");
    }
    const authoritativeRequestId =
      typeof prompt.request_id === "string" && prompt.request_id.trim()
        ? prompt.request_id.trim()
        : typeof prompt.prompt_id === "string" && prompt.prompt_id.trim()
          ? prompt.prompt_id.trim()
          : promptId;
    const rawResult = await client.request<Record<string, unknown>>("clarify.lock", {
      request_id: authoritativeRequestId,
      question_id: questionId,
      ...(options?.answer !== undefined ? { answer: options.answer } : {}),
    });
    this.assertEndpointEpoch(epoch);
    const raw = asObject(rawResult);
    const expired = raw.status === "expired" || raw.expired === true;
    const locked =
      !expired &&
      raw.locked !== false &&
      (raw.status == null || raw.status === "ok" || raw.locked === true);
    const remaining =
      typeof raw.remaining === "number" && Number.isFinite(raw.remaining)
        ? raw.remaining
        : Array.isArray(raw.remaining)
          ? raw.remaining.length
          : undefined;
    return {
      locked,
      expired,
      ...(remaining !== undefined ? { remaining } : {}),
      raw,
    };
  };
  private generation(sessionId: string) {
    return (
      this.state.chats[sessionId]?.snapshot?.execution_generation ??
      this.requireClient().getSession(sessionId)?.execution_generation
    );
  }
  answerSecret = (request: SecureRequest, value: string) => this.settleSecret(request, value);
  declineSecret = (request: SecureRequest) => this.settleSecret(request, DECLINED);
  declineAllSecrets = () => {
    const all = this.secrets.splice(0);
    this.publishSecrets();
    for (const pending of all) pending.settle(DECLINED);
  };
  private settleSecret(request: SecureRequest, answer: string | Error) {
    const index = this.secrets.findIndex((pending) => pending.request === request);
    if (index < 0) return;
    const [pending] = this.secrets.splice(index, 1);
    this.publishSecrets();
    pending.settle(answer);
  }
  private publishSecrets() {
    this.update({
      secureRequest: this.secrets[0]?.request ?? null,
      secureWaiting: Math.max(0, this.secrets.length - 1),
    });
  }
  private rejectSecrets(reason: string) {
    for (const pending of this.secrets.splice(0)) pending.settle(new Error(reason));
  }
  captureDraft = (sessionId: string): CapturedDraft => ({
    epoch: this.endpointEpoch,
    version: this.draftVersions.get(sessionId) ?? 0,
    text: this.state.drafts[sessionId] ?? "",
    origin: this.baseUrl,
  });
  isDraftVersionInFlight = (sessionId: string, version: number): boolean =>
    this.draftOperations.has(draftOperationKey(this.endpointEpoch, sessionId, version));
  beginDraftOperation = (
    sessionId: string,
    captured: CapturedDraft,
    kind: "send" | "steer" | "btw",
  ): (() => void) => {
    if (
      captured.epoch !== this.endpointEpoch ||
      (captured.origin !== undefined && captured.origin !== this.baseUrl)
    ) {
      throw new Error("Draft belongs to a previous gateway connection.");
    }
    const key = draftOperationKey(captured.epoch, sessionId, captured.version);
    if (this.draftOperations.has(key)) {
      throw new Error("An operation is already in flight for this draft.");
    }
    const token = Symbol(kind);
    this.draftOperations.set(key, { token, kind });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const active = this.draftOperations.get(key);
      if (active?.token === token) this.draftOperations.delete(key);
    };
  };
  replaceCapturedDraft = (sessionId: string, captured: CapturedDraft, replacement: string) => {
    if (
      captured.epoch === this.endpointEpoch &&
      (captured.origin === undefined || captured.origin === this.baseUrl) &&
      captured.version === (this.draftVersions.get(sessionId) ?? 0) &&
      captured.text === (this.state.drafts[sessionId] ?? "")
    ) {
      this.setDraft(sessionId, replacement);
    }
  };
  /**
   * Stops the turn. `hold_queue` says that a person asked for it, so Hermes also pauses the goal and the
   * queued messages. A gateway that cannot hold them refuses the field.
   */
  stop = async (sessionId: string): Promise<{ hold_stored?: boolean } | null> => {
    const params = {
      session_id: sessionId,
      execution_generation: this.generation(sessionId),
    };
    const plain = () => this.request<{ hold_stored?: boolean } | null>("session.interrupt", params);
    if (this.state.chats[sessionId]?.queueHeld === undefined) return plain();
    const epoch = this.endpointEpoch;
    try {
      return await this.request("session.interrupt", { ...params, hold_queue: true });
    } catch (error) {
      // What the chat says about the queue can be from before Hermes went back to an older version.
      if (asObject(asObject(error).data).reason !== "invalid_params") throw error;
      this.assertEndpointEpoch(epoch);
      return plain();
    }
  };
  /** Lets the queued messages run that a Stop holds back. */
  resumeQueue = (sessionId: string) =>
    this.request("prompt.resume_queue", { session_id: sessionId });
  steer = async (sessionId: string, text: string, captured?: CapturedDraft) => {
    const trimmed = text.trim();
    if (!trimmed) throw new Error("Enter a message before steering.");
    if (
      this.state.chats[sessionId]?.sessionUnavailable ||
      this.state.chats[sessionId]?.localRecovery
    ) {
      throw new Error("This chat is unavailable.");
    }
    const release = captured ? this.beginDraftOperation(sessionId, captured, "steer") : undefined;
    try {
      const epoch = this.endpointEpoch;
      const generation = this.generation(sessionId);
      if (typeof generation !== "number" || !Number.isInteger(generation)) {
        throw new Error("This chat is still loading. Wait a moment and try steering again.");
      }
      // Nothing repeats a steer, because Hermes cannot tell the second one from the first.
      const steerId = id();
      const chat = this.state.chats[sessionId];
      if (chat)
        this.setChat(
          sessionId,
          startDelivery(chat, { id: steerId, kind: "steer", text: trimmed }, "sent"),
        );
      // The answer goes on, so the steer does not wait for this.
      void this.persist().catch(() => {});
      const note = (step: DeliveryStep, detail?: string) => {
        if (epoch === this.endpointEpoch) this.note(sessionId, steerId, step, { detail });
      };
      let result: Record<string, unknown> | null;
      try {
        result = await this.request<Record<string, unknown> | null>("session.steer", {
          session_id: sessionId,
          execution_generation: generation,
          text: trimmed,
        });
      } catch (error) {
        this.assertEndpointEpoch(epoch);
        if (isUndeliveredCorrectionRefusal(error)) {
          note("resent");
          await this.send(
            sessionId,
            trimmed,
            undefined,
            captured ? { preserveDraft: true } : undefined,
          );
          if (captured) this.replaceCapturedDraft(sessionId, captured, "");
          return { status: "rejected", delivered: false };
        }
        if (error instanceof JsonRpcGatewayError) note("refused");
        else note("unanswered");
        throw error;
      }
      this.assertEndpointEpoch(epoch);
      if (result?.status === "queued" || result?.status === "redirected") {
        note("steered");
        if (captured) this.replaceCapturedDraft(sessionId, captured, "");
        return result;
      }
      if (result?.status === "rejected" && result.delivered === false) {
        note("resent");
        await this.send(
          sessionId,
          trimmed,
          undefined,
          captured ? { preserveDraft: true } : undefined,
        );
        if (captured) this.replaceCapturedDraft(sessionId, captured, "");
        return result;
      }
      note("unanswered");
      throw new Error("Steer delivery is uncertain. Your draft was kept.");
    } finally {
      release?.();
    }
  };
  /** Whether Hermes had already started the message, and so interrupted it. */
  cancelQueued = async (sessionId: string, admissionId: string): Promise<boolean> => {
    const receipt = await this.request("prompt.cancel", {
      session_id: sessionId,
      admission_id: admissionId,
    });
    const { status, outcome } = asObject(receipt);
    const started = status === "started" || outcome === "interrupted";
    // The end of an answer that had started comes with an event.
    if (!started) this.note(sessionId, admissionId, "withdrawn");
    return started;
  };
  steerQueued = async (sessionId: string, admissionId: string) => {
    const receipt = await this.request("prompt.steer_queued", {
      session_id: sessionId,
      admission_id: admissionId,
    });
    this.note(sessionId, admissionId, "steered");
    return receipt;
  };
  /** Lets the queue go on after a message that Hermes lost track of. The message does not run again. */
  discardUnknown = async (sessionId: string, admissionId: string, generation: unknown) => {
    await this.request("prompt.resolve_unknown", {
      session_id: sessionId,
      admission_id: admissionId,
      execution_generation: generation,
    });
    this.note(sessionId, admissionId, "discarded", {
      detail: "It may have run in part before that. It does not run again.",
    });
  };
  /** Asks Hermes what became of a message that it confirmed. */
  checkDelivery = async (sessionId: string, admissionId: string) => {
    const receipt = await this.request("prompt.receipt", {
      session_id: sessionId,
      admission_id: admissionId,
    });
    const { step, detail } = receiptStep(asObject(receipt));
    this.note(sessionId, admissionId, step, { detail });
  };
  replaceQueued = (sessionId: string, admissionId: string, text: string) =>
    this.queueForEndpoint(() => this.replaceQueuedWork(sessionId, admissionId, text));
  /** Open a queued message in the composer. An edit that is already open is kept. */
  beginQueuedDraft = (sessionId: string, admissionId: string, original: string) => {
    if (!admissionId || this.state.queuedDrafts[sessionId]) return;
    this.setQueuedDraft(sessionId, { admission_id: admissionId, original, text: original });
  };
  editQueuedDraft = (sessionId: string, text: string) => {
    const draft = this.state.queuedDrafts[sessionId];
    if (draft && draft.text !== text) this.setQueuedDraft(sessionId, { ...draft, text });
  };
  discardQueuedDraft = (sessionId: string) => this.setQueuedDraft(sessionId, null);
  /** Replace the queued message with the edited text. */
  submitQueuedDraft = (sessionId: string) =>
    this.finishQueuedDraft(sessionId, (draft) =>
      this.replaceQueuedWork(sessionId, draft.admission_id, draft.text),
    );
  /**
   * Send the edited text as another message, when the owner chooses that because the original has
   * left the queue. Images are not sent again: they went with the original.
   */
  sendQueuedDraftAsNew = (sessionId: string) =>
    this.finishQueuedDraft(
      sessionId,
      (draft) => this.sendWork(sessionId, draft.text, undefined, true),
      true,
    );
  /**
   * Close the edit before anything is awaited, so that a second tap finds nothing to send. The save
   * inside `work` stores the queued message and drops the open edit together.
   */
  private async finishQueuedDraft(
    sessionId: string,
    work: (draft: QueuedDraft) => Promise<unknown>,
    evenUnchanged = false,
  ) {
    const draft = this.state.queuedDrafts[sessionId];
    if (!draft) return;
    if (!draft.text.trim()) throw new Error("Enter a message, or cancel the edit.");
    if (draft.text === draft.original && !evenUnchanged) return this.discardQueuedDraft(sessionId);
    const epoch = this.endpointEpoch;
    const { [sessionId]: _closed, ...queuedDrafts } = this.state.queuedDrafts;
    this.closingDrafts.set(sessionId, draft);
    this.update({ queuedDrafts });
    try {
      await this.queueForEndpoint(() => {
        this.closingDrafts.delete(sessionId);
        return work(draft);
      });
    } catch (error) {
      this.closingDrafts.delete(sessionId);
      if (this.endpointEpoch === epoch && !this.state.queuedDrafts[sessionId])
        this.setQueuedDraft(sessionId, draft);
      throw error;
    }
  }
  private setQueuedDraft(sessionId: string, draft: QueuedDraft | null) {
    const queuedDrafts = { ...this.state.queuedDrafts };
    if (draft) queuedDrafts[sessionId] = draft;
    else if (queuedDrafts[sessionId]) delete queuedDrafts[sessionId];
    else return;
    this.update({ queuedDrafts });
    this.saveDrafts();
    // A closed edit must not open again after a restart.
    if (!draft) this.flushDrafts();
  }
  /** Send a refused edit as another message. Its save also removes the refused edit. */
  sendQueuedEditAsNew = (submissionId: string) =>
    this.queueForEndpoint(async () => {
      const old = this.state.queuedEdits.find((x) => x.submission_id === submissionId);
      if (!old?.error) return;
      this.version(`edit:${submissionId}`);
      this.update({
        queuedEdits: this.state.queuedEdits.filter((x) => x.submission_id !== submissionId),
      });
      this.note(old.session_id, submissionId, "discarded", {
        detail: "You sent it as a new message instead.",
      });
      try {
        await this.sendWork(old.session_id, old.text, undefined, true);
      } catch (error) {
        this.update({ queuedEdits: restorePosition(this.state.queuedEdits, old) });
        this.note(old.session_id, submissionId, "held", { detail: old.error });
        try {
          await this.persist();
        } catch {}
        throw error;
      }
    });
  discardOutbox = (submissionId: string) =>
    this.queueForEndpoint(() => this.discardOutboxWork(submissionId, this.endpointEpoch));
  retryOutbox = (submissionId: string) =>
    this.queueForEndpoint(() => this.retryOutboxWork(submissionId));
  discardQueuedEdit = (submissionId: string) =>
    this.queueForEndpoint(() => this.discardQueuedEditWork(submissionId, this.endpointEpoch));
  retryQueuedEdit = (submissionId: string) =>
    this.queueForEndpoint(() => this.retryQueuedEditWork(submissionId));
  private replaceQueuedWork = async (sessionId: string, admissionId: string, text: string) => {
    if (
      this.state.chats[sessionId]?.sessionUnavailable ||
      this.state.chats[sessionId]?.localRecovery
    )
      throw new Error("This chat is unavailable.");
    if (!text.trim()) throw new Error("Enter a message, or cancel the edit.");
    const images = this.state.chats[sessionId]?.localMessages?.find(
      (x) => x.admission_id === admissionId,
    )?.attachments;
    const edit: QueuedEdit = {
      session_id: sessionId,
      admission_id: admissionId,
      submission_id: id(),
      text,
      enqueue_order: this.nextOrdinal++,
      ...(images?.length ? { attachments: images } : {}),
    };
    // A newer edit of the same message takes the place of one that the gateway refused.
    const superseded = this.state.queuedEdits.filter(
      (x) => x.error && x.session_id === sessionId && x.admission_id === admissionId,
    );
    for (const old of superseded) this.version(`edit:${old.submission_id}`);
    const before = this.state.chats[sessionId];
    this.update({
      queuedEdits: [...this.state.queuedEdits.filter((x) => !superseded.includes(x)), edit],
      ...(before && {
        chats: {
          ...this.state.chats,
          [sessionId]: startDelivery(
            before,
            { id: edit.submission_id, kind: "edit", text, images: images?.length },
            "saved",
          ),
        },
      }),
    });
    for (const old of superseded)
      this.note(sessionId, old.submission_id, "discarded", {
        detail: "A newer edit took its place.",
      });
    try {
      await this.persist();
    } catch (error) {
      this.note(sessionId, edit.submission_id, "discarded", {
        detail: "The phone could not save it.",
      });
      this.update({
        queuedEdits: superseded.reduce(
          (list, old) => restorePosition(list, old),
          this.state.queuedEdits.filter((x) => x.submission_id !== edit.submission_id),
        ),
      });
      try {
        await this.persist();
      } catch {}
      throw error;
    }
    this.sendNow(sessionId);
  };
  /** Undo for discarded work. It comes back as it was, so a refused message is not sent again. */
  private putBack(epoch: number, sessionId: string, restore: () => void) {
    return async () => {
      this.assertEndpointEpoch(epoch);
      await this.queueForEndpoint(async () => {
        if (
          !this.state.chats[sessionId] &&
          !this.state.sessions.some((row) => row.id === sessionId)
        )
          throw new Error("This chat is no longer available.");
        restore();
        await this.persist();
      });
    };
  }
  private discardOutboxWork = async (submissionId: string, epoch: number) => {
    const key = `outbox:${submissionId}`,
      version = this.version(key);
    const item = this.state.outbox.find((x) => x.submission_id === submissionId);
    if (!item) return;
    const local = this.state.chats[item.session_id]?.localMessages?.find(
      (x) => x.submission_id === submissionId,
    );
    const chat = this.state.chats[item.session_id];
    this.update({
      outbox: this.state.outbox.filter((x) => x.submission_id !== submissionId),
      ...(chat
        ? {
            chats: {
              ...this.state.chats,
              [item.session_id]: noteDelivery(
                {
                  ...chat,
                  localMessages: (chat.localMessages ?? []).filter(
                    (x) => x.submission_id !== submissionId,
                  ),
                },
                submissionId,
                "discarded",
              ),
            },
          }
        : {}),
    });
    const restore = () => {
      this.version(key);
      const current = this.state.chats[item.session_id] ?? emptyChat();
      this.update({
        outbox: restorePosition(this.state.outbox, item),
        ...(local
          ? {
              chats: {
                ...this.state.chats,
                [item.session_id]: noteDelivery(
                  {
                    ...current,
                    localMessages: restorePosition(current.localMessages ?? [], local),
                  },
                  submissionId,
                  item.error ? "held" : "saved",
                  { detail: item.error },
                ),
              },
            }
          : {}),
      });
    };
    try {
      await this.persist();
    } catch (error) {
      if (this.operationVersions.get(key) === version) {
        restore();
        try {
          await this.persist();
        } catch {}
      }
      throw error;
    }
    return this.putBack(epoch, item.session_id, restore);
  };
  private retryOutboxWork = async (submissionId: string) => {
    const key = `outbox:${submissionId}`,
      version = this.version(key);
    const old = this.state.outbox.find((x) => x.submission_id === submissionId);
    if (!old) return;
    if (
      this.state.chats[old.session_id]?.sessionUnavailable ||
      this.state.chats[old.session_id]?.localRecovery
    )
      throw new Error("This chat is unavailable.");
    const { error: _error, ...pending } = old;
    const oldChat = this.state.chats[old.session_id];
    const hasFailedLocal = oldChat?.localMessages.some(
      (local) => local.submission_id === submissionId && local.status === "failed",
    );
    const nextChats = hasFailedLocal
      ? {
          ...this.state.chats,
          [old.session_id]: {
            ...oldChat,
            localMessages: oldChat.localMessages.map((local) =>
              local.submission_id === submissionId
                ? { ...local, status: "pending" as const }
                : local,
            ),
          },
        }
      : this.state.chats;
    this.update({
      chats: nextChats,
      outbox: this.state.outbox.map((x) => (x.submission_id === submissionId ? pending : x)),
    });
    this.note(old.session_id, submissionId, "saved");
    try {
      await this.persist();
    } catch (error) {
      if (this.operationVersions.get(key) === version) {
        const currentChat = this.state.chats[old.session_id];
        this.update({
          chats:
            hasFailedLocal && currentChat
              ? {
                  ...this.state.chats,
                  [old.session_id]: {
                    ...currentChat,
                    localMessages: currentChat.localMessages.map((local) =>
                      local.submission_id === submissionId
                        ? { ...local, status: "failed" as const }
                        : local,
                    ),
                  },
                }
              : this.state.chats,
          outbox: this.state.outbox.map((x) => (x === pending ? old : x)),
        });
        try {
          await this.persist();
        } catch {}
      }
      throw error;
    }
    this.sendNow(old.session_id);
  };
  private discardQueuedEditWork = async (submissionId: string, epoch: number) => {
    const key = `edit:${submissionId}`,
      version = this.version(key);
    const old = this.state.queuedEdits.find((x) => x.submission_id === submissionId);
    if (!old) return;
    this.update({
      queuedEdits: this.state.queuedEdits.filter((x) => x.submission_id !== submissionId),
    });
    this.note(old.session_id, submissionId, "discarded");
    const restore = () => {
      this.version(key);
      this.update({ queuedEdits: restorePosition(this.state.queuedEdits, old) });
      this.note(old.session_id, submissionId, old.error ? "held" : "saved", { detail: old.error });
    };
    try {
      await this.persist();
    } catch (error) {
      if (
        this.operationVersions.get(key) === version &&
        !this.state.queuedEdits.some((x) => x.submission_id === submissionId)
      ) {
        restore();
        try {
          await this.persist();
        } catch {}
      }
      throw error;
    }
    return this.putBack(epoch, old.session_id, restore);
  };
  private retryQueuedEditWork = async (submissionId: string) => {
    const key = `edit:${submissionId}`,
      version = this.version(key);
    const old = this.state.queuedEdits.find((x) => x.submission_id === submissionId);
    if (!old) return;
    if (
      this.state.chats[old.session_id]?.sessionUnavailable ||
      this.state.chats[old.session_id]?.localRecovery
    )
      throw new Error("This chat is unavailable.");
    const { error: _error, reason: _reason, ...pending } = old;
    this.update({
      queuedEdits: this.state.queuedEdits.map((x) =>
        x.submission_id === submissionId ? pending : x,
      ),
    });
    this.note(old.session_id, submissionId, "saved");
    try {
      await this.persist();
    } catch (error) {
      if (this.operationVersions.get(key) === version) {
        this.update({ queuedEdits: this.state.queuedEdits.map((x) => (x === pending ? old : x)) });
        try {
          await this.persist();
        } catch {}
      }
      throw error;
    }
    this.sendNow(old.session_id);
  };
  modelOptions = (sessionId?: string) =>
    this.request<unknown>("model.options", {
      ...(sessionId ? { session_id: sessionId } : {}),
      explicit_only: true,
    });
  // New Chat uses the connected profile's explicit-only catalogue for 15 minutes.
  getNewChatModelScope = () =>
    JSON.stringify([this.endpointEpoch, this.client?.runtime?.profile_id]);
  getNewChatModelCatalogue = () => {
    const cached = this.modelCatalogue;
    return cached?.scope === this.getNewChatModelScope() ? cached.value : null;
  };
  loadNewChatModelCatalogue = (): Promise<unknown> => {
    const epoch = this.endpointEpoch;
    const scope = this.getNewChatModelScope();
    const cached = this.modelCatalogue;
    if (cached?.scope === scope && Date.now() - cached.fetchedAt < 15 * 60 * 1000)
      return Promise.resolve(cached.value);
    if (this.modelCatalogueFlight?.scope === scope) return this.modelCatalogueFlight.promise;
    const promise = this.modelOptions()
      .then((value) => {
        this.assertEndpointEpoch(epoch);
        if (this.getNewChatModelScope() !== scope) throw new Error("Gateway profile changed");
        this.modelCatalogue = { scope, value, fetchedAt: Date.now() };
        return value;
      })
      .finally(() => {
        if (this.modelCatalogueFlight?.promise === promise) this.modelCatalogueFlight = null;
      });
    this.modelCatalogueFlight = { scope, promise };
    return promise;
  };
  command = (sessionId: string, name: string, arg = "") =>
    this.request("command.dispatch", { session_id: sessionId, name, arg });
  sendBtw = async (sessionId: string, text: string, captured?: CapturedDraft): Promise<void> => {
    if (!text.trim()) return;
    const release = captured ? this.beginDraftOperation(sessionId, captured, "btw") : undefined;
    try {
      const epoch = this.endpointEpoch;
      const resolved = isProvisionalSessionId(sessionId)
        ? await this.resolvePendingCreate(sessionId)
        : sessionId;
      this.assertEndpointEpoch(epoch);
      const canonical = this.client?.getSession(resolved)?.session_id ?? resolved;
      await this.request("prompt.btw", { session_id: canonical, text });
      this.assertEndpointEpoch(epoch);
      if (captured) this.replaceCapturedDraft(sessionId, captured, "");
    } finally {
      release?.();
    }
  };
  /**
   * Copies a file of the phone to the PC for one chat. Returns what names it in a message. Hermes
   * keeps the copy, also if no message uses it.
   */
  attachFile = async (
    sessionId: string,
    file: PhoneFile,
    signal?: AbortSignal,
  ): Promise<string> => {
    const epoch = this.endpointEpoch;
    const name = uploadName(file.name);
    const content = await file.bytes();
    if (!content.length) throw new Error("The file is empty.");
    if (content.length > MAX_FILE_BYTES) throw new Error(FILE_TOO_LARGE);
    const resolved = isProvisionalSessionId(sessionId)
      ? await this.resolvePendingCreate(sessionId)
      : sessionId;
    this.assertEndpointEpoch(epoch);
    const boundary = `hermes-mobile-${randomUUID()}`;
    const { status, result } = await this.post(
      "/api/chat/file-upload",
      `multipart/form-data; boundary=${boundary}`,
      fileForm(name, content, boundary),
      180_000,
      signal,
    );
    if (status === 404 || status === 405)
      throw new Error("This version of Hermes takes no files from the phone.");
    if (status === 413) throw new Error(FILE_TOO_LARGE);
    if (typeof result?.path !== "string") throw new Error("Hermes could not save the file.");
    const { install_id, path, profile_home } = Object(result.staged_upload);
    const answer = await this.request<{ ref_text?: unknown }>("file.attach", {
      session_id: this.client?.getSession(resolved)?.session_id ?? resolved,
      name,
      ...(install_id
        ? { staged_upload: { install_id, path, profile_home } }
        : { path: result.path }),
    });
    if (!isFileReference(answer?.ref_text)) throw new Error("Hermes could not attach the file.");
    return answer.ref_text;
  };
  private dismissChatEntry<K extends "btwReplies" | "riskAlerts" | "reviewSummaries">(
    sessionId: string,
    key: K,
    id?: string,
  ): void {
    const chat = this.state.chats[sessionId];
    const current = chat?.[key] as Array<{ id: string }> | undefined;
    if (!current?.length) return;
    const next = id === undefined ? [] : current.filter((entry) => entry.id !== id);
    if (next.length === current.length) return;
    this.update({
      chats: {
        ...this.state.chats,
        [sessionId]: { ...chat, [key]: next as ChatState[K] },
      },
    });
    this.scheduleCache();
  }
  showCommandResult = (sessionId: string, command: string, text: string): void => {
    const chat = this.state.chats[sessionId];
    if (chat) this.setChat(sessionId, withCommandResult(chat, command, text));
  };
  dismissBtw = (sessionId: string, id: string): void => {
    this.dismissChatEntry(sessionId, "btwReplies", id);
  };
  dismissRiskAlert = (sessionId: string, id: string): void => {
    this.dismissChatEntry(sessionId, "riskAlerts", id);
  };
  dismissReviewSummary = (sessionId: string, id?: string): void => {
    this.dismissChatEntry(sessionId, "reviewSummaries", id);
  };
  loadEarlier = async (sessionId: string) => {
    const chat = this.state.chats[sessionId];
    if (chat?.localRecovery)
      throw new Error("This work is only on this phone, because Hermes does not list its chat.");
    if (
      !chat ||
      chat.sessionUnavailable ||
      this.state.connection !== "ready" ||
      (chat.cursor == null && !chat.transcriptIncomplete && !chat.transcriptSyncError)
    )
      return;
    if (chat.cursor == null) {
      await this.refreshTranscript(sessionId, this.navigationRevision, true);
      return;
    }
    const client = this.requireClient();
    const version = this.transcriptVersions.get(sessionId);
    const connection = this.transcriptConnectionRevision;
    const navigation = this.navigationRevision;
    const stale = () =>
      this.client !== client ||
      this.transcriptConnectionRevision !== connection ||
      this.navigationRevision !== navigation ||
      this.transcriptVersions.get(sessionId) !== version ||
      this.state.chats[sessionId]?.cursor !== chat.cursor;
    let result: TranscriptPage;
    try {
      result = await this.requestTranscript(client, sessionId, chat.cursor);
    } catch (error) {
      if (stale()) return;
      const current = this.state.chats[sessionId];
      if (current) {
        this.setChat(sessionId, {
          ...current,
          transcriptSyncError: describeError(error, "Could not load earlier messages."),
        });
      }
      throw error;
    }
    if (stale()) return;
    const current = this.state.chats[sessionId];
    if (!isValidTranscriptPage(result)) {
      const message = "Received a malformed transcript page.";
      if (current) {
        this.setChat(sessionId, {
          ...current,
          transcriptIncomplete: true,
          transcriptSyncError: message,
        });
      }
      throw new Error(message);
    }
    if (result.reset) this.transcriptVersions.set(sessionId, (version ?? 0) + 1);
    this.setChat(sessionId, {
      ...current,
      messages: result.reset ? result.rows : prependTranscriptRows(result.rows, current.messages),
      cursor: result.next_cursor ?? null,
      transcriptIncomplete:
        result.next_cursor == null || result.reset ? false : Boolean(current.transcriptIncomplete),
      transcriptSyncError: null,
    });
  };
  loadOlder = (sessionId: string) => this.loadEarlier(sessionId);
  readImage = async (sessionId: string, path: string, signal?: AbortSignal) => {
    if (this.state.chats[sessionId]?.localRecovery)
      throw new Error("This work is only on this phone, because Hermes does not list its chat.");
    const credentials = this.credentials;
    if (!credentials) throw new Error("Configure the gateway first");
    const epoch = this.endpointEpoch;
    const key = JSON.stringify([credentials.origin, epoch, sessionId, path]);
    const value = await this.imageReads.read(
      key,
      async (sharedSignal) => {
        const query =
          "path=" + encodeURIComponent(path) + "&session_id=" + encodeURIComponent(sessionId);
        const response = await fetch(credentials.origin + "/api/fs/read-data-url?" + query, {
          headers: { Authorization: "Bearer " + credentials.token },
          redirect: "error",
          signal: sharedSignal,
        });
        this.assertEndpointEpoch(epoch);
        if (response.status === 413) throw new Error(IMAGE_TOO_LARGE);
        if (!response.ok) throw new Error("Image could not be loaded");
        const result = JSON.parse(
          await limitedText(response, maxImageDataLength + 1024).catch((error) => {
            throw error instanceof ResponseTooLargeError ? new Error(IMAGE_TOO_LARGE) : error;
          }),
        );
        this.assertEndpointEpoch(epoch);
        if (typeof result.dataUrl !== "string" || !result.dataUrl.startsWith("data:image/"))
          throw new Error("Invalid image response");
        return result.dataUrl as string;
      },
      signal,
    );
    this.assertEndpointEpoch(epoch);
    if (signal?.aborted) throw new Error("Image request cancelled");
    return value;
  };
  private audioRequest = async (
    path: "/api/audio/transcribe" | "/api/audio/speak",
    body: Record<string, unknown>,
    signal: AbortSignal,
    epoch: number,
  ) => {
    const credentials = this.credentials;
    this.assertEndpointEpoch(epoch);
    if (!credentials || signal.aborted) throw new Error("Audio unavailable");
    const controller = new AbortController(),
      abort = () => controller.abort();
    const unlisten = this.subscribe(() => {
      if (this.endpointEpoch !== epoch) abort();
    });
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 45000);
    try {
      if (signal.aborted) throw new Error("Audio unavailable");
      const response = await fetch(credentials.origin + path, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + credentials.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: controller.signal,
      });
      this.assertEndpointEpoch(epoch);
      if (signal.aborted || controller.signal.aborted || !response.ok)
        throw new Error("Audio unavailable");
      const result = JSON.parse(
        await limitedText(
          response,
          path === "/api/audio/transcribe" ? 256 * 1024 : 7 * 1024 * 1024,
        ),
      );
      this.assertEndpointEpoch(epoch);
      if (signal.aborted || controller.signal.aborted || result?.ok !== true)
        throw new Error("Audio unavailable");
      return result;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      unlisten();
    }
  };
  transcribeAudio = async (dataUrl: string, signal: AbortSignal, epoch: number) => {
    if (
      !/^data:audio\/mp4;base64,[A-Za-z0-9+/]+=*$/.test(dataUrl) ||
      dataUrl.length > Math.ceil((5 * 1024 * 1024 * 4) / 3) + 64
    )
      throw new Error("Invalid audio");
    const result = await this.audioRequest(
      "/api/audio/transcribe",
      { data_url: dataUrl, mime_type: "audio/mp4" },
      signal,
      epoch,
    );
    if (typeof result.transcript !== "string" || result.transcript.length > 20000)
      throw new Error("Invalid transcript");
    return result.transcript as string;
  };
  speakAudio = async (text: string, signal: AbortSignal, epoch: number) => {
    if (!text.trim() || text.length > 4000) throw new Error("Invalid speech text");
    const result = await this.audioRequest("/api/audio/speak", { text }, signal, epoch);
    const mime =
      typeof result.mime_type === "string"
        ? result.mime_type.split(";")[0].trim().toLowerCase()
        : "";
    if (
      ![
        "audio/mpeg",
        "audio/mp3",
        "audio/wav",
        "audio/x-wav",
        "audio/ogg",
        "audio/webm",
        "audio/mp4",
      ].includes(mime) ||
      typeof result.data_url !== "string"
    )
      throw new Error("Invalid audio");
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(result.data_url);
    if (
      !match ||
      match[1].toLowerCase() !== mime ||
      match[2].length % 4 ||
      match[2].length > Math.ceil((5 * 1024 * 1024 * 4) / 3) + 4 ||
      (match[2].length / 4) * 3 - (match[2].endsWith("==") ? 2 : match[2].endsWith("=") ? 1 : 0) >
        5 * 1024 * 1024
    )
      throw new Error("Invalid audio");
    return { mime, base64: match[2] };
  };
  /** Sends something large, outside the connection. The result is only there if Hermes took it. */
  private post = async (
    path: string,
    type: string,
    body: string | Uint8Array,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<{ status: number; result?: any }> => {
    const credentials = this.credentials;
    if (!credentials) throw new Error("Configure the gateway first");
    const epoch = this.endpointEpoch,
      controller = new AbortController(),
      abort = () => controller.abort();
    const unsubscribe = this.subscribe(() => {
      if (this.endpointEpoch !== epoch) abort();
    });
    signal?.addEventListener("abort", abort, { once: true });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      abort();
    }, timeout);
    const check = () => {
      this.assertEndpointEpoch(epoch);
      if (controller.signal.aborted) throw new Error("Upload cancelled");
    };
    try {
      if (signal?.aborted) abort();
      check();
      const response = await fetch(`${credentials.origin}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${credentials.token}`, "Content-Type": type },
        body: body as BodyInit,
        signal: controller.signal,
        redirect: "error",
      });
      check();
      if (!response.ok) return { status: response.status };
      const result = JSON.parse(await limitedText(response, 256 * 1024));
      check();
      return { status: response.status, result };
    } catch (error) {
      throw late ? new Error("The upload took too long.") : error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      unsubscribe();
    }
  };
  uploadImage = async (dataUrl: string, filename: string, signal?: AbortSignal) => {
    const { result } = await this.post(
      "/api/chat/image-upload",
      "application/json",
      JSON.stringify({ data_url: dataUrl, filename }),
      60_000,
      signal,
    );
    if (!result) throw new Error("Image upload failed");
    if (
      typeof result.path !== "string" ||
      !result.path ||
      result.path.length > 8192 ||
      !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(result.mime_type)
    )
      throw new Error("Invalid image upload response");
    return { path: result.path as string, mime: result.mime_type as string };
  };
  dispose = () => {
    this.forgetLaterTries();
    this.flushDrafts();
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = null;
    this.disposed = true;
    this.endpointEpoch++;
    this.pendingCreates.clear();
    this.promotedCreates.clear();
    conversationDiagnostics.setEnabled(false);
    this.diagnosticSubmissions.clear();
    this.imageReads.clear();
    if (this.eventTimer) clearTimeout(this.eventTimer);
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    if (this.listTimer) clearTimeout(this.listTimer);
    this.listTimer = null;
    this.eventTimer = null;
    this.cacheTimer = null;
    this.events = [];
    this.operationVersions.clear();
    this.draftVersions.clear();
    this.draftOperations.clear();
    this.transcriptVersions.clear();
    this.snapshotCutoffs.clear();
    this.cleanup.splice(0).forEach((fn) => fn());
    this.rejectSecrets("Manager disposed");
    this.client?.close();
    this.client = null;
    this.listeners.clear();
    this.voiceListeners.clear();
  };
  private requireClient() {
    if (!this.client) throw new Error("Configure the gateway first");
    return this.client;
  }
}
export const appManager = new AppManager();
function shallowEqual(a: any, b: any) {
  return (
    Object.is(a, b) ||
    (!!a &&
      !!b &&
      typeof a === "object" &&
      typeof b === "object" &&
      Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every((key) => Object.is(a[key], b[key])))
  );
}
export function useAppStore(): AppState;
export function useAppStore<T>(selector: (state: AppState) => T): T;
export function useAppStore<T>(selector?: (state: AppState) => T) {
  const cache = useRef<{ value: T | AppState } | null>(null);
  const getSnapshot = useCallback(() => {
    const state = appManager.getState(),
      value = selector ? selector(state) : state;
    if (cache.current && shallowEqual(cache.current.value, value)) return cache.current.value;
    cache.current = { value };
    return value;
  }, [selector]);
  return useSyncExternalStore(appManager.subscribe, getSnapshot, getSnapshot);
}
export type { AppState, ChatState, SessionRow } from "../types";
