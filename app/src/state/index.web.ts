import { useCallback, useRef, useSyncExternalStore } from "react";
import type { AppState, ChatState } from "../types";
import { emptyChat } from "./reducer";

const image = {
  uri: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Crect width='40' height='40' fill='%239c87ca'/%3E%3C/svg%3E",
  path: "demo-image.png",
  mime: "image/png",
};
let state: AppState = {
  credentialsConfigured: true,
  connection: "ready",
  gatewayUsesTailscale: false,
  vpnActive: null,
  historyTruncated: false,
  error: null,
  activeSessionId: null,
  secureRequest: null,
  sessions: [
    {
      id: "design",
      title: "Design review",
      preview: "Review the latest changes",
      cwd: "/workspace/hermes",
      source: "desktop",
      pinned: true,
    },
    {
      id: "travel",
      title: "Travel planning",
      preview: "Ideas for the weekend",
      cwd: "/workspace/travel",
    },
    { id: "failed", title: "Release notes", preview: "A message needs attention" },
  ],
  pendingSessionTitles: {},
  drafts: { design: "Review the proposed layout", travel: "" },
  chats: {
    design: {
      ...emptyChat(),
      messages: [
        { role: "user", text: "Let's review the design.", row_id: 1 },
        { role: "assistant", text: "What would you like to review?", row_id: 2 },
      ],
    },
    travel: { ...emptyChat(), draftAttachments: [image] },
    failed: {
      ...emptyChat(),
      localMessages: [
        {
          submission_id: "failed-1",
          text: "Prepare release notes",
          status: "failed",
          enqueue_order: 1,
        },
      ],
    },
  },
  outbox: [],
  queuedEdits: [],
};
if (new URLSearchParams(globalThis.location?.search ?? "").get("scenario") === "recovery") {
  state = {
    ...state,
    drafts: { ...state.drafts, "local-text": "A saved local draft" },
    chats: {
      ...state.chats,
      "local-image": { ...emptyChat(), draftAttachments: [image] },
      "local-failed": {
        ...emptyChat(),
        localMessages: [
          {
            submission_id: "local-failed-1",
            text: "Saved failed message",
            status: "failed",
            enqueue_order: 2,
          },
        ],
      },
    },
  };
}
const listeners = new Set<() => void>();
let revision = 0;
const draftVersions = new Map<string, number>();
const update = (next: Partial<AppState>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};
const unavailable = async () => {
  throw new Error("Unavailable in the browser preview");
};
export const appManager = {
  getState: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  subscribeVoiceEvents: () => () => {},
  getEndpointEpoch: () => 0,
  getNavigationRevision: () => revision,
  getConfiguredOrigin: () => "https://preview.invalid",
  assertEndpointEpoch: () => {},
  initialize: async () => {},
  refreshSessions: async () => {},
  retryConnection: unavailable,
  openSession: async (id: string) => {
    revision++;
    update({ activeSessionId: id });
  },
  openLocalRecovery: async (id: string, _expectedEpoch: number) => {
    if (!state.sessions.some((row) => row.id === id)) {
      const chat = state.chats[id] ?? emptyChat();
      update({ chats: { ...state.chats, [id]: { ...chat, localRecovery: true } } });
    }
    await appManager.openSession(id);
  },
  openKnownSession: async (id: string, _expectedEpoch: number) => {
    const chat = state.chats[id];
    if (chat?.localRecovery)
      update({ chats: { ...state.chats, [id]: { ...chat, localRecovery: false } } });
    await appManager.openSession(id);
  },
  goHome: () => {
    revision++;
    update({ activeSessionId: null });
  },
  setDraft: (id: string, value: string) => {
    draftVersions.set(id, (draftVersions.get(id) ?? 0) + 1);
    update({ drafts: { ...state.drafts, [id]: value } });
  },
  replaceDraftIfUnchanged: (id: string, old: string, value: string) => {
    if ((state.drafts[id] ?? "") === old) appManager.setDraft(id, value);
  },
  captureDraft: (id: string) => ({
    epoch: 0,
    version: draftVersions.get(id) ?? 0,
    text: state.drafts[id] ?? "",
  }),
  replaceCapturedDraft: (
    id: string,
    captured: { epoch: number; version: number; text: string },
    value: string,
  ) => {
    if (
      captured.epoch === 0 &&
      captured.version === (draftVersions.get(id) ?? 0) &&
      captured.text === (state.drafts[id] ?? "")
    )
      appManager.setDraft(id, value);
  },
  swapAliasDraft: (id: string, alias: string) => {
    const chat = state.chats[id];
    if (!chat?.draftAlternatives?.includes(alias)) return;
    const drafts = {
      ...state.drafts,
      [id]: state.drafts[alias] ?? "",
      [alias]: state.drafts[id] ?? "",
    };
    draftVersions.set(id, (draftVersions.get(id) ?? 0) + 1);
    draftVersions.set(alias, (draftVersions.get(alias) ?? 0) + 1);
    update({
      drafts,
      chats: {
        ...state.chats,
        [id]: {
          ...chat,
          draftAlternatives: drafts[alias]
            ? chat.draftAlternatives
            : chat.draftAlternatives.filter((value) => value !== alias),
        },
      },
    });
  },
  setDraftAttachments: async (
    id: string,
    attachments: NonNullable<ChatState["draftAttachments"]>,
  ) => {
    const chat = state.chats[id] ?? emptyChat();
    if (attachments.length > 10 && attachments.length >= (chat.draftAttachments?.length ?? 0))
      throw new Error("A prompt can include up to 10 images. Remove images before sending.");
    update({ chats: { ...state.chats, [id]: { ...chat, draftAttachments: attachments } } });
  },
  modelOptions: unavailable,
  getNewChatModelScope: () => "web-fixture",
  getNewChatModelCatalogue: () => null,
  loadNewChatModelCatalogue: unavailable,
  request: unavailable,
  mutate: unavailable,
  send: unavailable,
  createSession: unavailable,
  command: unavailable,
  stop: unavailable,
  setConversationMode: unavailable,
  respondApproval: unavailable,
  respondClarify: unavailable,
  speakAudio: unavailable,
  uploadImage: unavailable,
  cancelQueued: unavailable,
  discardOutbox: unavailable,
  discardQueuedEdit: unavailable,
  findByTitle: unavailable,
  loadEarlier: unavailable,
  readImage: unavailable,
  replaceQueued: unavailable,
  retryOutbox: unavailable,
  retryQueuedEdit: unavailable,
  steer: unavailable,
  steerQueued: unavailable,
};
export function useAppStore(): AppState;
export function useAppStore<T>(selector: (state: AppState) => T): T;
export function useAppStore<T>(selector?: (state: AppState) => T) {
  const cache = useRef<T | AppState | undefined>(undefined);
  const snapshot = useCallback(() => {
    const value = selector ? selector(state) : state;
    const old = cache.current;
    if (
      old &&
      value &&
      typeof old === "object" &&
      typeof value === "object" &&
      Object.keys(old).length === Object.keys(value).length &&
      Object.keys(value).every((key) => Object.is((old as any)[key], (value as any)[key]))
    )
      return old;
    if (Object.is(old, value)) return old;
    cache.current = value;
    return value;
  }, [selector]);
  return useSyncExternalStore(appManager.subscribe, snapshot, snapshot);
}
export type { AppState, ChatState, SessionRow } from "../types";
