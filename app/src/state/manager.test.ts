import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  saved: "",
  fail: false,
  clients: [] as any[],
  secure: new Map<string, string>(),
  failConnect: false,
  failReplace: false,
  rejectReplace: false,
  rejectReason: "",
  replaceReceipt: {} as any,
  replacements: [] as any[],
  transcript: null as null | (() => Promise<any>),
  rejectSubmissionSession: "",
  listCalls: [] as any[],
  storedRows: [] as any[],
  blockWrite: null as null | (() => Promise<void>),
  writeHook: null as null | ((value: string, statement: string[]) => Promise<void>),
  openHook: null as null | (() => Promise<void>),
  wire: [] as any[],
  rows: null as null | Map<string, string>,
  /** The large parts of the chats, while a test looks only at the main row. */
  chatRows: new Map<string, string>(),
  connectHook: null as null | ((client: any) => Promise<void>),
  secureHook: null as null | ((key: string, value: string) => Promise<void>),
  listHook: null as null | ((params: any) => Promise<any>),
  readHook: null as null | ((key: string) => Promise<void>),
  ackReceipt: {} as any,
  receiptResult: {} as any,
  renameHook: null as null | (() => Promise<Record<string, unknown>>),
  vpnSnapshot: null as boolean | null,
  secureAlerts: [] as string[],
  resumeUploads: vi.fn(async () => {}),
  appChange: null as null | ((state: string) => void),
  vpnListener: null as null | ((event: { active: boolean | null; routeChanged?: boolean }) => void),
}));
vi.mock("../components/placeVisitsNative", () => ({
  placeVisitsNative: { resumeUploads: mocks.resumeUploads },
}));
vi.mock("./vpnStatus", () => ({
  vpnStatus: {
    getVpnState: async () => mocks.vpnSnapshot,
    addListener: (_name: string, listener: NonNullable<typeof mocks.vpnListener>) => {
      mocks.vpnListener = listener;
      return {
        remove: () => {
          mocks.vpnListener = null;
        },
      };
    },
  },
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_name: string, listener: (state: string) => void) => {
      mocks.appChange = listener;
    },
  },
}));
vi.mock("@react-native-community/netinfo", () => ({ default: { addEventListener: vi.fn() } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => mocks.secure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    if (mocks.secureHook) await mocks.secureHook(k, v);
    mocks.secure.set(k, v);
  },
  deleteItemAsync: async (k: string) => {
    mocks.secure.delete(k);
  },
}));
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => ({
    execAsync: async () => {},
    getFirstAsync: async (_sql: string, key: string) => {
      if (mocks.readHook) await mocks.readHook(key);
      const value = mocks.rows ? mocks.rows.get(key) : mocks.saved;
      return value ? { value } : null;
    },
    getAllAsync: async (_sql: string, from: string, to: string) =>
      [...(mocks.rows ?? mocks.chatRows)]
        .filter(([key]) => key >= from && key < to)
        .map(([key, value]) => ({ key, value })),
    runAsync: async (sql: string, ...args: string[]) => {
      if (sql.startsWith("DELETE") && sql.includes("key >= ?")) {
        const all = mocks.rows ?? mocks.chatRows;
        for (const key of [...all.keys()]) if (key >= args[0] && key < args[1]) all.delete(key);
        return;
      }
      if (sql.startsWith("DELETE")) {
        for (const key of args) (mocks.rows ?? mocks.chatRows).delete(key);
        return;
      }
      // One statement writes the main row first, then the rows that changed with it.
      if (mocks.writeHook) await mocks.writeHook(args[1], args);
      if (mocks.blockWrite) {
        const block = mocks.blockWrite;
        mocks.blockWrite = null;
        await block();
      }
      if (mocks.fail) throw Error("disk full");
      for (let n = 0; n < args.length; n += 2) {
        const [key, value] = [args[n], args[n + 1]];
        if (key.startsWith("chat:")) (mocks.rows ?? mocks.chatRows).set(key, value);
        else if (!key.startsWith("sessions:")) mocks.saved = value;
        mocks.rows?.set(key, value);
      }
    },
  }),
}));
vi.mock("@hermes-mobile/protocol", () => {
  class JsonRpcGatewayError extends Error {
    readonly code?: number;
    readonly data?: unknown;
    constructor(message: string, options?: { code?: number; data?: unknown }) {
      super(message);
      this.name = "JsonRpcGatewayError";
      this.code = options?.code;
      this.data = options?.data;
    }
  }
  const jsonRpcErrorReason = (error: unknown) =>
    error instanceof JsonRpcGatewayError
      ? (error.data as { reason?: unknown } | undefined)?.reason
      : undefined;
  const UNDELIVERED = new Set(["execution_not_ready", "stale_generation", "unsupported_control"]);
  return {
    randomUUID: () => crypto.randomUUID(),
    JsonRpcGatewayError,
    jsonRpcErrorReason,
    isUndeliveredCorrectionRefusal: (error: unknown) => {
      const reason = jsonRpcErrorReason(error);
      return typeof reason === "string" && UNDELIVERED.has(reason);
    },
    SessionUnavailableError: class extends Error {},
    CanonicalClient: class {
      opts: any;
      connectionState = "offline";
      runtime = {};
      submissions: any[] = [];
      constructor(opts: any) {
        this.opts = opts;
        mocks.clients.push(this);
      }
      async connect() {
        if (mocks.connectHook) await mocks.connectHook(this);
        if (mocks.failConnect) throw Error("dial failed");
        this.connectionState = "ready";
        this.opts.onState?.("ready");
      }
      async openSession(session_id: string) {
        if (mocks.openHook) await mocks.openHook();
        return { session_id, execution_generation: 1 };
      }
      async refreshSession(session_id: string) {
        return {
          session_id,
          execution_generation: 1,
          prompts: [{ prompt_id: "p", choices: ["once", "deny"] }],
        };
      }
      async mutate(_id: string, operation: string) {
        if (operation === "rename") return mocks.renameHook?.();
        throw new Error("Unexpected mutation");
      }
      async request(method: string, params: any) {
        if (method === "approval.respond") mocks.wire.push({ method, params });
        if (method === "session.list") {
          mocks.listCalls.push(params);
          if (mocks.listHook) return mocks.listHook(params);
          return { sessions: params.scope === "stored" ? mocks.storedRows : [] };
        }
        if (method === "prompt.receipt") return mocks.receiptResult;
        if (method === "session.transcript" && mocks.transcript) return mocks.transcript();
        if (method === "prompt.replace_queued") {
          mocks.wire.push({ method, params });
          mocks.replacements.push(params);
          if (mocks.rejectReplace) {
            const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
            throw new JsonRpcGatewayError("rejected", {
              code: 4001,
              ...(mocks.rejectReason ? { data: { reason: mocks.rejectReason } } : {}),
            });
          }
          if (mocks.failReplace) throw Error("lost response");
          return mocks.replaceReceipt;
        }
        return {};
      }
      async submit(item: any) {
        mocks.wire.push({ method: "prompt.submit", params: item });
        this.submissions.push(item);
        await this.opts.persistSubmission(item);
        if (mocks.rejectSubmissionSession === item.session_id) {
          const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
          throw new JsonRpcGatewayError("rejected", { code: 4001 });
        }
        await this.opts.acknowledgeSubmission(item, mocks.ackReceipt);
      }
      async detachSession() {}
      close() {}
      reconnectNow = vi.fn(async () => {});
      getSession() {
        return { execution_generation: 1 };
      }
    },
  };
});
vi.mock("../notifications", () => ({
  notifyEvent: vi.fn(async () => {}),
  reconcileSnapshot: vi.fn(async () => {}),
  alertSecureRequest: (origin: string, request: any) => {
    mocks.secureAlerts.push(`${origin} ${request.id}`);
    return () => {
      mocks.secureAlerts.splice(mocks.secureAlerts.indexOf(`${origin} ${request.id}`), 1);
    };
  },
}));
import { AppManager, MAX_AUTO_CONFIRM_PAGES } from "./index";
import { conversationDiagnostics } from "./conversationDiagnostics";
import { VoiceEntryTransaction } from "../components/voiceEntryTransaction";
import { consumeVoiceEntry } from "../components/newSessionIntent";
import { withFiles } from "../components/fileAttachments";

describe("conversation mode mutation", () => {
  it("keeps a send behind the atomic mode mutation while preserving the draft", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    let release!: (value: any) => void;
    const blocked = new Promise<any>((resolve) => {
      release = resolve;
    });
    let payload: any;
    client.mutate = vi.fn(async (_session: string, _operation: string, value: any) => {
      payload = value;
      return blocked;
    });
    manager.setDraft("s", "keep this draft");
    const changing = manager.setConversationMode("s", {
      model: "gpt-6-luna",
      provider: "openai-codex",
      reasoning: "none",
    });
    await flush();
    const sending = manager.send("s", "other message", undefined, { preserveDraft: true });
    await flush();
    expect(manager.getState().outbox).toHaveLength(0);
    expect(manager.getState().drafts.s).toBe("keep this draft");
    expect(payload).toEqual({ model: "gpt-6-luna", provider: "openai-codex", reasoning: "none" });
    release({ status: "deferred" });
    expect(await changing).toEqual({ status: "deferred" });
    await sending;
    expect(manager.getState().drafts.s).toBe("keep this draft");
    manager.dispose();
  });
  it("returns confirmation and propagates failure without changing drafts", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    manager.setDraft("s", "saved");
    client.mutate = vi.fn(async () => ({ status: "confirmation_required", confirm: "token" }));
    const payload = { model: "gpt-6.1-sol", provider: "openai-codex", reasoning: "medium" };
    expect(await manager.setConversationMode("s", payload)).toEqual({
      status: "confirmation_required",
      confirm: "token",
    });
    client.mutate = vi.fn(async () => {
      throw new Error("rejected");
    });
    await expect(manager.setConversationMode("s", payload)).rejects.toThrow("rejected");
    expect(manager.getState().drafts.s).toBe("saved");
    manager.dispose();
  });
  it("lets messages go on when Hermes does not answer a mode change", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    mocks.clients[0].mutate = () => new Promise(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const changing = manager.setConversationMode("s", {
        model: "gpt-6-luna",
        provider: "openai-codex",
        reasoning: "none",
      });
      const refused = expect(changing).rejects.toThrow("did not answer in time");
      const sending = manager.send("s", "hello", undefined, { preserveDraft: true });
      await vi.advanceTimersByTimeAsync(29_000);
      expect(manager.getState().outbox).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1_000);
      await refused;
      await sending;
      expect(manager.getState().chats.s.localMessages).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
    manager.dispose();
  });
  it("rejects a late mutation result after the manager is disposed", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    let release!: (value: any) => void;
    client.mutate = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const changing = manager.setConversationMode("s", {
      model: "gpt-6-luna",
      provider: "openai-codex",
      reasoning: "none",
    });
    await flush();
    manager.dispose();
    release({ status: "applied" });
    await expect(changing).rejects.toThrow("Gateway changed");
  });
  it("does not overtake a saved message awaiting gateway admission", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const submit = client.submit.bind(client);
    client.submit = vi.fn(async (item: any) => {
      await blocked;
      return submit(item);
    });
    client.mutate = vi.fn(async () => ({ status: "applied" }));
    manager.setDraft("s", "keep draft");
    await manager.send("s", "waiting", undefined, { preserveDraft: true });
    await flush();
    expect(manager.getState().outbox).toHaveLength(1);
    await expect(
      manager.setConversationMode("s", {
        model: "gpt-6-luna",
        provider: "openai-codex",
        reasoning: "none",
      }),
    ).rejects.toThrow("pending messages");
    expect(client.mutate).not.toHaveBeenCalled();
    expect(manager.getState().drafts.s).toBe("keep draft");
    release();
    await flush();
    expect(manager.getState().outbox).toHaveLength(0);
    manager.dispose();
  });
});
const cachePayload = (value: string) => {
  const parsed = JSON.parse(value);
  return parsed.payload ?? parsed;
};
// Let pending promise continuations from the mocks settle before checking state.
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
/** Android tells the app that the owner left it, which saves what was typed last. */
const leaveApp = () => mocks.appChange?.("background");
beforeEach(() => {
  mocks.saved = "";
  mocks.fail = false;
  mocks.clients = [];
  mocks.secure.clear();
  mocks.failConnect = false;
  mocks.failReplace = false;
  mocks.rejectReplace = false;
  mocks.rejectReason = "";
  mocks.replaceReceipt = {};
  mocks.replacements = [];
  mocks.transcript = null;
  mocks.rejectSubmissionSession = "";
  mocks.listCalls = [];
  mocks.storedRows = [];
  mocks.blockWrite = null;
  mocks.writeHook = null;
  mocks.openHook = null;
  mocks.wire = [];
  mocks.rows = null;
  mocks.chatRows.clear();
  mocks.connectHook = null;
  mocks.secureHook = null;
  mocks.listHook = null;
  mocks.readHook = null;
  mocks.ackReceipt = {};
  mocks.receiptResult = {};
  mocks.secureAlerts = [];
});
describe("durable outbox", () => {
  it("survives restart offline, retries the same ID, and removes it on receipt", async () => {
    const first = new AppManager();
    await first.initialize();
    first.setDraft("s", "hello");
    await first.send("s");
    const stored = cachePayload(mocks.saved);
    expect(stored.outbox).toHaveLength(1);
    const submissionId = stored.outbox[0].submission_id;
    expect(stored.drafts.s).toBe("");
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const second = new AppManager();
    await second.initialize();
    await flush();
    expect(mocks.clients[0].submissions[0].submission_id).toBe(submissionId);
    expect(second.getState().outbox).toHaveLength(0);
  });
  it("does not transmit when persisting the submission fails", async () => {
    const manager = new AppManager();
    await manager.initialize();
    mocks.fail = true;
    await expect(manager.send("s", "unsaved")).rejects.toThrow("disk full");
    expect(mocks.clients).toHaveLength(0);
    expect(manager.getState().outbox).toHaveLength(0);
    expect(manager.getState().drafts.s).toBe("unsaved");
  });
});

describe("connection lifecycle", () => {
  it.each([true, false])(
    "previews a rename and reconciles the gateway outcome (%s)",
    async (accepted) => {
      mocks.secure.set("hermes.baseUrl", "https://example.test");
      mocks.secure.set("hermes.token", "secret");
      mocks.storedRows = [{ id: "s", title: "Old title" }];
      const manager = new AppManager();
      await manager.initialize();
      await flush();
      let finish!: () => void;
      mocks.renameHook = () =>
        new Promise((resolve, reject) => {
          finish = () => {
            if (accepted) {
              mocks.storedRows = [{ id: "s", title: "New title" }];
              resolve({});
            } else reject(new Error("Rename rejected"));
          };
        });
      try {
        const rename = manager.mutate("s", "rename", { title: " New title " });
        const completion = accepted
          ? expect(rename).resolves.toEqual({})
          : expect(rename).rejects.toThrow("Rename rejected");
        expect(manager.getState().pendingSessionTitles.s).toBe("New title");
        expect(manager.getState().sessions[0]?.title).toBe("Old title");
        await Promise.resolve();
        finish();
        await completion;
        expect(manager.getState().pendingSessionTitles.s).toBeUndefined();
        expect(manager.getState().sessions[0]?.title).toBe(accepted ? "New title" : "Old title");
      } finally {
        mocks.renameHook = null;
        manager.dispose();
      }
    },
  );

  it("replaces a stale transport when a Tailscale VPN appears or is recreated", async () => {
    mocks.secure.set("hermes.baseUrl", "https://gateway.example.ts.net");
    mocks.secure.set("hermes.token", "secret");
    mocks.vpnSnapshot = false;
    mocks.resumeUploads.mockClear();
    const manager = new AppManager();
    try {
      await manager.initialize();
      expect(manager.getState()).toMatchObject({ vpnActive: false, gatewayUsesTailscale: true });
      expect(mocks.resumeUploads).not.toHaveBeenCalled();
      const client = mocks.clients[0];
      mocks.vpnListener?.({ active: null });
      mocks.vpnListener?.({ active: true });
      mocks.vpnListener?.({ active: true });
      expect(client.reconnectNow).toHaveBeenCalledExactlyOnceWith({ networkChanged: true });
      mocks.vpnListener?.({ active: null });
      mocks.vpnListener?.({ active: true, routeChanged: true });
      mocks.vpnListener?.({ active: true });
      expect(client.reconnectNow.mock.calls).toEqual([
        [{ networkChanged: true }],
        [{ networkChanged: true }],
      ]);
      expect(mocks.resumeUploads).toHaveBeenCalledTimes(2);
      // Only Retry may repeat a request that the gateway rejected.
      client.reconnectNow.mockClear();
      client.opts.onState("auth-failed");
      manager.retryConnection();
      expect(client.reconnectNow).toHaveBeenCalledExactlyOnceWith({ manual: true });
    } finally {
      manager.dispose();
      mocks.vpnSnapshot = null;
    }
    expect(mocks.vpnListener).toBeNull();
  });

  it("initializes once and cancels an open secret request when withdrawn", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await Promise.all([manager.initialize(), manager.initialize()]);
    await flush();
    expect(mocks.clients).toHaveLength(1);
    const controller = new AbortController();
    const answer = mocks.clients[0].opts.requestSecret(
      "sudo",
      { prompt: "Password" },
      controller.signal,
    );
    expect(manager.getState().secureRequest?.method).toBe("sudo");
    controller.abort();
    await expect(answer).rejects.toThrow("cancelled");
    expect(manager.getState().secureRequest).toBeNull();
    manager.dispose();
  });
  it("batches stream deltas and tracks a complete turn", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    client.opts.onEvent({ type: "message.start", session_id: "s", payload: {} });
    client.opts.onEvent({ type: "message.delta", session_id: "s", payload: { text: "Hello" } });
    expect(manager.getState().chats.s).toBeUndefined();
    await new Promise((r) => setTimeout(r, 70));
    expect(manager.getState().chats.s.liveText).toBe("Hello");
    manager.dispose();
  });
});

describe("repair: setup and queued edits", () => {
  it("keeps existing credentials and cached draft when authority dial fails", async () => {
    mocks.secure.set("hermes.baseUrl", "https://old.test");
    mocks.secure.set("hermes.token", "old-token");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    manager.setDraft("s", "saved draft");
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    mocks.failConnect = true;
    await expect(
      manager.configure({ baseUrl: "https://new.test", token: "new-token" }),
    ).rejects.toThrow("dial failed");
    expect(JSON.parse(mocks.secure.get("hermes.config.v1")!)).toMatchObject({
      origin: "https://old.test",
      token: "old-token",
    });
    expect(manager.getState().drafts.s).toBe("saved draft");
    manager.dispose();
    vi.unstubAllGlobals();
  });
  it("persists replacement before sending and retries the same ID after restart", async () => {
    const first = new AppManager();
    await first.initialize();
    await first.replaceQueued("s", "a", "edited");
    const saved = cachePayload(mocks.saved).queuedEdits[0];
    expect(saved.text).toBe("edited");
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    mocks.failReplace = true;
    const second = new AppManager();
    await second.initialize();
    await flush();
    expect(mocks.replacements[0].submission_id).toBe(saved.submission_id);
    expect(second.getState().queuedEdits).toHaveLength(1);
    second.dispose();
    mocks.failReplace = false;
    const third = new AppManager();
    await third.initialize();
    await flush();
    expect(mocks.replacements.at(-1).submission_id).toBe(saved.submission_id);
    expect(third.getState().queuedEdits).toHaveLength(0);
    third.dispose();
  });
});

it("marks definitive replacement rejection for recovery without blocking later edits", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.replaceQueued("s", "a", "first");
  await offline.replaceQueued("s", "b", "second");
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.rejectReplace = true;
  const online = new AppManager();
  await online.initialize();
  await flush();
  expect(mocks.replacements).toHaveLength(2);
  expect(online.getState().queuedEdits.every((edit) => !!edit.error)).toBe(true);
  const first = online.getState().queuedEdits[0];
  await online.discardQueuedEdit(first.submission_id);
  expect(online.getState().queuedEdits).toHaveLength(1);
  online.dispose();
});

describe("undo", () => {
  beforeEach(() => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
  });
  const start = async () => {
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    return manager;
  };

  it("brings a refused message back as refused and does not send it", async () => {
    mocks.rejectSubmissionSession = "s";
    const manager = await start();
    await manager.send("s", "refused text");
    await flush();
    const before = manager.getState();
    const item = before.outbox[0];
    expect(item.error).toBeTruthy();
    mocks.rejectSubmissionSession = "";
    mocks.wire = [];
    const undo = (await manager.discardOutbox(item.submission_id))!;
    expect(manager.getState().outbox).toEqual([]);
    await undo();
    await undo(); // a second tap changes nothing
    await flush();
    expect(manager.getState().outbox).toEqual([item]);
    expect(manager.getState().chats.s.localMessages).toEqual(before.chats.s.localMessages);
    expect(mocks.wire).toEqual([]);
    manager.dispose();
    const again = await start();
    expect(again.getState().outbox).toEqual([item]);
    again.dispose();
  });

  it("brings a refused edit back, but not into a deleted chat or another gateway", async () => {
    mocks.storedRows = [{ id: "s", title: "Chat" }];
    mocks.rejectReplace = true;
    const manager = await start();
    await manager.replaceQueued("s", "a", "first");
    await flush();
    const edit = manager.getState().queuedEdits[0];
    expect(edit.error).toBeTruthy();
    await (await manager.discardQueuedEdit(edit.submission_id))!();
    expect(manager.getState().queuedEdits).toEqual([edit]);
    const undo = (await manager.discardQueuedEdit(edit.submission_id))!;
    await manager.forgetSession("s");
    await expect(undo()).rejects.toThrow("no longer available");
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    await expect(undo()).rejects.toThrow();
    expect(manager.getState().queuedEdits).toEqual([]);
    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("returns what Hermes changed also when the list cannot be read afterwards", async () => {
    mocks.storedRows = [{ id: "s", title: "Chat" }];
    const manager = await start();
    mocks.clients.at(-1)!.mutate = async () => ({ branched_session_id: "copy" });
    mocks.listHook = async () => Promise.reject(new Error("busy"));
    expect(await manager.mutate("s", "branch", {})).toEqual({ branched_session_id: "copy" });
    manager.dispose();
  });

  it("archives a chat of a later page at once and puts it back", async () => {
    const page = Array.from({ length: 200 }, (_, n) => ({ id: `p${n}`, last_active_at: 900 - n }));
    const old = { id: "old", title: "Old", last_active_at: 5 };
    let archived = false;
    mocks.listHook = async (params) =>
      params.scope === "live"
        ? { sessions: [] }
        : params.cursor
          ? { sessions: archived ? [] : [old], next_cursor: null }
          : { sessions: page, next_cursor: "more" };
    const manager = await start();
    await manager.loadMoreSessions();
    const has = () => manager.getState().sessions.some((row) => row.id === "old");
    expect(has()).toBe(true);
    const client = mocks.clients.at(-1)!;
    client.mutate = async (_id: string, operation: string, payload: any) => {
      expect(operation).toBe("archive");
      archived = payload.archived;
    };
    const undo = await manager.archiveSession("old");
    await flush();
    expect(archived).toBe(true);
    expect(has()).toBe(false);
    await undo();
    expect(archived).toBe(false);
    expect(has()).toBe(true);
    // The chat is back even if the list cannot be read then.
    const again = await manager.archiveSession("old");
    await flush();
    const list = mocks.listHook!;
    mocks.listHook = async () => Promise.reject(new Error("busy"));
    await again();
    await flush();
    expect(has()).toBe(true);
    mocks.listHook = list;
    await manager.refreshSessions();
    expect(has()).toBe(true);

    client.mutate = async () => Promise.reject(new Error("busy"));
    await expect(manager.archiveSession("old")).rejects.toThrow("busy");
    expect(has()).toBe(true);

    // The same from the list of archived chats, for a chat that this phone never listed.
    client.mutate = async (_id: string, _operation: string, payload: any) => {
      archived = payload.archived;
    };
    const epoch = manager.getEndpointEpoch();
    await manager.unarchiveSession({ id: "found", title: "Found", lastActive: 7 }, epoch);
    expect(archived).toBe(false);
    expect(manager.getState().sessions.find((row) => row.id === "found")).toMatchObject({
      title: "Found",
      last_active_at: 7,
    });
    const fetched = vi.fn(async (_url: string) =>
      Response.json({ sessions: [{ id: "x", title: "X", archived: true }], total: 1 }),
    );
    vi.stubGlobal("fetch", fetched);
    expect(await manager.listArchived(0, epoch)).toEqual({
      chats: [{ id: "x", title: "X", lastActive: null }],
      next: null,
    });
    const found = { id: "found", title: "Found", lastActive: 7 };
    await manager.openArchivedChat(found, epoch);
    expect(manager.getState()).toMatchObject({
      activeSessionId: "found",
      archivedTitles: { found: "Found" },
    });

    // Undo belongs to the gateway of the chat.
    client.mutate = async () => {};
    const late = await manager.archiveSession("old");
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    const other = vi.fn();
    mocks.clients.at(-1)!.mutate = other;
    await expect(late()).rejects.toThrow();
    fetched.mockClear();
    vi.stubGlobal("fetch", fetched);
    await expect(manager.listArchived(0, epoch)).rejects.toThrow();
    expect(fetched).not.toHaveBeenCalled();
    await expect(manager.unarchiveSession(found, epoch)).rejects.toThrow();
    expect(manager.getState().archivedTitles).toEqual({});
    await expect(async () => manager.openArchivedChat(found, epoch)).rejects.toThrow();
    expect(manager.getState().archivedTitles).toEqual({});
    expect(other).not.toHaveBeenCalled();
    manager.dispose();
    vi.unstubAllGlobals();
  });
});

it("older transcript preserves concurrent live delta and settled approval, retaining identical distinct rows", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onSnapshot(
    "s",
    {
      session_id: "s",
      replay_epoch: "e",
      last_sequence: 0,
      execution_generation: 1,
      messages: [{ row_id: 2, role: "user", text: "continue" }],
      prompts: [{ prompt_id: "p" }],
      running: true,
    },
    "resume",
  );
  mocks.transcript = async () => ({
    rows: [{ row_id: 2, role: "user", text: "continue" }],
    next_cursor: "older",
  });
  await manager.openSession("s");
  await flush();
  let resolve!: (v: any) => void;
  mocks.transcript = () =>
    new Promise((r) => {
      resolve = r;
    });
  const loading = manager.loadEarlier("s");
  client.opts.onEvent({
    type: "message.delta",
    session_id: "s",
    replay_epoch: "e",
    seq: 1,
    payload: { text: "stream" },
  });
  client.opts.onEvent({
    type: "approval.settled",
    session_id: "s",
    replay_epoch: "e",
    seq: 2,
    payload: { prompt_id: "p" },
  });
  await new Promise((r) => setTimeout(r, 70));
  resolve({ rows: [{ row_id: 1, role: "user", text: "continue" }], next_cursor: null });
  await loading;
  expect(manager.getState().chats.s.liveText).toBe("stream");
  expect(manager.getState().chats.s.prompts).toEqual([]);
  expect(manager.getState().chats.s.messages).toHaveLength(2);
  manager.dispose();
});
it("snapshot supersedes replayed prompt state and ignores covered held frames while preserving active text", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const snap = {
    session_id: "s",
    replay_epoch: "e",
    last_sequence: 0,
    execution_generation: 1,
    messages: [],
    prompts: [],
    running: true,
  };
  client.opts.onSnapshot("s", snap, "resume");
  client.opts.onEvent({
    type: "approval.request",
    session_id: "s",
    replay_epoch: "e",
    seq: 1,
    payload: { prompt_id: "p" },
  });
  client.opts.onEvent({
    type: "message.delta",
    session_id: "s",
    replay_epoch: "e",
    seq: 2,
    payload: { text: "partial" },
  });
  client.opts.onEvent({
    type: "approval.settled",
    session_id: "s",
    replay_epoch: "e",
    seq: 3,
    payload: { prompt_id: "p" },
  });
  client.opts.onSnapshot("s", { ...snap, last_sequence: 3 }, "resume");
  client.opts.onEvent({
    type: "approval.request",
    session_id: "s",
    replay_epoch: "e",
    seq: 1,
    payload: { prompt_id: "p" },
  });
  await new Promise((r) => setTimeout(r, 70));
  expect(manager.getState().chats.s.prompts).toEqual([]);
  expect(manager.getState().chats.s.liveText).toBe("partial");
  manager.dispose();
});

it("definitive rejection keeps one message recoverable while later sessions send and retry uses same ID", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("bad", "first");
  await offline.send("good", "second");
  const firstId = offline.getState().outbox[0].submission_id;
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.rejectSubmissionSession = "bad";
  const online = new AppManager();
  await online.initialize();
  await flush();
  expect(online.getState().outbox).toHaveLength(1);
  expect(online.getState().outbox[0].submission_id).toBe(firstId);
  expect(online.getState().outbox[0].error).toBeTruthy();
  expect(mocks.clients[0].submissions.map((x: any) => x.session_id)).toEqual(["bad", "good"]);
  mocks.rejectSubmissionSession = "";
  await online.retryOutbox(firstId);
  await flush();
  expect(mocks.clients[0].submissions.at(-1).submission_id).toBe(firstId);
  expect(online.getState().outbox).toHaveLength(0);
  online.dispose();
});

it("offline user turn survives durable acceptance and retires only when its committed row appears", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("s", "hello");
  const local = offline.getState().chats.s.localMessages[0];
  expect(local.text).toBe("hello");
  expect(local.status).toBe("pending");
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const online = new AppManager();
  await online.initialize();
  await flush();
  const client = mocks.clients[0];
  expect(online.getState().outbox).toHaveLength(0);
  expect(online.getState().chats.s.localMessages[0].status).toBe("accepted");
  mocks.transcript = async () => ({
    rows: [{ role: "user", text: "hello", row_id: 123 }],
    next_cursor: null,
  });
  client.opts.onEvent({
    type: "message.complete",
    session_id: "s",
    payload: {
      text: "done",
      persisted_turn: { submission_id: local.submission_id, user_row_id: 123 },
    },
  });
  await flush();
  expect(online.getState().chats.s.localMessages).toHaveLength(0);
  expect(online.getState().chats.s.messages.some((x: any) => x.row_id === 123)).toBe(true);
  online.dispose();
});
it("requests maximum inventory and exposes possible truncation", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.storedRows = Array.from({ length: 200 }, (_, i) => ({ id: String(i) }));
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  expect(manager.getState().historyTruncated).toBe(true);
  expect(mocks.listCalls.find((x) => x.scope === "stored").limit).toBe(200);
  await manager.findByTitle("Exact");
  expect(mocks.listCalls.at(-1)).toEqual({ title: "Exact" });
  manager.dispose();
});

describe("stored chats beyond the first page", () => {
  const all = Array.from({ length: 450 }, (_, n) => ({
    id: `c${n}`,
    title: `Chat ${n}`,
    last_active_at: 10_000 - n,
  }));
  let rows = all;
  /** A gateway that sends pages after a row, as the contract describes, and can search. */
  const gateway = async (params: any) => {
    if (params.scope === "live") return { sessions: [] };
    const from = params.cursor ? rows.findIndex((row) => row.id === params.cursor) + 1 : 0;
    const match = rows.filter((row) => !params.query || row.title.includes(params.query));
    const sessions = match.slice(from, from + params.limit);
    const more = from + params.limit < match.length;
    return { sessions, next_cursor: more ? sessions.at(-1)!.id : null };
  };
  async function connect() {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    return manager;
  }
  const ids = (manager: AppManager) => manager.getState().sessions.map((row) => row.id);

  it("loads every page and keeps the later ones over a refresh", async () => {
    rows = all;
    mocks.listHook = gateway;
    const manager = await connect();
    expect(ids(manager)).toHaveLength(200);
    expect(manager.getState().historyTruncated).toBe(true);
    await Promise.all([manager.loadMoreSessions(), manager.loadMoreSessions()]);
    expect(ids(manager)).toHaveLength(400);
    // A new chat pushes one off the first page, one there was deleted, and one here became active.
    rows = [
      { id: "new", title: "New", last_active_at: 20_000 },
      { ...all[300], last_active_at: 15_000 },
      ...all.filter((_, n) => n !== 5 && n !== 300),
    ];
    await manager.refreshSessions();
    expect(ids(manager)).toHaveLength(400);
    expect(new Set(ids(manager)).size).toBe(400);
    expect(ids(manager).slice(0, 3)).toEqual(["new", "c300", "c0"]);
    expect(ids(manager)).not.toContain("c5");
    expect(ids(manager)).toContain("c199");
    await manager.loadMoreSessions();
    expect(ids(manager)).toEqual(rows.map((row) => row.id));
    expect(manager.getState()).toMatchObject({ sessionCursor: null, historyTruncated: false });
    await manager.refreshSessions();
    expect(ids(manager)).toHaveLength(450);
    expect(manager.getState().historyTruncated).toBe(false);
    // Pulling down reads the list again from its start.
    await manager.reloadSessions();
    expect(ids(manager)).toHaveLength(200);
    expect(manager.getState().sessionCursor).toBe(ids(manager).at(-1));
    manager.dispose();
  });

  it("asks again when a chat was deleted while a page was loading", async () => {
    rows = all;
    mocks.listHook = gateway;
    const manager = await connect();
    let first = true;
    mocks.listHook = async (params) => {
      const answer = await gateway(params);
      if (first && params.cursor) {
        first = false;
        rows = all.filter((row) => row.id !== "c250");
        await manager.forgetSession("c250");
      }
      return answer;
    };
    await manager.loadMoreSessions();
    expect(ids(manager)).toHaveLength(400);
    expect(ids(manager)).not.toContain("c250");
    manager.dispose();
  });

  it("finds a partial title among all stored chats", async () => {
    rows = all;
    mocks.listHook = gateway;
    const manager = await connect();
    const found = await manager.searchSessions("t 44");
    expect(found.rows.map((row) => row.id)).toEqual([
      "c44",
      ...Array.from({ length: 10 }, (_, n) => `c${440 + n}`),
    ]);
    expect(found.more).toBe(false);
    expect(await manager.searchSessions("t 4")).toMatchObject({ rows: { length: 50 }, more: true });
    manager.dispose();
  });

  it("keeps later chats whatever order the gateway uses", async () => {
    // The order here says nothing about the last activity.
    rows = all.map((row, n) => ({ ...row, last_active_at: 10_000 + ((n * 7_919) % 450) }));
    mocks.listHook = gateway;
    const manager = await connect();
    await manager.loadMoreSessions();
    await manager.loadMoreSessions();
    expect(ids(manager)).toHaveLength(450);
    await manager.refreshSessions();
    await manager.refreshSessions();
    expect(ids(manager)).toHaveLength(450);
    manager.dispose();
  });

  it("copes with a page that repeats chats and with a cursor that does not move", async () => {
    rows = all;
    mocks.listHook = async (params) =>
      params.cursor
        ? { sessions: rows.slice(190, 390), next_cursor: params.cursor }
        : gateway(params);
    const manager = await connect();
    await manager.loadMoreSessions();
    expect(ids(manager)).toEqual(rows.slice(0, 390).map((row) => row.id));
    expect(manager.getState().sessionCursor).toBeNull();
    manager.dispose();
  });

  it("does not use one gateway's place in the list on another", async () => {
    rows = all;
    mocks.listHook = gateway;
    const manager = await connect();
    await manager.loadMoreSessions();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    let answer = () => {};
    const other = Array.from({ length: 200 }, (_, n) => ({ id: `b${n}`, last_active_at: 900 - n }));
    mocks.listHook = (params) =>
      new Promise((resolve) => {
        const page = { sessions: params.scope === "stored" ? other : [], next_cursor: "b-more" };
        const before = answer;
        answer = () => (before(), resolve(page));
      });
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    mocks.listCalls = [];
    await manager.loadMoreSessions(); // the new gateway has not said that it has pages
    expect(mocks.listCalls.filter((call: any) => call.cursor)).toEqual([]);
    answer();
    await flush();
    expect(ids(manager)).toEqual(other.map((row) => row.id));
    expect(manager.getState().sessionCursor).toBe("b-more");
    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("offers no pages on an older gateway", async () => {
    rows = all;
    mocks.listHook = gateway;
    const manager = await connect();
    await manager.loadMoreSessions();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    const old = Array.from({ length: 200 }, (_, n) => ({ id: `old${n}` }));
    mocks.listHook = async (params) => ({ sessions: params.scope === "stored" ? old : [] });
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    await flush();
    expect(ids(manager)).toHaveLength(200);
    expect(manager.getState()).toMatchObject({ sessionCursor: null, historyTruncated: true });
    mocks.listCalls = [];
    await manager.loadMoreSessions();
    expect(mocks.listCalls).toEqual([]);
    manager.dispose();
    vi.unstubAllGlobals();
  });
});

it("does not clear newly typed draft after delayed action or sending different text", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "newer text");
  manager.replaceDraftIfUnchanged("s", "old captured text", "");
  expect(manager.getState().drafts.s).toBe("newer text");
  await manager.send("s", "expanded command");
  expect(manager.getState().drafts.s).toBe("newer text");
  manager.replaceDraftIfUnchanged("s", "newer text", "replacement");
  expect(manager.getState().drafts.s).toBe("replacement");
  manager.dispose();
});

it("failed discard rollback retains concurrent outbox send in memory and storage", async () => {
  const manager = new AppManager();
  await manager.initialize();
  await manager.send("s", "first");
  const firstId = manager.getState().outbox[0].submission_id;
  let reject!: (e: Error) => void;
  mocks.blockWrite = () =>
    new Promise((_resolve, r) => {
      reject = r;
    });
  const discarding = manager.discardOutbox(firstId);
  await flush();
  const sending = manager.send("s", "second");
  reject(Error("disk full"));
  await expect(discarding).rejects.toThrow("disk full");
  await sending;
  expect(manager.getState().outbox.map((x) => x.text)).toEqual(["first", "second"]);
  expect(cachePayload(mocks.saved).outbox.map((x: any) => x.text)).toEqual(["first", "second"]);
  manager.dispose();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const online = new AppManager();
  await online.initialize();
  await flush();
  expect(mocks.clients[0].submissions.map((x: any) => x.text)).toEqual(["first", "second"]);
  online.dispose();
});
it("failed retry rollback retains concurrent queued edit in memory and storage", async () => {
  const manager = new AppManager();
  await manager.initialize();
  await manager.replaceQueued("s", "a", "first");
  const id = manager.getState().queuedEdits[0].submission_id;
  let reject!: (e: Error) => void;
  mocks.blockWrite = () =>
    new Promise((_resolve, r) => {
      reject = r;
    });
  const retrying = manager.retryQueuedEdit(id);
  await flush();
  const adding = manager.replaceQueued("s", "b", "second");
  reject(Error("disk full"));
  await expect(retrying).rejects.toThrow("disk full");
  await adding;
  expect(
    manager
      .getState()
      .queuedEdits.map((x) => x.text)
      .sort(),
  ).toEqual(["first", "second"]);
  expect(
    cachePayload(mocks.saved)
      .queuedEdits.map((x: any) => x.text)
      .sort(),
  ).toEqual(["first", "second"]);
  manager.dispose();
});
it("failed send save does not overwrite a draft typed while the write was pending", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "old");
  await flush();
  let reject!: (e: Error) => void;
  mocks.blockWrite = () =>
    new Promise((_resolve, r) => {
      reject = r;
    });
  const sending = manager.send("s");
  await flush();
  manager.setDraft("s", "new");
  reject(Error("disk full"));
  await expect(sending).rejects.toThrow("disk full");
  expect(manager.getState().drafts.s).toBe("new");
  expect(cachePayload(mocks.saved).drafts.s).toBe("new");
  manager.dispose();
});

it("failed queued edit discard restores its original position before newer edits", async () => {
  const manager = new AppManager();
  await manager.initialize();
  await manager.replaceQueued("s", "a", "first");
  const id = manager.getState().queuedEdits[0].submission_id;
  let reject!: (e: Error) => void;
  mocks.blockWrite = () =>
    new Promise((_resolve, r) => {
      reject = r;
    });
  const discard = manager.discardQueuedEdit(id);
  await flush();
  const add = manager.replaceQueued("s", "b", "second");
  reject(Error("disk full"));
  await expect(discard).rejects.toThrow("disk full");
  await add;
  expect(manager.getState().queuedEdits.map((x) => x.text)).toEqual(["first", "second"]);
  expect(cachePayload(mocks.saved).queuedEdits.map((x: any) => x.text)).toEqual([
    "first",
    "second",
  ]);
  manager.dispose();
});

it("overlapping failed discards preserve actual online FIFO and exact submit keys", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("s", "A");
  await offline.send("s", "B");
  const ids = offline.getState().outbox.map((x) => x.submission_id);
  offline.dispose();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  let releaseOpen!: () => void;
  mocks.openHook = () =>
    new Promise((r) => {
      releaseOpen = r;
    });
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let rejectA!: (e: Error) => void, rejectB!: (e: Error) => void;
  let first = true,
    second = true;
  mocks.writeHook = async (value) => {
    const texts = cachePayload(value).outbox.map((x: any) => x.text);
    if (first && !texts.includes("A")) {
      first = false;
      await new Promise((_r, j) => {
        rejectA = j;
      });
    } else if (second && texts.includes("A") && !texts.includes("B")) {
      second = false;
      await new Promise((_r, j) => {
        rejectB = j;
      });
    }
  };
  const a = manager.discardOutbox(ids[0]);
  const b = manager.discardOutbox(ids[1]);
  const c = manager.send("s", "C");
  await flush();
  releaseOpen();
  await flush();
  expect(mocks.wire).toHaveLength(0);
  rejectA(Error("disk full"));
  await expect(a).rejects.toThrow();
  await flush();
  expect(mocks.wire).toHaveLength(0);
  rejectB(Error("disk full"));
  await expect(b).rejects.toThrow();
  await c;
  mocks.writeHook = null;
  mocks.openHook = null;
  await flush();
  expect(mocks.wire.map((x) => x.params.text)).toEqual(["A", "B", "C"]);
  for (const call of mocks.wire)
    expect(Object.keys(call.params).sort()).toEqual(["session_id", "submission_id", "text"]);
  manager.dispose();
});
it("merged queue sends earlier queued edit before later prompt with exact wire keys", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.replaceQueued("s", "admission", "edited");
  await offline.send("s", "later");
  offline.dispose();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  expect(mocks.wire.map((x) => x.method)).toEqual(["prompt.replace_queued", "prompt.submit"]);
  expect(Object.keys(mocks.wire[0].params).sort()).toEqual([
    "admission_id",
    "session_id",
    "submission_id",
    "text",
  ]);
  expect(Object.keys(mocks.wire[1].params).sort()).toEqual(["session_id", "submission_id", "text"]);
  manager.dispose();
});
it("legacy queues migrate to stable persisted ordinals preserving prior effective order", async () => {
  mocks.saved = JSON.stringify({
    outbox: [{ session_id: "s", submission_id: "a", text: "first" }],
    queuedEdits: [{ session_id: "s", admission_id: "q", submission_id: "b", text: "second" }],
    chats: {},
    drafts: {},
    sessions: [],
  });
  const manager = new AppManager();
  await manager.initialize();
  const cache = cachePayload(mocks.saved);
  expect(cache.outbox[0].enqueue_order).toBeLessThan(cache.queuedEdits[0].enqueue_order);
  expect(cache.nextOrdinal).toBeGreaterThan(cache.queuedEdits[0].enqueue_order);
  manager.dispose();
});
it("ack persistence failure restores same ordered item for idempotent retry", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("s", "first");
  await offline.send("s", "second");
  const first = offline.getState().outbox[0];
  offline.dispose();
  let rejected = false;
  mocks.writeHook = async (value) => {
    if (!rejected && cachePayload(value).outbox.length === 1) {
      rejected = true;
      throw Error("disk full");
    }
  };
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  expect(manager.getState().outbox.map((x) => x.text)).toEqual(["first", "second"]);
  expect(manager.getState().outbox[0].enqueue_order).toBe(first.enqueue_order);
  mocks.writeHook = null;
  manager.dispose();
  const restarted = new AppManager();
  await restarted.initialize();
  await flush();
  expect(mocks.wire.filter((x) => x.params.submission_id === first.submission_id)).toHaveLength(2);
  expect(mocks.wire.at(-1).params.text).toBe("second");
  restarted.dispose();
});

it("reselects after open and never dispatches an item discarded during that await", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("s", "discard");
  await offline.send("s", "keep");
  const id = offline.getState().outbox[0].submission_id;
  offline.dispose();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  let release!: () => void;
  let first = true;
  mocks.openHook = () =>
    first
      ? ((first = false),
        new Promise<void>((r) => {
          release = r;
        }))
      : Promise.resolve();
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  await manager.discardOutbox(id);
  release();
  await flush();
  expect(mocks.wire.map((x) => x.params.text)).toEqual(["keep"]);
  manager.dispose();
});
it("failed queued edit enqueue cannot be resurrected by a later successful enqueue", async () => {
  const manager = new AppManager();
  await manager.initialize();
  let reject!: (e: Error) => void;
  mocks.blockWrite = () =>
    new Promise((_r, j) => {
      reject = j;
    });
  const a = manager.replaceQueued("s", "a", "failed");
  await flush();
  const b = manager.replaceQueued("s", "b", "saved");
  reject(Error("disk full"));
  await expect(a).rejects.toThrow();
  await b;
  expect(manager.getState().queuedEdits.map((x) => x.text)).toEqual(["saved"]);
  expect(cachePayload(mocks.saved).queuedEdits.map((x: any) => x.text)).toEqual(["saved"]);
  manager.dispose();
});
it("post-open barrier waits for mutations queued while an earlier mutation is pending", async () => {
  const offline = new AppManager();
  await offline.initialize();
  await offline.send("s", "A");
  await offline.send("s", "B");
  const ids = offline.getState().outbox.map((x) => x.submission_id);
  offline.dispose();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  let releaseOpen!: () => void;
  let first = true;
  mocks.openHook = () =>
    first
      ? ((first = false),
        new Promise<void>((r) => {
          releaseOpen = r;
        }))
      : Promise.resolve();
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let releaseWrite!: () => void;
  mocks.blockWrite = () =>
    new Promise<void>((r) => {
      releaseWrite = r;
    });
  const firstDiscard = manager.discardOutbox(ids[1]);
  await flush();
  releaseOpen();
  await flush();
  const secondDiscard = manager.discardOutbox(ids[0]);
  releaseWrite();
  await Promise.all([firstDiscard, secondDiscard]);
  await flush();
  expect(mocks.wire).toHaveLength(0);
  manager.dispose();
});

it("keeps client credentials bound and refuses switching after a draft appears during candidate validation", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  let release!: () => void;
  mocks.connectHook = (client) =>
    client === old
      ? Promise.resolve()
      : new Promise<void>((r) => {
          release = r;
        });
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  const switching = manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  await flush();
  manager.setDraft("s", "keep this");
  release();
  await expect(switching).rejects.toThrow("Resolve drafts");
  expect(await old.opts.getToken()).toBe("fixture-a");
  expect(manager.getState().drafts.s).toBe("keep this");
  expect(JSON.parse(mocks.secure.get("hermes.config.v1")!).origin).toBe("https://a.test");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("rejects an already aborted secret without superseding an existing request", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0],
    first = new AbortController(),
    cancelled = new AbortController();
  const pending = client.opts.requestSecret("sudo", { prompt: "first" }, first.signal);
  cancelled.abort();
  await expect(client.opts.requestSecret("secret", {}, cancelled.signal)).rejects.toThrow(
    "cancelled",
  );
  expect(manager.getState().secureRequest?.params.prompt).toBe("first");
  manager.answerSecret(manager.getState().secureRequest!, "answer");
  await expect(pending).resolves.toBe("answer");
  manager.dispose();
});
it("ignores an older transcript response after a newer completion", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const waiting: Array<(v: any) => void> = [];
  mocks.transcript = () => new Promise((r) => waiting.push(r));
  client.opts.onEvent({ type: "message.complete", session_id: "s", payload: {} });
  client.opts.onEvent({ type: "message.complete", session_id: "s", payload: {} });
  waiting[1]({ rows: [{ row_id: 1 }, { row_id: 2 }] });
  await flush();
  waiting[0]({ rows: [{ row_id: 1 }] });
  await flush();
  expect(manager.getState().chats.s.messages).toEqual([{ row_id: 1 }, { row_id: 2 }]);
  manager.dispose();
});
it("does not fall back to legacy credentials when the new envelope is malformed", async () => {
  mocks.secure.set("hermes.config.v1", "invalid");
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  expect(mocks.clients).toHaveLength(0);
  expect(manager.getState().credentialsConfigured).toBe(false);
  manager.dispose();
});

it("persists a draft typed for the old gateway during the credential commit", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let release!: () => void;
  mocks.secureHook = async (key, value) => {
    if (key === "hermes.config.v1" && JSON.parse(value).origin === "https://b.test")
      await new Promise<void>((r) => {
        release = r;
      });
  };
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  const switching = manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  await flush();
  for (const text of ["typed", "typed during", "typed during commit"])
    manager.setDraft("old-session", text);
  release();
  await switching;
  expect(cachePayload(mocks.rows.get("state:https://a.test")!).drafts["old-session"]).toBe(
    "typed during commit",
  );
  expect(manager.getState().drafts["old-session"]).toBeUndefined();
  manager.dispose();
  vi.unstubAllGlobals();
});

it("late alias resolution preserves the newer selection and moves an unconflicted draft", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let release!: (v: any) => void;
  client.openSession = (session_id: string) =>
    session_id === "alias"
      ? new Promise((r) => {
          release = r;
        })
      : Promise.resolve({ session_id });
  manager.setDraft("alias", "unfinished");
  const first = manager.openSession("alias");
  await flush();
  await manager.openSession("later");
  release({ session_id: "owner" });
  await first;
  expect(manager.getState().activeSessionId).toBe("later");
  expect(manager.getState().drafts.owner).toBe("unfinished");
  manager.dispose();
});

it("opens saved Desktop turns under the resolved owner even when the local cache write fails", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  mocks.storedRows = [{ id: "desktop-root", session_id: "desktop-tip", source: "desktop" }];
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const desktop = manager.getState().sessions[0];
  const client = mocks.clients[0];
  const saved = [
    { role: "user", text: "Saved question", row_id: 1 },
    { role: "assistant", text: "Saved answer", row_id: 2 },
  ];
  client.openSession = vi.fn(async (requested: string) => {
    const session_id = requested === "desktop-tip" ? "desktop-owner" : requested;
    const snapshot = {
      session_id,
      replay_epoch: "fixture",
      last_sequence: 2,
      execution_generation: 1,
      display_messages: requested === "desktop-tip" ? saved : [],
      messages: [],
    };
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  });
  mocks.fail = true;
  await expect(manager.openSession(desktop.id)).resolves.toBe("desktop-owner");
  const state = manager.getState();
  expect(state.activeSessionId).toBe("desktop-owner");
  expect(state.chats[state.activeSessionId!].messages).toEqual(saved);
  expect(state.historyOpenError).toBe(false);
  expect(state.error).toBe("Could not cache this chat on the phone.");
  expect(mocks.wire).toEqual([]);

  mocks.fail = false;
  await manager.openSession("empty");
  expect(manager.getState().chats.empty.messages).toEqual([]);
  expect(manager.getState().historyOpenError).toBe(false);
  manager.dispose();
});

it("marks a failed resume separately from an empty chat and ignores a stale failure", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let rejectOld!: (error: Error) => void;
  client.openSession = vi.fn(async (session_id: string) => {
    if (session_id === "old") return new Promise((_, reject) => (rejectOld = reject));
    if (session_id === "failed") throw new Error("resume failed");
    const snapshot = { session_id, replay_epoch: "fixture", last_sequence: 0, messages: [] };
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  });

  await expect(manager.openSession("failed")).rejects.toThrow("resume failed");
  expect(manager.getState().historyOpenError).toBe(true);
  const old = manager.openSession("old");
  await manager.openSession("empty");
  rejectOld(new Error("stale failure"));
  await expect(old).rejects.toThrow("stale failure");
  expect(manager.getState().activeSessionId).toBe("empty");
  expect(manager.getState().chats.empty.messages).toEqual([]);
  expect(manager.getState().historyOpenError).toBe(false);
  manager.dispose();
});

it("rehydrates Desktop turns when the app has evicted a still-attached chat", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  mocks.storedRows = [{ id: "desktop", source: "desktop" }];
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const attached = new Map();
  const saved = [
    { role: "user", text: "Saved question" },
    { role: "assistant", text: "Saved answer" },
  ];
  const resume = async (session_id: string) => {
    const snapshot = {
      session_id,
      replay_epoch: "fixture",
      last_sequence: 2,
      execution_generation: 1,
      display_messages: session_id === "desktop" ? saved : [],
    };
    attached.set(session_id, snapshot);
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  };
  client.openSession = async (id: string) => attached.get(id) ?? resume(id);
  client.getSession = (id: string) => attached.get(id);
  client.detachSession = async (id: string) => attached.delete(id);
  client.refreshSession = vi.fn(resume);
  client.mutate = async () => ({});

  for (let index = 0; index < 8; index++) await manager.openSession(`recent-${index}`);
  await manager.mutate("desktop", "sidebar", { pinned: true });
  await manager.openSession("recent-7");
  expect(manager.getState().chats.desktop).toBeUndefined();
  expect(client.getSession("desktop")).toBeDefined();

  await manager.openSession("desktop");
  expect(manager.getState().activeSessionId).toBe("desktop");
  expect(manager.getState().chats.desktop?.messages).toEqual(saved);
  expect(client.refreshSession).toHaveBeenCalledWith("desktop");
  expect(mocks.wire).toEqual([]);
  manager.dispose();
});
it("keeps a chat open when another ID of it is one too many", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const open = new Map<string, any>();
  let merged = false;
  const nameOf = (id: string) => (merged && id === "tip" ? "owner" : id);
  client.openSession = async (id: string) => {
    const snapshot = { session_id: id, messages: [], revision: 1, execution_generation: 1 };
    open.set(id, snapshot);
    client.opts.onSnapshot(id, snapshot, "resume");
    return snapshot;
  };
  client.getSession = (id: string) => open.get(nameOf(id));
  client.detachSession = vi.fn(async (id: string) => void open.delete(nameOf(id)));

  await manager.openSession("tip");
  await manager.openSession("owner");
  merged = true;
  for (let index = 0; index < 7; index++) await manager.openSession(`other-${index}`);
  expect(client.detachSession).not.toHaveBeenCalled();
  expect(client.getSession("owner")).toBeDefined();
  // The owner itself is next.
  await manager.openSession("other-7");
  expect(client.detachSession.mock.calls).toEqual([["owner"]]);
  manager.dispose();
});
it("confirms an older page when opening a chat, then stops requesting pages at the end", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const messages = [{ row_id: 2, text: "Full snapshot row" }, { row_id: 3 }];
  client.openSession = async (session_id: string) => {
    const snapshot = { session_id, messages };
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  };
  const request = client.request.bind(client);
  const transcript = vi.fn(async ({ cursor }: { cursor?: string }) =>
    cursor === "older"
      ? {
          rows: [{ row_id: 1 }, { row_kind: "compaction", row_id: 2 }, { row_id: 2 }],
          next_cursor: null,
        }
      : { rows: [{ row_id: 2, truncated: true }, { row_id: 3 }], next_cursor: "older" },
  );
  client.request = (method: string, params: any) =>
    method === "session.transcript" ? transcript(params) : request(method, params);
  try {
    await manager.openSession("s");
    await flush();
    expect(manager.getState().chats.s.cursor).toBe("older");
    expect(manager.getState().chats.s.messages).toEqual(messages);
    await manager.loadEarlier("s");
    expect(manager.getState().chats.s.messages).toEqual([
      { row_id: 1 },
      { row_kind: "compaction", row_id: 2 },
      ...messages,
    ]);
    expect(manager.getState().chats.s.cursor).toBeNull();
    await manager.loadEarlier("s");
    expect(transcript.mock.calls.map(([params]) => params.cursor)).toEqual([undefined, "older"]);
  } finally {
    manager.dispose();
  }
});

it("snapshot invalidates a history cursor whose rows were replaced", async () => {
  const { emptyChat, snapshotChat } = await import("./reducer");
  const chat = { ...emptyChat(), cursor: "old-cursor", messages: [{ row_id: 1 }, { row_id: 2 }] };
  expect(
    snapshotChat({ session_id: "s", messages: [{ row_id: 2 }] } as any, chat).cursor,
  ).toBeUndefined();
});

it("aligns the cursor to the resumed rows, supports retry, and keeps exhausted history after a capped live refresh", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const rows = (...ids: number[]) => ids.map((row_id) => ({ row_id }));
  const fullRow = { row_id: 5, text: "Full large reply" };
  const messages = [...rows(2, 3, 4), fullRow];
  client.openSession = async (session_id: string) => {
    const snapshot = { session_id, messages };
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  };
  let completed = false;
  let fail = true;
  const request = client.request.bind(client);
  const transcript = vi.fn(async ({ cursor }: { cursor?: string }) => {
    if (cursor === "middle") return { rows: rows(2, 3), next_cursor: "oldest" };
    if (cursor === "oldest") {
      if (fail) throw Error("temporary failure");
      return { rows: rows(1), next_cursor: null };
    }
    return {
      rows: completed ? [{ row_id: 5, truncated: true }, ...rows(6)] : rows(4, 5),
      next_cursor: "middle",
      reset: true,
    };
  });
  client.request = (method: string, params: any) =>
    method === "session.transcript" ? transcript(params) : request(method, params);
  try {
    await manager.openSession("s");
    await flush();
    expect(transcript.mock.calls.map(([params]) => params.cursor)).toEqual([undefined, "middle"]);
    expect(manager.getState().chats.s).toMatchObject({ messages, cursor: "oldest" });
    await expect(manager.loadEarlier("s")).rejects.toThrow("temporary failure");
    expect(manager.getState().chats.s.cursor).toBe("oldest");
    fail = false;
    await manager.loadEarlier("s");
    completed = true;
    client.opts.onEvent({
      type: "message.complete",
      session_id: "s",
      payload: { text: "new reply", persisted_turn: { final_assistant_row_id: 6 } },
    });
    await flush();
    expect(manager.getState().chats.s).toMatchObject({
      messages: [...rows(1, 2, 3, 4), fullRow, ...rows(6)],
      cursor: null,
    });
  } finally {
    manager.dispose();
  }
});

it("ignores availability reads after navigation and a reconnect snapshot, and preserves history on failure", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const snapshot = (session_id: string, row_id: number) => ({ session_id, messages: [{ row_id }] });
  client.openSession = async (session_id: string) => {
    const result = snapshot(session_id, 1);
    client.opts.onSnapshot(session_id, result, "resume");
    return result;
  };
  const pending: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  mocks.transcript = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  try {
    await manager.openSession("a");
    expect(manager.getState().chats.a.cursor).toBeUndefined();
    await manager.openSession("b");
    pending[0].resolve({ rows: [{ row_id: 1 }], next_cursor: "stale-a" });
    client.opts.onState("reconnecting");
    client.opts.onSnapshot("b", snapshot("b", 2), "rebuild");
    pending[1].resolve({ rows: [{ row_id: 1 }], next_cursor: "stale-b" });
    await flush();
    expect(manager.getState().chats.a.cursor).toBeUndefined();
    expect(manager.getState().chats.b).toMatchObject({
      messages: [{ row_id: 2 }],
      cursor: undefined,
    });
    client.openSession = async () => snapshot("b", 2);
    client.opts.onState("ready");
    await flush();
    pending[2].reject(Error("unavailable"));
    await flush();
    expect(manager.getState().chats.b).toMatchObject({
      messages: [{ row_id: 2 }],
      cursor: undefined,
      transcriptIncomplete: true,
      transcriptSyncError: "unavailable",
    });
    expect(manager.getState().historyOpenError).toBe(false);
    const retry = manager.loadEarlier("b");
    expect(pending).toHaveLength(4);
    pending[3].resolve({ rows: [{ row_id: 2 }], next_cursor: null });
    await retry;
    expect(manager.getState().chats.b).toMatchObject({
      messages: [{ row_id: 2 }],
      cursor: null,
      transcriptIncomplete: false,
      transcriptSyncError: null,
    });
  } finally {
    manager.dispose();
  }
});

it("rechecks a confirmed cursor after reconnect and ignores a completion read after navigating away", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const snapshot = { session_id: "s", messages: [{ row_id: 1 }] };
  client.opts.onSnapshot("s", snapshot, "resume");
  mocks.transcript = async () => ({ rows: snapshot.messages, next_cursor: "old" });
  try {
    await manager.openSession("s");
    await flush();
    expect(manager.getState().chats.s.cursor).toBe("old");

    const pending: ((value: unknown) => void)[] = [];
    mocks.transcript = () => new Promise((resolve) => pending.push(resolve));
    client.opts.onState("reconnecting");
    client.opts.onState("ready");
    await flush();
    expect(manager.getState().chats.s.cursor).toBeUndefined();
    expect(pending).toHaveLength(1);

    client.opts.onEvent({ type: "message.complete", session_id: "s", payload: {} });
    await manager.openSession("other");
    expect(pending).toHaveLength(2);
    for (const finish of pending) finish({ rows: snapshot.messages, next_cursor: "stale" });
    await flush();
    expect(manager.getState().chats.s.cursor).toBeUndefined();
    client.opts.onEvent({ type: "message.complete", session_id: "s", payload: {} });
    expect(pending).toHaveLength(3);
    mocks.transcript = async () => ({ rows: snapshot.messages, next_cursor: "fresh" });
    await manager.openSession("s");
    await flush();
    pending[2]({ rows: snapshot.messages, next_cursor: "inactive" });
    await flush();
    expect(manager.getState().chats.s.cursor).toBe("fresh");
  } finally {
    manager.dispose();
  }
});

it("discards a completion refresh reset that arrives after a session switch", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const messages = [{ row_id: 1 }];
  client.opts.onSnapshot("s", { session_id: "s", messages }, "resume");
  mocks.transcript = async () => ({ rows: messages, next_cursor: "older" });
  try {
    await manager.openSession("s");
    await flush();
    expect(manager.getState().chats.s.cursor).toBe("older");
    let resolve!: (value: unknown) => void;
    mocks.transcript = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ row_id: 4 }], next_cursor: "missing-overlap" })
      .mockImplementationOnce(() => new Promise((finish) => (resolve = finish)));
    client.opts.onEvent({ type: "message.complete", session_id: "s", payload: {} });
    await flush();
    await manager.openSession("other");
    resolve({ rows: [{ row_id: 9 }], next_cursor: "reset", reset: true });
    await flush();
    expect(manager.getState().chats.s).toMatchObject({ messages, cursor: "older" });
  } finally {
    manager.dispose();
  }
});

it("resets transcript history when the server rejects a paging cursor", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onSnapshot(
    "s",
    {
      session_id: "s",
      replay_epoch: "e",
      last_sequence: 0,
      execution_generation: 1,
      messages: [{ row_id: 1 }],
      running: false,
    },
    "resume",
  );
  mocks.transcript = async () => ({ rows: [{ row_id: 1 }], next_cursor: "older" });
  await manager.openSession("s");
  await flush();
  mocks.transcript = async () => ({ rows: [{ row_id: 9 }], next_cursor: "fresh", reset: true });
  await manager.loadEarlier("s");
  expect(manager.getState().chats.s.messages).toEqual([{ row_id: 9 }]);
  expect(manager.getState().chats.s.cursor).toBe("fresh");
  manager.dispose();
});

it("binds a first-setup draft typed while credentials are committing", async () => {
  mocks.rows = new Map();
  const manager = new AppManager();
  await manager.initialize();
  let release!: () => void;
  mocks.secureHook = async (key) => {
    if (key === "hermes.config.v1")
      await new Promise<void>((r) => {
        release = r;
      });
  };
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  const setup = manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  await flush();
  manager.setDraft("s", "late first draft");
  release();
  await setup;
  expect(cachePayload(mocks.rows.get("state:https://a.test")!).drafts.s).toBe("late first draft");
  manager.dispose();
  vi.unstubAllGlobals();
});

it("refuses a cross-gateway switch when an offline A submission is queued during B authentication", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  old.opts.onState("offline");
  let release!: () => void;
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise((r) => {
        release = () => r({ ok: true } as Response);
      }),
  );
  const switching = manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  await flush();
  await manager.send("a-session", "A only");
  release();
  await expect(switching).rejects.toThrow("Resolve drafts");
  expect(manager.getState().outbox[0].text).toBe("A only");
  expect(mocks.wire).toEqual([]);
  expect(await old.opts.getToken()).toBe("fixture-a");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("ignores late old inventory and acknowledgement after a gateway switch", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  const pending: Array<(value: any) => void> = [];
  mocks.listHook = () => new Promise((r) => pending.push(r));
  const refresh = manager.refreshSessions();
  await flush();
  mocks.listHook = null;
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  for (const resolve of pending) resolve({ sessions: [{ id: "old-session" }] });
  await expect(refresh).rejects.toThrow("Gateway changed");
  await expect(
    old.opts.acknowledgeSubmission({ session_id: "s", submission_id: "old" }, {}),
  ).rejects.toThrow("Gateway changed");
  expect(manager.getState().sessions.some((x) => x.id === "old-session")).toBe(false);
  manager.dispose();
  vi.unstubAllGlobals();
});
it("rejects overlapping setups and preserves A after secure storage failure", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let release!: () => void;
  mocks.secureHook = async (_key, value) => {
    if (JSON.parse(value).origin === "https://b.test") {
      await new Promise<void>((r) => {
        release = r;
      });
      throw Error("secure failed");
    }
  };
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  const first = manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  await flush();
  await expect(
    manager.configure({ baseUrl: "https://c.test", token: "fixture-c" }),
  ).rejects.toThrow("already in progress");
  release();
  await expect(first).rejects.toThrow("secure failed");
  expect(JSON.parse(mocks.secure.get("hermes.config.v1")!).origin).toBe("https://a.test");
  expect(manager.getState().credentialsConfigured).toBe(true);
  manager.dispose();
  vi.unstubAllGlobals();
});
it("retains failed source writes independently for two gateway origins", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  let release!: () => void;
  let target = "https://b.test";
  mocks.secureHook = async (_key, value) => {
    if (JSON.parse(value).origin === target)
      await new Promise<void>((r) => {
        release = r;
      });
  };
  let failA = false,
    failB = false;
  mocks.writeHook = async (value) => {
    const c = JSON.parse(value);
    if ((failA && c.origin === "https://a.test") || (failB && c.origin === "https://b.test"))
      throw Error("disk full");
  };
  const first = manager.configure({ baseUrl: target, token: "fixture-b" });
  await flush();
  failA = true;
  manager.setDraft("a", "draft A");
  await flush();
  release();
  await first;
  target = "https://c.test";
  const second = manager.configure({ baseUrl: target, token: "fixture-c" });
  await flush();
  failB = true;
  manager.setDraft("b", "draft B");
  await flush();
  release();
  await second;
  mocks.writeHook = null;
  mocks.secureHook = null;
  await manager.configure({ baseUrl: "https://a.test", token: "fixture-a" });
  expect(manager.getState().drafts.a).toBe("draft A");
  expect(cachePayload(mocks.rows.get("state:https://b.test")!).drafts.b).toBe("draft B");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("keeps colliding alias drafts reachable and lets the user swap them", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.openSession = async () => ({ session_id: "owner" });
  manager.setDraft("alias", "alias text");
  manager.setDraft("owner", "owner text");
  await manager.openSession("alias");
  expect(manager.getState().chats.owner.draftAlternatives).toEqual(["alias"]);
  manager.swapAliasDraft("owner", "alias");
  expect(manager.getState().drafts.owner).toBe("alias text");
  expect(manager.getState().drafts.alias).toBe("owner text");
  manager.dispose();
});
it("retains a recoverable missing session and marks its pending queue failed", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  manager.setDraft("s", "unfinished");
  await manager.send("s", "queued");
  await manager.openSession("s");
  client.opts.onSessionUnavailable("s", { reason: "not_found", code: 4004 });
  await flush();
  expect(manager.getState().activeSessionId).toBe("s");
  expect(manager.getState().chats.s.sessionUnavailable).toBe(true);
  expect(manager.getState().outbox[0].error).toMatch("unavailable");
  expect(manager.getState().drafts.s).toBe("unfinished");
  client.opts.onState("ready");
  await flush();
  await manager.openSession("s");
  expect(manager.getState().sessions.some((x) => x.id === "s")).toBe(true);
  expect(cachePayload(mocks.saved).recent).not.toContain("s");
  const open = vi.spyOn(client, "openSession");
  client.opts.onState("ready");
  await flush();
  expect(open).not.toHaveBeenCalledWith("s");
  manager.dispose();
  const restored = new AppManager();
  await restored.initialize();
  await flush();
  expect((restored as any).recent).not.toContain("s");
  expect(restored.getState().drafts.s).toBe("unfinished");
  restored.dispose();
});

it("continues reopening healthy sessions after an initial missing session", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  manager.setDraft("bad", "saved");
  await manager.openSession("good");
  await manager.openSession("bad");
  const { SessionUnavailableError } = await import("@hermes-mobile/protocol");
  const opened: string[] = [];
  client.openSession = async (id: string) => {
    opened.push(id);
    if (id === "bad") {
      client.opts.onSessionUnavailable(id, { reason: "not_found", code: 4001 });
      throw new SessionUnavailableError();
    }
    return { session_id: id, execution_generation: 1 };
  };
  client.opts.onState("ready");
  await flush();
  expect(opened).toEqual(["bad", "good"]);
  expect(manager.getState().connection).toBe("ready");
  expect(manager.getState().drafts.bad).toBe("saved");
  expect(manager.getState().chats.bad.sessionUnavailable).toBe(true);
  expect(cachePayload(mocks.saved).recent).not.toContain("bad");
  manager.dispose();
});

it("keeps other chats and queued messages moving when the gateway refuses one chat", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.openSession("good");
  await manager.openSession("bad");
  await manager.send("bad", "wait for this chat");
  await manager.send("good", "send this now");
  const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
  const opened: string[] = [];
  let refuse = true;
  client.openSession = async (id: string) => {
    opened.push(id);
    if (id === "bad" && refuse) throw new JsonRpcGatewayError("denied", { code: 4001 });
    return { session_id: id, execution_generation: 1 };
  };
  client.opts.onState("ready");
  await flush();
  await flush();
  expect(opened.slice(0, 2)).toEqual(["bad", "good"]);
  expect(client.submissions.map((item: any) => item.text)).toEqual(["send this now"]);
  expect(manager.getState().connection).toBe("ready");
  expect(manager.getState().historyOpenError).toBe(true);
  expect(manager.getState().outbox).toEqual([
    expect.objectContaining({ session_id: "bad", text: "wait for this chat" }),
  ]);
  expect(manager.getState().outbox[0].error).toBeUndefined();
  expect(manager.getState().chats.bad.localMessages[0].status).not.toBe("failed");
  // Each pass asks for the refused chat once: on reopening it, then for its message.
  expect(opened.filter((id) => id === "bad").length).toBeLessThanOrEqual(3);

  refuse = false;
  await manager.openSession("bad");
  await flush();
  expect(client.submissions.map((item: any) => item.text)).toEqual([
    "send this now",
    "wait for this chat",
  ]);
  expect(manager.getState().outbox).toEqual([]);
  manager.dispose();
});

describe("a chat that the gateway refuses or does not answer for while connected", () => {
  const connected = async () => {
    mocks.secure.set("hermes.baseUrl", "https://a.test");
    mocks.secure.set("hermes.token", "fixture");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    return { manager, client: mocks.clients[0] };
  };
  const pass = async (seconds: number) => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    await flush();
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends a message again after no answer, while others go on", async () => {
    const { manager, client } = await connected();
    const submit = client.submit.bind(client);
    const tried: string[] = [];
    client.submit = async (item: any) => {
      tried.push(item.submission_id);
      if (item.session_id === "slow" && tried.length < 4) throw new Error("request timed out");
      return submit(item);
    };
    await manager.send("slow", "first");
    await manager.send("other", "second");
    await flush();
    expect(client.submissions.map((item: any) => item.text)).toEqual(["second"]);
    expect(manager.getState().outbox).toHaveLength(1);
    await pass(5);
    await pass(30);
    expect(client.submissions.map((item: any) => item.text)).toEqual(["second", "first"]);
    // One message, whichever try arrived.
    expect(new Set(tried).size).toBe(2);
    expect(manager.getState().outbox).toEqual([]);
    await pass(3600);
    expect(tried).toHaveLength(4);
    manager.dispose();
  });

  it("stops after four more tries and offers Retry", async () => {
    const { manager, client } = await connected();
    let tries = 0;
    client.submit = async () => {
      tries++;
      throw new Error("request timed out");
    };
    const first = (await manager.send("s", "first"))!;
    const second = await manager.send("s", "second");
    await flush();
    const early = tries;
    expect(early).toBeLessThanOrEqual(2);
    await pass(5);
    await pass(30);
    await pass(120);
    expect(manager.getState().outbox.some((item) => item.error)).toBe(false);
    await pass(300);
    expect(tries).toBe(early + 4);
    expect(manager.getState().outbox.map((item) => [item.submission_id, item.error])).toEqual([
      [first, expect.stringContaining("may have arrived")],
      [second, "The message before it was not confirmed, so this one was not sent."],
    ]);
    expect(manager.getState().chats.s.localMessages.map((row) => row.status)).toEqual([
      "failed",
      "failed",
    ]);
    await pass(3600);
    expect(tries).toBe(early + 4);
    const sent: string[] = [];
    client.submit = async (item: any) => {
      sent.push(item.submission_id);
      await client.opts.acknowledgeSubmission(item, { admission_id: item.submission_id });
    };
    await manager.retryOutbox(first);
    await flush();
    expect(sent).toEqual([first]);
    manager.dispose();
  });

  it("does not try a message again that was discarded, or on another connection", async () => {
    const { manager, client } = await connected();
    let tries = 0;
    client.submit = async () => {
      tries++;
      throw new Error("request timed out");
    };
    const message = (await manager.send("s", "first"))!;
    await flush();
    await manager.discardOutbox(message);
    await pass(3600);
    expect(tries).toBe(1);
    await manager.send("s", "second");
    await flush();
    client.opts.onState("reconnecting");
    await pass(3600);
    expect(tries).toBe(2);
    expect(manager.getState().outbox[0].error).toBeUndefined();
    manager.dispose();
  });

  it("marks a chat whose updates stopped until it opens again", async () => {
    const { manager, client } = await connected();
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    await manager.openSession("background");
    await manager.openSession("open");
    let refuse = true;
    const opened: string[] = [];
    client.openSession = async (id: string) => {
      opened.push(id);
      if (refuse) throw new JsonRpcGatewayError("busy", { code: 4009 });
      const snapshot = { session_id: id, messages: [], pending: [], prompts: [] };
      client.opts.onSnapshot(id, snapshot, "resume");
      return snapshot;
    };
    client.opts.onSessionRefused("background");
    expect(manager.getState().chatsWithoutUpdates).toEqual(["background"]);
    expect(manager.getState().historyOpenError).toBe(false);
    await pass(5);
    expect(opened).toEqual(["background"]);
    expect(manager.getState().chatsWithoutUpdates).toEqual(["background"]);
    refuse = false;
    await pass(30);
    expect(opened).toEqual(["background", "background"]);
    expect(manager.getState().chatsWithoutUpdates).toEqual([]);
    await pass(3600);
    expect(opened).toHaveLength(2);
    client.opts.onSessionRefused("background");
    client.opts.onState("reconnecting");
    expect(manager.getState().chatsWithoutUpdates).toEqual([]);
    manager.dispose();
  });

  /** Opens every chat but those in `refused`, and records what was asked for. */
  const opens = async (client: any) => {
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    const refused = new Set<string>();
    const asked: string[] = [];
    client.openSession = async (id: string) => {
      asked.push(id);
      if (refused.has(id)) throw new JsonRpcGatewayError("busy", { code: 4009 });
      const snapshot = { session_id: id, messages: [], pending: [], prompts: [] };
      client.opts.onSnapshot(id, snapshot, "resume");
      return snapshot;
    };
    return { refused, asked };
  };

  it("asks for each refused chat again, whatever becomes of the others", async () => {
    const { manager, client } = await connected();
    await manager.openSession("one");
    await manager.openSession("two");
    const { asked } = await opens(client);
    client.opts.onSessionRefused("one");
    await pass(2);
    client.opts.onSessionRefused("two");
    await pass(60);
    expect(asked).toEqual(["one", "two"]);
    expect(manager.getState().chatsWithoutUpdates).toEqual([]);
    manager.dispose();
  });

  it("asks for a chat again that was refused while its message was on the way", async () => {
    const { manager, client } = await connected();
    const submit = client.submit.bind(client);
    let arrive!: () => void;
    const onTheWay = new Promise<void>((resolve) => (arrive = resolve));
    client.submit = async (item: any) => {
      await onTheWay;
      return submit(item);
    };
    await manager.send("s", "message");
    await flush();
    const { asked } = await opens(client);
    client.opts.onSessionRefused("s");
    arrive();
    await flush();
    expect(manager.getState().outbox).toEqual([]);
    expect(manager.getState().chatsWithoutUpdates).toEqual(["s"]);
    await pass(60);
    expect(asked).toEqual(["s"]);
    expect(manager.getState().chatsWithoutUpdates).toEqual([]);
    manager.dispose();
  });

  it("does not follow a refused chat again that is no longer a recent one", async () => {
    const { manager, client } = await connected();
    await manager.openSession("old");
    const { asked } = await opens(client);
    client.opts.onSessionRefused("old");
    for (let n = 0; n < 8; n++) await manager.openSession(`new-${n}`);
    expect(manager.getState().chatsWithoutUpdates).toEqual([]);
    await pass(3600);
    expect(asked).not.toContain("old");
    manager.dispose();
  });

  it("tries a waiting chat only when its try is due or the owner sends there", async () => {
    const { manager, client } = await connected();
    const submit = client.submit.bind(client);
    let slow = 0;
    client.submit = async (item: any) => {
      if (item.session_id !== "slow") return submit(item);
      slow++;
      throw new Error("request timed out");
    };
    await manager.send("slow", "first");
    await flush();
    for (const text of ["a", "b", "c"]) await manager.send("other", text);
    await flush();
    expect(client.submissions.map((item: any) => item.text)).toEqual(["a", "b", "c"]);
    expect(slow).toBe(1);
    await manager.send("slow", "second");
    await flush();
    expect(slow).toBe(2);
    manager.dispose();
  });

  it("forgets that a chat was refused when it opens by itself, is gone or has another ID", async () => {
    const { manager, client } = await connected();
    for (const id of ["reopened", "gone", "alias"]) await manager.openSession(id);
    for (const id of ["reopened", "gone", "alias"]) client.opts.onSessionRefused(id);
    const marked = () => manager.getState().chatsWithoutUpdates;
    const snapshot = { session_id: "reopened", messages: [], pending: [], prompts: [] };
    client.opts.onSnapshot("reopened", snapshot, "rebuild");
    expect(marked()).toEqual(["gone", "alias"]);
    client.opts.onSessionUnavailable("gone", { reason: "not_found", code: 4001 });
    expect(marked()).toEqual(["alias"]);
    const asked: string[] = [];
    client.openSession = async (id: string) => {
      asked.push(id);
      return { session_id: id === "alias" ? "owner" : id, execution_generation: 1 };
    };
    await pass(5);
    expect(asked).not.toContain("gone");
    expect(marked()).toEqual([]);
    await pass(3600);
    expect(asked.filter((id) => id === "alias")).toHaveLength(1);
    manager.dispose();
  });

  it("says why the messages of a refused chat were not sent", async () => {
    const { manager, client } = await connected();
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    client.openSession = async () => {
      throw new JsonRpcGatewayError("denied", { code: 4001 });
    };
    await manager.send("s", "waiting");
    await flush();
    expect(manager.getState().chatsWithoutUpdates).toEqual(["s"]);
    for (const seconds of [5, 30, 120, 300]) await pass(seconds);
    expect(manager.getState().outbox[0].error).toBe("Hermes could not open this chat.");
    manager.dispose();
  });
});

it("offers a retry when the gateway refuses the open chat while connected", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  await manager.openSession("open");
  client.opts.onSessionRefused("background");
  expect(manager.getState().historyOpenError).toBe(false);
  client.opts.onSessionRefused("open");
  expect(manager.getState().historyOpenError).toBe(true);
  manager.dispose();
});

it("does not reopen a proven alias removed from the in-flight recent list", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.openSession("healthy");
  await manager.openSession("alias");
  await manager.openSession("owner");
  const { SessionUnavailableError } = await import("@hermes-mobile/protocol");
  const opened: string[] = [];
  client.openSession = async (id: string) => {
    opened.push(id);
    if (id === "owner") {
      client.opts.onSessionUnavailable("owner", { reason: "not_found", code: 4001 });
      client.opts.onSessionUnavailable("alias", { reason: "not_found", code: 4001 });
      throw new SessionUnavailableError();
    }
    return { session_id: id, execution_generation: 1 };
  };
  client.opts.onState("ready");
  await flush();
  expect(opened).toEqual(["owner", "healthy"]);
  expect(manager.getState().connection).toBe("ready");
  manager.dispose();
});

it("skips unavailable entries already present in a legacy recent cache", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  manager.setDraft("bad", "saved");
  await manager.openSession("bad");
  client.opts.onSessionUnavailable("bad", { reason: "not_found", code: 4001 });
  await flush();
  (manager as any).recent = ["bad", "good"];
  const open = vi.spyOn(client, "openSession");
  client.opts.onState("ready");
  await flush();
  expect(open).not.toHaveBeenCalledWith("bad");
  expect(open).toHaveBeenCalledWith("good");
  manager.dispose();
});

it("reopens a locally reviewed session after inventory restores its authority", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  manager.setDraft("returning", "saved draft");
  await manager.openLocalRecovery("returning", manager.getEndpointEpoch());
  expect(manager.getState().chats.returning.localRecovery).toBe(true);
  const open = vi.spyOn(client, "openSession");
  mocks.storedRows = [{ id: "returning" }];
  client.opts.onState("ready");
  await flush();
  expect(manager.getState().chats.returning.localRecovery).toBe(false);
  client.opts.onState("ready");
  await flush();
  expect(open).toHaveBeenCalledWith("returning");
  expect(manager.getState().drafts.returning).toBe("saved draft");
  manager.dispose();
});

it("refreshes inventory again when an unavailable session invalidates an in-flight list", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  mocks.listHook = async (params) => {
    calls++;
    if (calls <= 2) await blocked;
    return { sessions: params.scope === "stored" ? [{ id: "healthy" }] : [] };
  };
  const refresh = manager.refreshSessions();
  await flush();
  client.opts.onSessionUnavailable("bad", { reason: "not_found", code: 4001 });
  release();
  await refresh;
  expect(calls).toBe(4);
  expect(manager.getState().sessions.map((session) => session.id)).toContain("healthy");
  manager.dispose();
});

it("skips an unavailable queue head and delivers healthy queued work", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.send("bad", "missing message");
  await manager.send("good", "healthy message");
  const queued = manager.getState().outbox.map((item) => ({ ...item }));
  const { SessionUnavailableError } = await import("@hermes-mobile/protocol");
  client.openSession = async (id: string) => {
    if (id === "bad") {
      client.opts.onSessionUnavailable(id, { reason: "not_found", code: 4001 });
      throw new SessionUnavailableError();
    }
    return { session_id: id, execution_generation: 1 };
  };
  client.opts.onState("ready");
  await flush();
  expect(client.submissions.map((item: any) => item.submission_id)).toEqual([
    queued[1].submission_id,
  ]);
  expect(manager.getState().outbox).toMatchObject([
    { submission_id: queued[0].submission_id, enqueue_order: queued[0].enqueue_order },
  ]);
  expect(manager.getState().outbox[0].error).toMatch("unavailable");
  manager.dispose();
});

it("preserves the working gateway if the destination cache cannot be read", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  mocks.readHook = async (key) => {
    if (key === "state:https://b.test") throw Error("cache read failed");
  };
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await expect(
    manager.configure({ baseUrl: "https://b.test", token: "fixture-b" }),
  ).rejects.toThrow("cache read failed");
  expect(JSON.parse(mocks.secure.get("hermes.config.v1")!).origin).toBe("https://a.test");
  expect(await old.opts.getToken()).toBe("fixture-a");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("ignores an old alias open completion after the endpoint changes", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  let release!: (v: any) => void;
  old.openSession = () =>
    new Promise((r) => {
      release = r;
    });
  const opening = manager.openSession("old");
  await flush();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  release({ session_id: "old-owner" });
  await opening;
  expect(manager.getState().activeSessionId).not.toBe("old-owner");
  expect(manager.getState().chats["old-owner"]).toBeUndefined();
  manager.dispose();
  vi.unstubAllGlobals();
});

it("resolves an offline alias on reconnect and acknowledges its queued message at the canonical session", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.openSession("stored-tip");
  await manager.send("stored-tip", "queued text");
  manager.setDraft("stored-tip", "offline draft");
  const queued = manager.getState().outbox[0];
  client.openSession = async (session_id: string) => {
    const resolved = session_id === "stored-tip" ? "owner" : session_id;
    const snapshot = {
      session_id: resolved,
      replay_epoch: "e",
      last_sequence: 0,
      execution_generation: 1,
      messages: [],
      running: false,
    };
    client.opts.onSnapshot(resolved, snapshot, "resume");
    return snapshot;
  };
  client.opts.onState("ready");
  await flush();
  await flush();
  const state = manager.getState();
  expect(state.activeSessionId).toBe("owner");
  expect(state.drafts.owner).toBe("offline draft");
  expect(state.drafts["stored-tip"]).toBeUndefined();
  expect(state.outbox).toEqual([]);
  expect(
    state.chats.owner.localMessages.find((x) => x.submission_id === queued.submission_id)?.status,
  ).toBe("accepted");
  expect(mocks.wire.filter((x) => x.method === "prompt.submit").map((x) => x.params)).toEqual([
    { session_id: "owner", submission_id: queued.submission_id, text: "queued text" },
  ]);
  manager.dispose();
});
it("rejects sending and retrying queued work for an unavailable session", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.send("s", "pending");
  await manager.replaceQueued("s", "admission", "edit");
  const outbox = manager.getState().outbox[0].submission_id,
    edit = manager.getState().queuedEdits[0].submission_id;
  client.opts.onSessionUnavailable("s", { reason: "not_found", code: 4004 });
  await flush();
  await expect(manager.send("s", "new")).rejects.toThrow("unavailable");
  await expect(manager.replaceQueued("s", "admission", "new")).rejects.toThrow("unavailable");
  await expect(manager.retryOutbox(outbox)).rejects.toThrow("unavailable");
  await expect(manager.retryQueuedEdit(edit)).rejects.toThrow("unavailable");
  expect(manager.getState().outbox[0].error).toBeTruthy();
  expect(mocks.wire).toEqual([]);
  manager.dispose();
});

it("resolves an alias selected by drain and preserves queued edit and prompt order", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  await manager.replaceQueued("alias", "admission", "first edit");
  await manager.send("alias", "second prompt");
  const edit = manager.getState().queuedEdits[0],
    submission = manager.getState().outbox[0];
  client.openSession = async (session_id: string) => ({
    session_id: session_id === "alias" ? "owner" : session_id,
  });
  client.opts.onState("ready");
  await flush();
  await flush();
  expect(mocks.wire).toEqual([
    {
      method: "prompt.replace_queued",
      params: {
        session_id: "owner",
        admission_id: "admission",
        submission_id: edit.submission_id,
        text: "first edit",
      },
    },
    {
      method: "prompt.submit",
      params: {
        session_id: "owner",
        submission_id: submission.submission_id,
        text: "second prompt",
      },
    },
  ]);
  expect(manager.getState().chats.owner.localMessages[0].status).toBe("accepted");
  expect(manager.getState().queuedEdits).toEqual([]);
  manager.dispose();
});

it("asks what became of a sent message when events were missed", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  mocks.ackReceipt = { admission_id: "admission" };
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  await manager.openSession("s");
  await manager.send("s", "added to a running turn");
  await flush();
  const status = () => manager.getState().chats.s.localMessages[0].status;
  expect(status()).toBe("accepted");
  mocks.receiptResult = { status: "terminal", outcome: "steered" };
  const { opts } = mocks.clients[0];
  const snapshot = { session_id: "s", messages: [], pending: [], prompts: [] };
  opts.onSnapshot("s", snapshot, "resume");
  await flush();
  expect(status()).toBe("accepted");
  opts.onSnapshot("s", snapshot, "rebuild");
  await flush();
  expect(status()).toBe("completed");
  manager.dispose();
});

it("keeps a settled saved copy at its origin without blocking gateway changes or resubmitting", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture-a");
  mocks.ackReceipt = { admission_id: "admission" };
  mocks.receiptResult = { status: "terminal" };
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  await manager.openSession("s");
  await manager.send("s", "saved sent text");
  await flush();
  await manager.openSession("s");
  await flush();
  const original = manager.getState().chats.s.localMessages[0];
  expect(original.status).toBe("completed");
  const wireCount = mocks.wire.length;
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  expect(manager.getState().chats.s).toBeUndefined();
  expect(
    cachePayload(mocks.rows.get("state:https://a.test")!).chats.s.localMessages[0].status,
  ).toBe("completed");
  await manager.configure({ baseUrl: "https://a.test", token: "fixture-a" });
  await flush();
  expect(manager.getState().chats.s.localMessages[0]).toMatchObject({
    submission_id: original.submission_id,
    text: "saved sent text",
    status: "completed",
  });
  expect(mocks.wire).toHaveLength(wireCount);
  manager.dispose();
  vi.unstubAllGlobals();
});

it("recovers an origin-scoped cache after invalid credentials and preserves a late conflicting draft", async () => {
  const cached = {
    sessions: [],
    chats: {},
    drafts: { s: "saved draft" },
    outbox: [
      { session_id: "s", submission_id: "saved-id", text: "saved queued", enqueue_order: 1 },
    ],
    queuedEdits: [],
    nextOrdinal: 2,
    recent: [],
  };
  mocks.rows = new Map([
    [
      "state:https://a.test",
      JSON.stringify({ version: 1, origin: "https://a.test", payload: cached }),
    ],
  ]);
  mocks.secure.set("hermes.config.v1", "invalid");
  mocks.openHook = () => new Promise(() => {});
  const manager = new AppManager();
  await manager.initialize();
  let release!: () => void;
  mocks.secureHook = async (key) => {
    if (key === "hermes.config.v1")
      await new Promise<void>((r) => {
        release = r;
      });
  };
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  const setup = manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  await flush();
  manager.setDraft("s", "late draft");
  release();
  await setup;
  const state = manager.getState();
  expect(state.drafts.s).toBe("saved draft");
  const alternate = state.chats.s.draftAlternatives![0];
  expect(state.drafts[alternate]).toBe("late draft");
  expect(state.outbox[0]).toMatchObject({ submission_id: "saved-id", text: "saved queued" });
  const persisted = cachePayload(mocks.rows.get("state:https://a.test")!);
  expect(persisted.outbox[0].submission_id).toBe("saved-id");
  expect(persisted.drafts[alternate]).toBe("late draft");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("merges unbound queued work with a scoped cache when credentials are missing", async () => {
  const cached = {
    sessions: [],
    chats: {},
    drafts: { saved: "saved draft" },
    outbox: [
      { session_id: "saved", submission_id: "saved-id", text: "saved queued", enqueue_order: 4 },
    ],
    queuedEdits: [],
    nextOrdinal: 5,
    recent: [],
  };
  const unbound = {
    sessions: [],
    chats: {},
    drafts: { fresh: "fresh draft" },
    outbox: [
      { session_id: "fresh", submission_id: "fresh-id", text: "fresh queued", enqueue_order: 1 },
    ],
    queuedEdits: [],
    nextOrdinal: 2,
    recent: [],
  };
  mocks.rows = new Map([
    [
      "state:https://a.test",
      JSON.stringify({ version: 1, origin: "https://a.test", payload: cached }),
    ],
    ["state", JSON.stringify(unbound)],
  ]);
  mocks.openHook = () => new Promise(() => {});
  const manager = new AppManager();
  await manager.initialize();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  const state = manager.getState();
  expect(state.drafts).toMatchObject({ saved: "saved draft", fresh: "fresh draft" });
  expect(state.outbox.map((x) => x.submission_id)).toEqual(["saved-id", "fresh-id"]);
  expect(state.outbox[1].enqueue_order).toBeGreaterThan(state.outbox[0].enqueue_order);
  manager.dispose();
  vi.unstubAllGlobals();
});

it("retries first setup after secure write failure without duplicating merged queued work", async () => {
  const cached = {
    sessions: [],
    chats: {},
    drafts: { saved: "saved draft" },
    outbox: [],
    queuedEdits: [],
    nextOrdinal: 1,
    recent: [],
  };
  const unbound = {
    sessions: [],
    chats: {},
    drafts: { fresh: "fresh draft" },
    outbox: [
      { session_id: "fresh", submission_id: "fresh-id", text: "fresh queued", enqueue_order: 1 },
    ],
    queuedEdits: [],
    nextOrdinal: 2,
    recent: [],
  };
  mocks.rows = new Map([
    [
      "state:https://a.test",
      JSON.stringify({ version: 1, origin: "https://a.test", payload: cached }),
    ],
    ["state", JSON.stringify(unbound)],
  ]);
  mocks.openHook = () => new Promise(() => {});
  const manager = new AppManager();
  await manager.initialize();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  mocks.secureHook = async () => {
    throw Error("secure failed");
  };
  await expect(manager.configure({ baseUrl: "https://a.test", token: "fixture" })).rejects.toThrow(
    "secure failed",
  );
  mocks.secureHook = null;
  await manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  expect(manager.getState().outbox.map((x) => x.submission_id)).toEqual(["fresh-id"]);
  expect(manager.getState().drafts).toMatchObject({ saved: "saved draft", fresh: "fresh draft" });
  manager.dispose();
  vi.unstubAllGlobals();
});

it("retries failed first binding with identical nonempty history and one local message", async () => {
  const { emptyChat } = await import("./reducer");
  const local = { submission_id: "local-id", text: "sent", status: "accepted", enqueue_order: 2 };
  const chat = {
    ...emptyChat(),
    snapshot: { session_id: "s", metadata: { b: 2, a: 1 } },
    messages: [{ row_id: 1, text: "history" }],
    localMessages: [local],
  };
  const unbound = {
    sessions: [],
    chats: { s: chat },
    drafts: { s: "unfinished" },
    outbox: [],
    queuedEdits: [],
    nextOrdinal: 3,
    recent: [],
  };
  mocks.rows = new Map([["state", JSON.stringify(unbound)]]);
  mocks.openHook = () => new Promise(() => {});
  const manager = new AppManager();
  await manager.initialize();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  mocks.secureHook = async () => {
    throw Error("secure failed");
  };
  await expect(manager.configure({ baseUrl: "https://a.test", token: "fixture" })).rejects.toThrow(
    "secure failed",
  );
  mocks.secureHook = null;
  await manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  expect(manager.getState().chats.s.messages).toEqual(chat.messages);
  expect(manager.getState().chats.s.snapshot).toEqual(chat.snapshot);
  expect(manager.getState().chats.s.localMessages).toHaveLength(1);
  expect(manager.getState().drafts.s).toBe("unfinished");
  manager.dispose();
  vi.unstubAllGlobals();
});
it("merges identical history despite object key order and local ordinal changes while preserving recovery keys", async () => {
  const { emptyChat } = await import("./reducer");
  const manager = new AppManager();
  const local = { submission_id: "id", text: "x", status: "accepted", enqueue_order: 1 };
  const source = {
    ...emptyChat(),
    snapshot: { session_id: "s", nested: { a: 1, b: 2 } },
    messages: [{ row_id: 1, text: "x" }],
    localMessages: [local],
  };
  const target = {
    ...source,
    snapshot: { nested: { b: 2, a: 1 }, session_id: "s" },
    localMessages: [{ ...local, enqueue_order: 9 }],
    draftAlternatives: ["alias"],
  };
  const result = (manager as any).mergeUnbound(
    { chats: { s: target }, drafts: { alias: "saved" } },
    { chats: { s: source }, drafts: {} },
  );
  expect(result.chats.s.localMessages).toHaveLength(1);
  expect(result.chats.s.localMessages[0].enqueue_order).toBe(9);
  expect(result.chats.s.draftAlternatives).toEqual(["alias"]);
});
it("rejects different complete chat histories while preserving the scoped cache", async () => {
  const { emptyChat } = await import("./reducer");
  const manager = new AppManager();
  const base = {
    ...emptyChat(),
    snapshot: { session_id: "s", nested: { enqueue_order: 1 } },
    messages: [{ row_id: 1 }, { row_id: 2 }],
  };
  for (const changed of [
    { ...base, snapshot: { session_id: "s", nested: { enqueue_order: 2 } } },
    { ...base, messages: [{ row_id: 2 }, { row_id: 1 }] },
    { ...base, cursor: "different" },
    { ...base, sessionUnavailable: true },
  ]) {
    const scoped = { chats: { s: base }, drafts: {} };
    expect(() =>
      (manager as any).mergeUnbound(scoped, { chats: { s: changed }, drafts: {} }),
    ).toThrow("conflict");
    expect(scoped.chats.s).toEqual(base);
  }
  const result = (manager as any).mergeUnbound(
    { chats: { s: base }, drafts: {} },
    {
      chats: {
        s: {
          ...emptyChat(),
          localMessages: [{ submission_id: "new", text: "x", status: "pending", enqueue_order: 1 }],
        },
      },
      drafts: {},
    },
  );
  expect(result.chats.s.snapshot).toEqual(base.snapshot);
  expect(result.chats.s.localMessages).toHaveLength(1);
});

it("checkpoints typing without serializing transcripts and restores newer drafts after restart", async () => {
  mocks.rows = new Map();
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://a.test", token: "fixture" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onState("offline");
  client.opts.onSnapshot(
    "s",
    {
      session_id: "s",
      messages: Array.from({ length: 100 }, (_, row_id) => ({ row_id, text: "x".repeat(10_000) })),
      running: false,
      prompts: [],
      pending: [],
    },
    "resume",
  );
  for (let n = 0; n < 40; n++) manager.setDraft("s", "typed " + n);
  leaveApp();
  await flush();
  const draft = mocks.rows.get("drafts:https://a.test")!;
  expect(draft.length).toBeLessThan(200);
  expect(JSON.parse(draft).drafts.s).toBe("typed 39");
  manager.dispose();
  const next = new AppManager();
  await next.initialize();
  expect(next.getState().drafts.s).toBe("typed 39");
  next.dispose();
});
it("saves the last typing when a queued message's editor closes and when the app ends", async () => {
  mocks.rows = new Map();
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://a.test", token: "fixture" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const saved = () => JSON.parse(mocks.rows!.get("drafts:https://a.test")!);
  manager.beginQueuedDraft("s", "admission", "queued text");
  await flush();
  expect(saved().queuedDrafts.s.text).toBe("queued text");
  manager.discardQueuedDraft("s");
  await flush();
  expect(saved().queuedDrafts.s).toBeUndefined();
  manager.setDraft("s", "last words");
  manager.dispose();
  await flush();
  expect(saved().drafts.s).toBe("last words");
});
it("saves typing at once and then at most twice a second, and all of it before a disconnect", async () => {
  mocks.rows = new Map();
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://a.test", token: "fixture" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const saved = () => JSON.parse(mocks.rows!.get("drafts:https://a.test")!).drafts.s;
  const writes: string[] = [];
  mocks.writeHook = async (value) => void writes.push(value);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    manager.setDraft("s", "0");
    await flush();
    expect(saved()).toBe("0");
    for (let key = 1; key <= 10; key++) {
      await vi.advanceTimersByTimeAsync(100);
      manager.setDraft("s", String(key));
    }
    await vi.advanceTimersByTimeAsync(500);
    expect(saved()).toBe("10");
    expect(writes).toHaveLength(4); // at 0, 500, 1,000 and 1,500 ms
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toHaveLength(4);
    manager.setDraft("s", "last");
    manager.setDraft("s", "last words");
    await manager.disconnect();
    await flush();
    expect(saved()).toBe("last words");
    expect(manager.getState().drafts).toEqual({});
  } finally {
    vi.useRealTimers();
    manager.dispose();
  }
});
it("a durable send supersedes an older draft journal while retaining the prepared submission ID", async () => {
  mocks.rows = new Map();
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://a.test", token: "fixture" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  mocks.clients[0].opts.onState("offline");
  manager.setDraft("s", "hello");
  await flush();
  await manager.send("s");
  const submission = manager.getState().outbox[0];
  const main = cachePayload(mocks.rows.get("state:https://a.test")!);
  expect(main.drafts.s).toBe("");
  expect(main.draftRevision).toBeGreaterThan(
    JSON.parse(mocks.rows.get("drafts:https://a.test")!).revision,
  );
  manager.dispose();
  mocks.failConnect = true;
  const restarted = new AppManager();
  await restarted.initialize();
  expect(restarted.getState().drafts.s).toBe("");
  expect(restarted.getState().outbox[0].submission_id).toBe(submission.submission_id);
  restarted.dispose();
});
it("restores a verified scoped draft journal after invalid credentials without using another origin journal", async () => {
  mocks.rows = new Map([
    [
      "drafts:https://a.test",
      JSON.stringify({
        version: 1,
        origin: "https://a.test",
        revision: 50,
        drafts: { s: "recover" },
      }),
    ],
    [
      "drafts:",
      JSON.stringify({
        version: 1,
        origin: "https://b.test",
        revision: 100,
        drafts: { wrong: "do not load" },
      }),
    ],
  ]);
  mocks.secure.set("hermes.config.v1", "broken");
  const manager = new AppManager();
  await manager.initialize();
  expect(manager.getState().drafts).toEqual({});
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://a.test", token: "fixture" });
  expect(manager.getState().drafts).toEqual({ s: "recover" });
  manager.dispose();
  vi.unstubAllGlobals();
});
it("keeps failed draft writes visible in memory and reports the storage failure", async () => {
  mocks.rows = new Map();
  const manager = new AppManager();
  await manager.initialize();
  mocks.fail = true;
  manager.setDraft("s", "keep this");
  await flush();
  expect(manager.getState().drafts.s).toBe("keep this");
  expect(manager.getState().error).toContain("draft");
  expect(mocks.wire).toEqual([]);
  manager.dispose();
});
it("coalesces inventory bursts and performs a trailing refresh for changes received during the first", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  mocks.listCalls = [];
  const pending: Array<(value: any) => void> = [];
  mocks.listHook = () => new Promise((resolve) => pending.push(resolve));
  const complete = manager.refreshSessions();
  for (let n = 0; n < 40; n++) client.opts.onEvent({ type: "sessions.changed", payload: {} });
  expect(mocks.listCalls).toHaveLength(2);
  mocks.listHook = null;
  mocks.storedRows = [{ id: "latest", title: "latest inventory" }];
  pending.forEach((resolve) => resolve({ sessions: [] }));
  await complete;
  expect(mocks.listCalls).toHaveLength(4);
  expect(manager.getState().sessions.some((row) => row.id === "latest")).toBe(true);
  manager.dispose();
});
it("opens unlisted local work without gateway actions and accepts later exact lookup evidence", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  mocks.storedRows = Array.from({ length: 200 }, (_, id) => ({ id: `server-${id}` }));
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const open = vi.spyOn(client, "openSession");
  manager.setDraft("orphan", "Saved draft");
  const epoch = manager.getEndpointEpoch();
  await manager.openLocalRecovery("orphan", epoch);
  expect(open).not.toHaveBeenCalled();
  expect(manager.getState().chats.orphan.localRecovery).toBe(true);
  expect(manager.getState().chats.orphan.sessionUnavailable).not.toBe(true);
  await expect(manager.mutate("orphan", "rename", { title: "New" })).rejects.toThrow(
    "only on this phone",
  );
  await expect(manager.send("orphan", "Saved draft")).rejects.toThrow("unavailable");
  await expect(manager.request("session.interrupt", { session_id: "orphan" })).rejects.toThrow(
    "only on this phone",
  );
  expect(open).not.toHaveBeenCalled();
  expect(manager.getState().drafts.orphan).toBe("Saved draft");
  await expect(manager.openKnownSession("orphan", epoch + 1)).rejects.toThrow("Gateway changed");
  expect(manager.getState().chats.orphan.localRecovery).toBe(true);
  mocks.listHook = async () => ({ sessions: [{ id: "orphan", title: "Found" }] });
  expect((await manager.findByTitle("Found"))[0].id).toBe("orphan");
  mocks.listHook = null;
  await manager.openKnownSession("orphan", epoch);
  expect(open).toHaveBeenCalledWith("orphan");
  expect(manager.getState().chats.orphan.localRecovery).toBe(false);
  manager.dispose();
});
it("fences stale recovery selection and moves local work on authoritative alias resolution", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const epoch = manager.getEndpointEpoch();
  manager.setDraft("alias", "Local draft");
  await expect(manager.openLocalRecovery("alias", epoch + 1)).rejects.toThrow("Gateway changed");
  expect(manager.getState().activeSessionId).toBeNull();
  await manager.openLocalRecovery("alias", epoch);
  await (manager as any).resolveSessionAlias("alias", "canonical", mocks.clients[0]);
  expect(manager.getState().drafts.canonical).toBe("Local draft");
  expect(manager.getState().drafts.alias).toBeUndefined();
  expect(manager.getState().chats.canonical.localRecovery).toBe(false);
  await expect(manager.openLocalRecovery("alias", epoch)).rejects.toThrow("no longer available");
  expect(manager.getState().activeSessionId).toBe("canonical");
  manager.dispose();
});
it("keeps the answers and alerts of an old ID, and one command result", async () => {
  const { emptyChat } = await import("./reducer");
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const reply = (id: string, kind: "btw" | "command" = "btw") => ({ id, text: id, ok: true, kind });
  const put = (id: string, chat: object) =>
    (manager as any).setChat(id, { ...emptyChat(), ...chat });
  const resolve = (from: string, to: string) =>
    (manager as any).resolveSessionAlias(from, to, mocks.clients[0]);
  const ids = (id: string) => manager.getState().chats[id].btwReplies?.map((entry) => entry.id);
  put("old", {
    btwReplies: [reply("1"), reply("2"), reply("command-1", "command")],
    reviewSummaries: [{ id: "r", text: "Saved" }],
  });
  put("new", { btwReplies: [reply("2"), reply("3")] });
  await resolve("old", "new");
  expect(ids("new")).toEqual(["1", "command-1", "2", "3"]);
  expect(manager.getState().chats.new.reviewSummaries).toHaveLength(1);
  put("newest", { btwReplies: [reply("command-4", "command")] });
  await resolve("new", "newest");
  expect(ids("newest")).toEqual(["1", "2", "3", "command-4"]);
  manager.dispose();
});
it("restores orphaned local draft data after restart without inventing an inventory row", async () => {
  mocks.rows = new Map();
  const first = new AppManager();
  await first.initialize();
  first.setDraft("orphan", "Keep on this phone");
  await first.openLocalRecovery("orphan", first.getEndpointEpoch());
  first.dispose();
  const second = new AppManager();
  await second.initialize();
  expect(second.getState().drafts.orphan).toBe("Keep on this phone");
  expect(second.getState().sessions.some((row) => row.id === "orphan")).toBe(false);
  expect(second.getState().chats.orphan.localRecovery).toBe(true);
  second.dispose();
});
it("background deltas preserve active-chat and inventory identities; prompts still update attention", async () => {
  const manager = new AppManager();
  await manager.initialize();
  const { emptyChat } = await import("./reducer");
  (manager as any).update({
    sessions: [{ id: "active" }, { id: "other" }],
    activeSessionId: "active",
    chats: { active: emptyChat(), other: emptyChat() },
  });
  const active = manager.getState().chats.active,
    rows = manager.getState().sessions;
  (manager as any).events.push({
    type: "message.delta",
    session_id: "other",
    payload: { text: "stream" },
  });
  (manager as any).flushEvents();
  expect(manager.getState().chats.active).toBe(active);
  expect(manager.getState().sessions).toBe(rows);
  (manager as any).events.push({
    type: "approval.request",
    session_id: "other",
    payload: { prompt_id: "p" },
  });
  (manager as any).flushEvents();
  expect(manager.getState().sessions[1].needs_attention).toBe(true);
  (manager as any).events.push({
    type: "approval.settled",
    session_id: "other",
    payload: { prompt_id: "p" },
  });
  (manager as any).flushEvents();
  expect(manager.getState().sessions[1].needs_attention).toBe(false);
  manager.dispose();
});
it("bounds idle transcript retention after browsing while preserving all local recovery work", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const { emptyChat } = await import("./reducer");
  (manager as any).update({
    drafts: { saved: "draft", alias: "alternate" },
    chats: {
      saved: {
        ...emptyChat(),
        messages: [{ text: "replaceable" }],
        localMessages: [
          { submission_id: "local", text: "accepted copy", status: "accepted", enqueue_order: 1 },
        ],
        draftAlternatives: ["alias"],
      },
      gone: {
        ...emptyChat(),
        sessionUnavailable: true,
        messages: [{ text: "only cached recovery history" }],
      },
    },
  });
  client.openSession = async (session_id: string) => {
    const snapshot = {
      session_id,
      messages: Array.from({ length: 50 }, (_, row_id) => ({ row_id, text: "history" })),
      running: false,
      prompts: [],
      pending: [],
    };
    client.opts.onSnapshot(session_id, snapshot, "resume");
    return snapshot;
  };
  for (let n = 0; n < 40; n++) await manager.openSession("visit" + n);
  const state = manager.getState();
  expect(Object.keys(state.chats)).toHaveLength(10);
  expect(state.chats.visit0).toBeUndefined();
  expect(state.chats.visit39.messages).toHaveLength(50);
  expect(state.drafts).toEqual({ saved: "draft", alias: "alternate" });
  expect(state.chats.saved.localMessages[0].submission_id).toBe("local");
  expect(state.chats.saved.draftAlternatives).toEqual(["alias"]);
  expect(state.chats.gone.messages[0]).toEqual({ text: "only cached recovery history" });
  expect(mocks.wire).toEqual([]);
  manager.dispose();
});
it("shares image reads and rejects stale in-flight results on a verified endpoint change", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let release!: (value: any) => void,
    imageCalls = 0;
  let signal!: AbortSignal;
  vi.stubGlobal("fetch", async (url: string, options: any) => {
    if (url.endsWith("/api/auth/me")) return { ok: true };
    imageCalls++;
    signal = options.signal;
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const first = manager.readImage("s", "C:/image.png"),
    second = manager.readImage("s", "C:/image.png");
  const rejected = Promise.all([
    expect(first).rejects.toThrow("cancelled"),
    expect(second).rejects.toThrow("cancelled"),
  ]);
  await flush();
  expect(imageCalls).toBe(1);
  await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
  await rejected;
  expect(signal.aborted).toBe(true);
  release(Response.json({ dataUrl: "data:image/png;base64,b2xk" }));
  await flush();
  vi.stubGlobal("fetch", async () => Response.json({ dataUrl: "data:image/png;base64,bmV3" }));
  expect(await manager.readImage("s", "C:/image.png")).toBe("data:image/png;base64,bmV3");
  manager.dispose();
  vi.unstubAllGlobals();
});

it("stops reading a chat image that is too large", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  let read = 0;
  const endless = () =>
    new ReadableStream<Uint8Array>({
      pull(controller) {
        read++;
        controller.enqueue(new Uint8Array(1024 * 1024).fill(65));
      },
    });
  const answers = [
    () => new Response(endless()),
    () => new Response("{}", { headers: { "content-length": String(64 * 1024 * 1024) } }),
    () => new Response("", { status: 413 }),
  ];
  vi.stubGlobal("fetch", async () => answers.shift()!());
  for (const name of ["endless", "declared", "refused"])
    await expect(manager.readImage("s", `C:/${name}.png`)).rejects.toThrow("Image too large");
  expect(read).toBeLessThan(30);
  manager.dispose();
  vi.unstubAllGlobals();
});

it.each(["completion", "paging"] as const)(
  "does not recreate pruned history from a delayed %s response",
  async (kind) => {
    mocks.secure.set("hermes.baseUrl", "https://a.test");
    mocks.secure.set("hermes.token", "fixture");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const { emptyChat } = await import("./reducer");
    const chats = Object.fromEntries(
      ["old", ...Array.from({ length: 8 }, (_, n) => "keep" + n)].map((id) => [
        id,
        { ...emptyChat(), cursor: "older", messages: [{ row_id: 1, text: "history" }] },
      ]),
    );
    (manager as any).update({ chats, activeSessionId: "keep7" });
    (manager as any).recent = Array.from({ length: 8 }, (_, n) => "keep" + n);
    let release!: (value: any) => void;
    mocks.transcript = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const pending =
      kind === "paging" ? manager.loadEarlier("old") : (manager as any).refreshTranscript("old");
    await flush();
    (manager as any).trimIdleChats();
    expect(manager.getState().chats.old).toBeUndefined();
    release({ rows: [{ row_id: 2, text: "late" }], next_cursor: null });
    await pending;
    expect(manager.getState().chats.old).toBeUndefined();
    expect(Object.keys(manager.getState().chats)).toHaveLength(8);
    manager.dispose();
  },
);
it("flushes pending starts and approvals before deciding which old sessions may be detached", async () => {
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const { emptyChat } = await import("./reducer");
  const ids = ["running", "approval", ...Array.from({ length: 6 }, (_, n) => "idle" + n)];
  (manager as any).recent = ids;
  (manager as any).update({ chats: Object.fromEntries(ids.map((id) => [id, emptyChat()])) });
  const detached: string[] = [];
  client.detachSession = async (id: string) => {
    detached.push(id);
  };
  client.opts.onEvent({ type: "message.start", session_id: "running", payload: {} });
  client.opts.onEvent({
    type: "approval.request",
    session_id: "approval",
    payload: { prompt_id: "p" },
  });
  await manager.openSession("new");
  expect(manager.getState().chats.running.running).toBe(true);
  expect(manager.getState().chats.approval.prompts).toHaveLength(1);
  expect(detached).not.toContain("running");
  expect(detached).not.toContain("approval");
  expect(detached).toHaveLength(1);
  manager.dispose();
});

describe("notification approval actions", () => {
  it("resumes and checks endpoint, generation, prompt and offered choice before denying", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const data = { origin: "https://example.test", session: "s", prompt: "p", generation: "1" };
    await expect(
      manager.denyNotificationApproval({ ...data, origin: "https://other.test" }),
    ).rejects.toThrow();
    expect(await manager.denyNotificationApproval({ ...data, generation: "2" })).toBe("settled");
    expect(await manager.denyNotificationApproval({ ...data, prompt: "other" })).toBe("settled");
    expect(mocks.wire).toHaveLength(0);
    expect(await manager.denyNotificationApproval(data)).toBe("denied");
    expect(mocks.wire).toEqual([
      {
        method: "approval.respond",
        params: { session_id: "s", execution_generation: 1, prompt_id: "p", choice: "deny" },
      },
    ]);
    manager.dispose();
  });
});

it("updates pins immediately, serializes rapid changes and rejects stale inventory", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.storedRows = [
    { id: "a", pinned: false, last_active_at: 1 },
    { id: "b", pinned: false, last_active_at: 2 },
  ];
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let releaseList!: () => void;
  const listWait = new Promise<void>((resolve) => {
    releaseList = resolve;
  });
  mocks.listHook = async (params) => {
    await listWait;
    return { sessions: params.scope === "stored" ? mocks.storedRows : [] };
  };
  const staleRefresh = manager.refreshSessions();
  let releasePin!: () => void;
  const pinWait = new Promise<void>((resolve) => {
    releasePin = resolve;
  });
  const mutations: boolean[] = [];
  mocks.clients[0].mutate = async (
    _id: string,
    _operation: string,
    payload: { pinned: boolean },
  ) => {
    mutations.push(payload.pinned);
    if (mutations.length === 1) await pinWait;
    return {};
  };
  const pin = manager.mutate("a", "sidebar", { pinned: true });
  expect(manager.getState().sessions.map((row) => [row.id, row.pinned])).toEqual([
    ["a", true],
    ["b", false],
  ]);
  const unpin = manager.mutate("a", "sidebar", { pinned: false });
  expect(manager.getState().sessions.find((row) => row.id === "a")?.pinned).toBe(false);
  releaseList();
  await staleRefresh;
  expect(manager.getState().sessions.find((row) => row.id === "a")?.pinned).toBe(false);
  releasePin();
  await Promise.all([pin, unpin]);
  expect(mutations).toEqual([true, false]);
  expect(manager.getState().sessions.find((row) => row.id === "a")?.pinned).toBe(false);
  manager.dispose();
});

it("rolls back a rejected pin and protects acknowledged pins from stale reads", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.storedRows = [{ id: "a", pinned: false }];
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  mocks.clients[0].mutate = async () => {
    throw Error("rejected");
  };
  const rejected = manager.mutate("a", "sidebar", { pinned: true });
  expect(manager.getState().sessions[0].pinned).toBe(true);
  await expect(rejected).rejects.toThrow("rejected");
  expect(manager.getState().sessions[0].pinned).toBe(false);
  let acknowledge!: () => void;
  const pending = new Promise<void>((resolve) => (acknowledge = resolve));
  mocks.clients[0].mutate = async () => {
    await pending;
    return {};
  };
  const pin = manager.mutate("a", "sidebar", { pinned: true });
  let releaseStale!: (value: unknown) => void;
  mocks.listHook = async (params) =>
    params.scope === "stored"
      ? new Promise((resolve) => (releaseStale = resolve))
      : { sessions: [] };
  const stale = manager.refreshSessions();
  acknowledge();
  await pin;
  // The answer from before the pin is old, so the list is read once more.
  mocks.listHook = null;
  mocks.storedRows = [{ id: "a", pinned: true, title: "Read again" }];
  releaseStale({ sessions: [{ id: "a", pinned: false }] });
  await stale;
  expect(manager.getState().sessions[0]).toMatchObject({ pinned: true, title: "Read again" });
  mocks.storedRows = [{ id: "a" }];
  await manager.refreshSessions();
  expect(manager.getState().sessions[0].pinned).toBe(true);
  mocks.listHook = async () => ({ sessions: [{ id: "a" }] });
  expect((await manager.findByTitle("a"))[0]?.pinned).toBe(true);
  mocks.listHook = null;
  mocks.storedRows = [{ id: "a", pinned: false }];
  await manager.refreshSessions();
  expect(manager.getState().sessions[0].pinned).toBe(false);
  manager.dispose();
});

it("caches New Chat models for fifteen minutes and preserves stale data on failure", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const now = vi.spyOn(Date, "now").mockReturnValue(1000000);
  let release!: (value: any) => void;
  let calls = 0;
  mocks.clients[0].request = async () => {
    calls++;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const first = manager.loadNewChatModelCatalogue();
  const duplicate = manager.loadNewChatModelCatalogue();
  expect(calls).toBe(1);
  release({ providers: [{ name: "first" }] });
  await Promise.all([first, duplicate]);
  await manager.loadNewChatModelCatalogue();
  expect(calls).toBe(1);
  now.mockReturnValue(1000000 + 15 * 60 * 1000);
  mocks.clients[0].request = async () => {
    calls++;
    throw Error("offline");
  };
  await expect(manager.loadNewChatModelCatalogue()).rejects.toThrow("offline");
  expect(manager.getNewChatModelCatalogue()).toEqual({ providers: [{ name: "first" }] });
  expect(calls).toBe(2);
  now.mockRestore();
  manager.dispose();
});

it("discards an old gateway's in-flight model catalogue after switching", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  let release!: (value: any) => void;
  mocks.clients[0].request = async () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const oldRequest = manager.loadNewChatModelCatalogue();
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  await manager.configure({ baseUrl: "https://other.test", token: "secret" });
  expect(manager.getNewChatModelCatalogue()).toBeNull();
  release({ providers: [{ name: "old" }] });
  await expect(oldRequest).rejects.toThrow("Gateway changed");
  expect(manager.getNewChatModelCatalogue()).toBeNull();
  manager.dispose();
  vi.unstubAllGlobals();
});

it("clears the visible catalogue and ignores in-flight results when the connected profile changes", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.runtime = { profile_id: "first" };
  client.request = async () => ({ model: "first model" });
  await manager.loadNewChatModelCatalogue();
  expect(manager.getNewChatModelCatalogue()).toEqual({ model: "first model" });

  client.runtime = { profile_id: "second" };
  let release!: (result: unknown) => void;
  client.request = async () => new Promise((resolve) => (release = resolve));
  expect(manager.getNewChatModelCatalogue()).toBeNull();
  const stale = manager.loadNewChatModelCatalogue();

  client.runtime = { profile_id: "third" };
  client.request = async () => ({ model: "third model" });
  await manager.loadNewChatModelCatalogue();
  release({ model: "second model" });
  await expect(stale).rejects.toThrow("Gateway profile changed");
  expect(manager.getNewChatModelCatalogue()).toEqual({ model: "third model" });
  manager.dispose();
});

it("requests only explicitly configured models globally and for the selected session", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const calls: any[] = [];
  mocks.clients[0].request = async (method: string, params: any) => {
    calls.push({ method, params });
    return { providers: [] };
  };
  await manager.modelOptions();
  await manager.modelOptions("session-1");
  expect(calls).toEqual([
    { method: "model.options", params: { explicit_only: true } },
    { method: "model.options", params: { session_id: "session-1", explicit_only: true } },
  ]);
  manager.dispose();
});

it("voice send preserves identical typed draft and fences a cancelled queued request", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "same words");
  await manager.send("s", "same words", undefined, { preserveDraft: true, valid: () => true });
  expect(manager.getState().drafts.s).toBe("same words");
  await expect(
    manager.send("s", "cancelled", undefined, { preserveDraft: true, valid: () => false }),
  ).rejects.toThrow("Voice session ended");
  expect(manager.getState().outbox.filter((x) => x.text === "cancelled")).toHaveLength(0);
  manager.dispose();
});

it("voice transport rejects invalid audio and cancels when the configured endpoint changes", async () => {
  mocks.rows = new Map();
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://example.test", token: "secret" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            mime_type: "application/json",
            data_url: "data:application/json;base64,YWJj",
          }),
          { status: 200 },
        ),
    ) as typeof fetch;
    await expect(
      manager.speakAudio("hello", new AbortController().signal, manager.getEndpointEpoch()),
    ).rejects.toThrow("Invalid audio");
    let resolve!: (response: Response) => void, observed!: AbortSignal;
    globalThis.fetch = vi.fn((url, options) => {
      if (String(url).endsWith("/api/auth/me"))
        return Promise.resolve(new Response("{}", { status: 200 }));
      observed = options!.signal as AbortSignal;
      return new Promise<Response>((r) => {
        resolve = r;
      });
    }) as typeof fetch;
    const pending = manager.transcribeAudio(
      "data:audio/mp4;base64,YWJj",
      new AbortController().signal,
      manager.getEndpointEpoch(),
    );
    await manager.configure({ baseUrl: "https://another.test", token: "new-secret" });
    expect(observed.aborted).toBe(true);
    resolve(new Response(JSON.stringify({ ok: true, transcript: "late" }), { status: 200 }));
    await expect(pending).rejects.toThrow();
  } finally {
    globalThis.fetch = originalFetch;
    manager.dispose();
  }
});

it("failed voice persistence keeps the typed draft and never leaves a queued send", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "same words");
  mocks.fail = true;
  await expect(
    manager.send("s", "same words", undefined, { preserveDraft: true, valid: () => true }),
  ).rejects.toThrow();
  expect(manager.getState().drafts.s).toBe("same words");
  expect(manager.getState().outbox).toHaveLength(0);
  manager.dispose();
});

it("voice transport ignores a response that resolves after its timeout", async () => {
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://example.test", token: "secret" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const originalFetch = globalThis.fetch;
  vi.useFakeTimers();
  try {
    let resolve!: (response: Response) => void, observed!: AbortSignal;
    globalThis.fetch = vi.fn((_url, options) => {
      observed = options!.signal as AbortSignal;
      return new Promise<Response>((r) => {
        resolve = r;
      });
    }) as typeof fetch;
    const pending = manager.transcribeAudio(
      "data:audio/mp4;base64,YWJj",
      new AbortController().signal,
      manager.getEndpointEpoch(),
    );
    const rejected = expect(pending).rejects.toThrow("Audio unavailable");
    await vi.advanceTimersByTimeAsync(45000);
    expect(observed.aborted).toBe(true);
    resolve(new Response(JSON.stringify({ ok: true, transcript: "too late" }), { status: 200 }));
    await rejected;
  } finally {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    manager.dispose();
  }
});

it("voice transport rejects a body that finishes after its deadline", async () => {
  mocks.secure.set(
    "hermes.config.v1",
    JSON.stringify({ version: 1, origin: "https://example.test", token: "secret" }),
  );
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const originalFetch = globalThis.fetch;
  vi.useFakeTimers();
  try {
    let resolve!: (value: { done: boolean; value?: Uint8Array }) => void,
      first = true;
    const reader = {
      read: () =>
        first
          ? ((first = false),
            new Promise((r) => {
              resolve = r;
            }))
          : Promise.resolve({ done: true }),
      releaseLock: () => {},
      cancel: async () => {},
    };
    const response = {
      ok: true,
      headers: new Headers(),
      body: { getReader: () => reader },
    } as unknown as Response;
    globalThis.fetch = vi.fn(async () => response) as typeof fetch;
    const pending = manager.transcribeAudio(
      "data:audio/mp4;base64,YWJj",
      new AbortController().signal,
      manager.getEndpointEpoch(),
    );
    const rejected = expect(pending).rejects.toThrow("Audio unavailable");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(45000);
    resolve({
      done: false,
      value: new TextEncoder().encode(JSON.stringify({ ok: true, transcript: "late" })),
    });
    await rejected;
  } finally {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    manager.dispose();
  }
});

describe("steer delivery", () => {
  async function setup() {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    manager.setDraft("s", "original");
    return { manager, client: mocks.clients[0] };
  }
  it.each(["queued", "redirected"])("returns accepted %s without a fallback", async (status) => {
    const { manager, client } = await setup();
    client.request = async () => ({ status });
    await expect(manager.steer("s", "original")).resolves.toEqual({ status });
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(0);
    manager.dispose();
  });
  it("submits exactly once when the rejection explicitly says not delivered", async () => {
    const { manager, client } = await setup();
    client.request = async () => ({ status: "rejected", delivered: false });
    await manager.steer("s", "original");
    await flush();
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(1);
    manager.dispose();
  });
  it("keeps the draft and never submits when fallback persistence fails", async () => {
    const { manager, client } = await setup();
    client.request = async () => ({ status: "rejected", delivered: false });
    mocks.fail = true;
    await expect(manager.steer("s", "original")).rejects.toThrow("disk full");
    expect(manager.getState().drafts.s).toBe("original");
    expect(manager.getState().outbox).toHaveLength(0);
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(0);
    manager.dispose();
  });
  it.each([
    { status: "rejected" },
    { status: "rejected", delivered: null },
    { voice_stopped: true },
    { status: "unsupported" },
    null,
  ])("keeps draft and avoids fallback for ambiguous response %o", async (result) => {
    const { manager, client } = await setup();
    client.request = async () => result;
    await expect(
      manager
        .steer("s", "original")
        .then(() => manager.replaceDraftIfUnchanged("s", "original", "")),
    ).rejects.toThrow("Steer delivery is uncertain");
    expect(manager.getState().drafts.s).toBe("original");
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(0);
    manager.dispose();
  });
  it("retains a newer draft when the response fails", async () => {
    const { manager, client } = await setup();
    let resolve!: (value: any) => void;
    client.request = () =>
      new Promise((r) => {
        resolve = r;
      });
    const pending = manager
      .steer("s", "original")
      .then(() => manager.replaceDraftIfUnchanged("s", "original", ""));
    manager.setDraft("s", "newer");
    resolve({ status: "rejected" });
    await expect(pending).rejects.toThrow();
    expect(manager.getState().drafts.s).toBe("newer");
    manager.dispose();
  });
  it("does not fall back after the endpoint epoch changes", async () => {
    const { manager, client } = await setup();
    let resolve!: (value: any) => void;
    client.request = () =>
      new Promise((r) => {
        resolve = r;
      });
    const pending = manager.steer("s", "original");
    manager.dispose();
    resolve({ status: "rejected", delivered: false });
    await expect(pending).rejects.toThrow();
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(0);
  });
  it("rejects blank or whitespace-only text before calling session.steer", async () => {
    const { manager, client } = await setup();
    const request = vi.spyOn(client, "request");
    await expect(manager.steer("s", "   \n ")).rejects.toThrow("Enter a message before steering.");
    expect(request).not.toHaveBeenCalled();
    manager.dispose();
  });
  it("rejects when execution_generation is missing or non-integer without calling session.steer", async () => {
    const { manager, client } = await setup();
    const request = vi.spyOn(client, "request");
    client.getSession = () => undefined;
    await expect(manager.steer("s", "steer text")).rejects.toThrow("This chat is still loading");
    expect(request).not.toHaveBeenCalled();
    manager.dispose();
  });
  it.each(["stale_generation", "execution_not_ready", "unsupported_control"])(
    "falls back to prompt.submit once on undelivered correction refusal %s",
    async (reason) => {
      const { manager, client } = await setup();
      const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
      client.request = async () => {
        throw new JsonRpcGatewayError(reason, { code: 4001, data: { reason } });
      };
      await expect(manager.steer("s", "  steer text  ")).resolves.toEqual({
        status: "rejected",
        delivered: false,
      });
      await flush();
      const submits = mocks.wire.filter((x) => x.method === "prompt.submit");
      expect(submits).toHaveLength(1);
      expect(submits[0].params.text).toBe("steer text");
      manager.dispose();
    },
  );
  it("rethrows non-undelivered gateway refusals without calling prompt.submit", async () => {
    const { manager, client } = await setup();
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    client.request = async () => {
      throw new JsonRpcGatewayError("invalid_params", {
        code: 4001,
        data: { reason: "invalid_params" },
      });
    };
    await expect(manager.steer("s", "steer text")).rejects.toThrow("invalid_params");
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(0);
    manager.dispose();
  });
  it("rejects unavailable or localRecovery sessions before calling session.steer", async () => {
    const { manager, client } = await setup();
    const request = vi.spyOn(client, "request");
    await manager.openSession("s");
    client.opts.onSessionUnavailable("s", { reason: "not_found", code: 4004 });
    await flush();
    await expect(manager.steer("s", "steer text")).rejects.toThrow("This chat is unavailable.");
    expect(request).not.toHaveBeenCalled();
    manager.setDraft("orphan", "Saved draft");
    await manager.openLocalRecovery("orphan", manager.getEndpointEpoch());
    await expect(manager.steer("orphan", "steer text")).rejects.toThrow(
      "This chat is unavailable.",
    );
    expect(request).not.toHaveBeenCalled();
    manager.dispose();
  });
});

describe("shared drafts and draft image recovery", () => {
  const shareId = "00000000-0000-4000-8000-000000000001";
  const firstImage = {
    uri: "file:///cache/first.jpg",
    path: "uploads/first.jpg",
    mime: "image/jpeg",
  };
  const secondImage = {
    uri: "file:///cache/second.png",
    path: "uploads/second.png",
    mime: "image/png",
  };

  it("adds shared text and images to the existing draft durably without sending", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "My existing question");
    await manager.setDraftAttachments("s", [firstImage]);
    await manager.importSharedDraft("s", shareId, "A shared article", [secondImage]);
    expect(manager.getState().drafts.s).toBe("My existing question\n\nA shared article");
    expect(manager.getState().chats.s.draftAttachments).toEqual([firstImage, secondImage]);
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire).toEqual([]);
    const saved = cachePayload(mocks.rows.get("state")!);
    expect(saved.drafts.s).toBe("My existing question\n\nA shared article");
    expect(saved.chats.s.draftAttachments).toEqual([firstImage, secondImage]);
    manager.dispose();
  });

  it("checkpoints a failed import on retry without duplicating it or sending it", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "Original");
    await flush();
    const originalCache = mocks.rows.get("state");
    mocks.fail = true;
    const acknowledge = vi.fn();
    await expect(
      manager.importSharedDraft("s", shareId, "Shared", [firstImage]).then(acknowledge),
    ).rejects.toThrow("disk full");
    expect(acknowledge).not.toHaveBeenCalled();
    expect(manager.getState().drafts.s).toBe("Original\n\nShared");
    expect(manager.getState().chats.s.draftAttachments).toEqual([firstImage]);
    expect(manager.getState().error).toContain("original share");
    expect(mocks.rows.get("state")).toBe(originalCache);
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire).toEqual([]);
    mocks.fail = false;
    await manager.importSharedDraft("s", shareId, "Shared", [firstImage]).then(acknowledge);
    expect(acknowledge).toHaveBeenCalledTimes(1);
    await manager.importSharedDraft("s", shareId, "Shared", [firstImage]);
    expect(manager.getState().drafts.s).toBe("Original\n\nShared");
    expect(cachePayload(mocks.rows.get("state")!).chats.s.draftAttachments).toEqual([firstImage]);
    manager.dispose();
  });

  it("keeps a failed transcript transfer retryable without duplicating text or losing images", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "Existing");
    await manager.setDraftAttachments("s", [firstImage]);
    mocks.fail = true;
    await expect(
      manager.importSharedDraft("s", shareId, "Transcript", [], () => true, "transcript"),
    ).rejects.toThrow("disk full");
    expect(manager.getState().drafts.s).toBe("Existing\n\nTranscript");
    expect(manager.getState().error).toContain("transcript");
    expect(manager.getState().outbox).toEqual([]);
    mocks.fail = false;
    await manager.importSharedDraft("s", shareId, "Transcript", [], () => true, "transcript");
    expect(cachePayload(mocks.rows.get("state")!).drafts.s).toBe("Existing\n\nTranscript");
    expect(manager.getState().chats.s.draftAttachments).toEqual([firstImage]);
    manager.dispose();
  });

  it("takes the longest text of a share together with the names of ten files", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    const names = Array.from({ length: 10 }, (_, i) => `@file:${i}${"n".repeat(8_185)}`);
    const text = withFiles("x".repeat(100_000), names);
    await manager.importSharedDraft("s", shareId, text, []);
    expect(manager.getState().drafts.s).toBe(text);
    await expect(
      manager.importSharedDraft("s", crypto.randomUUID(), "x".repeat(200_001), []),
    ).rejects.toThrow("too large");
    manager.dispose();
  });

  it("keeps the import identity after restart and refuses using it for another chat", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    await manager.importSharedDraft("s", shareId, "Saved", [firstImage]);
    manager.dispose();
    const restored = new AppManager();
    await restored.initialize();
    await restored.importSharedDraft("s", shareId, "Saved", [firstImage]);
    expect(restored.getState().drafts.s).toBe("Saved");
    expect(restored.getState().chats.s.draftAttachments).toEqual([firstImage]);
    await expect(
      restored.importSharedDraft("other", shareId, "Saved", [firstImage]),
    ).rejects.toThrow("another chat");
    expect(restored.getState().drafts.other).toBeUndefined();
    expect(restored.getState().outbox).toEqual([]);
    restored.dispose();
  });

  it("retains a shared image draft through session cache trimming and a restart", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    await manager.importSharedDraft("old", shareId, "", [firstImage]);
    for (let n = 0; n < 10; n++) {
      const id = `new${n}`;
      await manager.setDraftAttachments(id, []);
      await manager.openSession(id);
    }
    expect(manager.getState().chats.old.draftAttachments).toEqual([firstImage]);
    manager.dispose();
    const restored = new AppManager();
    await restored.initialize();
    expect(restored.getState().chats.old.draftAttachments).toEqual([firstImage]);
    expect(restored.getState().outbox).toEqual([]);
    restored.dispose();
  });

  it("preserves imported images and identity when an alias resolves to an already-cached session", async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    await manager.setDraftAttachments("canonical", [secondImage]);
    await manager.importSharedDraft("alias", shareId, "Shared", [firstImage]);
    const client = mocks.clients[0];
    client.openSession = async (sessionId: string) => ({
      session_id: sessionId === "alias" ? "canonical" : sessionId,
      execution_generation: 1,
    });
    await manager.openSession("alias");
    expect(manager.getState().activeSessionId).toBe("canonical");
    expect(manager.getState().chats.canonical.draftAttachments).toHaveLength(2);
    expect(manager.getState().chats.canonical.draftAttachments).toEqual(
      expect.arrayContaining([firstImage, secondImage]),
    );
    expect(manager.getState().drafts.canonical).toBe("Shared");
    await manager.importSharedDraft("canonical", shareId, "Shared", [firstImage]);
    expect(manager.getState().drafts.canonical).toBe("Shared");
    expect(manager.getState().chats.canonical.draftAttachments).toHaveLength(2);
    manager.dispose();
  });

  it("preserves both imported drafts when binding an unconfigured cache to the same scoped session", async () => {
    const { emptyChat } = await import("./reducer");
    const otherId = "00000000-0000-4000-8000-000000000002";
    const scoped = {
      sessions: [],
      chats: {
        s: { ...emptyChat(), draftAttachments: [secondImage], importedShareIds: [otherId] },
      },
      drafts: {},
      outbox: [],
      queuedEdits: [],
      nextOrdinal: 1,
      recent: [],
    };
    const unbound = {
      sessions: [],
      chats: { s: { ...emptyChat(), draftAttachments: [firstImage], importedShareIds: [shareId] } },
      drafts: { s: "Shared" },
      outbox: [],
      queuedEdits: [],
      nextOrdinal: 1,
      recent: [],
    };
    mocks.rows = new Map([
      [
        "state:https://a.test",
        JSON.stringify({ version: 1, origin: "https://a.test", payload: scoped }),
      ],
      ["state", JSON.stringify(unbound)],
    ]);
    mocks.openHook = () => new Promise(() => {});
    const manager = new AppManager();
    await manager.initialize();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    try {
      await manager.configure({ baseUrl: "https://a.test", token: "fixture" });
      expect(manager.getState().chats.s.draftAttachments).toHaveLength(2);
      expect(manager.getState().chats.s.draftAttachments).toEqual(
        expect.arrayContaining([firstImage, secondImage]),
      );
      expect(manager.getState().chats.s.importedShareIds).toEqual(
        expect.arrayContaining([shareId, otherId]),
      );
      expect(manager.getState().drafts.s).toBe("Shared");
      await manager.importSharedDraft("s", shareId, "Shared", [firstImage]);
      expect(manager.getState().drafts.s).toBe("Shared");
      expect(manager.getState().chats.s.draftAttachments).toHaveLength(2);
    } finally {
      manager.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("retains every merged image and requires the owner to reduce an oversized draft before sending", async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const canonicalImages = Array.from({ length: 10 }, (_, n) => ({
      ...firstImage,
      uri: `file:///cache/c${n}.jpg`,
      path: `uploads/c${n}.jpg`,
    }));
    const aliasImages = Array.from({ length: 10 }, (_, n) => ({
      ...secondImage,
      uri: `file:///cache/a${n}.png`,
      path: `uploads/a${n}.png`,
    }));
    await manager.setDraftAttachments("canonical", canonicalImages);
    await manager.importSharedDraft("alias", shareId, "Shared", aliasImages);
    const client = mocks.clients[0];
    client.openSession = async (sessionId: string) => ({
      session_id: sessionId === "alias" ? "canonical" : sessionId,
      execution_generation: 1,
    });
    await manager.openSession("alias");
    const combined = manager.getState().chats.canonical.draftAttachments!;
    expect(combined).toHaveLength(20);
    expect(combined).toEqual(expect.arrayContaining([...canonicalImages, ...aliasImages]));
    const wireImages = combined.map(({ path, mime }) => ({ path, mime }));
    await expect(manager.send("canonical", "Shared", wireImages)).rejects.toThrow(/10/);
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire.filter((item) => item.method === "prompt.submit")).toEqual([]);
    expect(manager.getState().chats.canonical.draftAttachments).toHaveLength(20);
    await manager.setDraftAttachments("canonical", combined.slice(0, 19));
    expect(manager.getState().chats.canonical.draftAttachments).toHaveLength(19);
    const chosen = combined.slice(0, 10);
    await manager.setDraftAttachments("canonical", chosen);
    client.opts.onState("offline");
    await manager.send(
      "canonical",
      "Shared",
      chosen.map(({ path, mime }) => ({ path, mime })),
    );
    expect(manager.getState().outbox[0].attachments).toEqual(
      chosen.map(({ path, mime }) => ({ path, mime })),
    );
    expect(manager.getState().chats.canonical.draftAttachments).toEqual([]);
    manager.dispose();
  });

  it("restores the draft and images when saving a send fails", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "Please inspect");
    await manager.setDraftAttachments("s", [firstImage, secondImage]);
    mocks.fail = true;
    await expect(
      manager.send("s", "Please inspect", [{ path: firstImage.path, mime: firstImage.mime }]),
    ).rejects.toThrow("disk full");
    expect(manager.getState().drafts.s).toBe("Please inspect");
    expect(manager.getState().chats.s.draftAttachments).toEqual([firstImage, secondImage]);
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire).toEqual([]);
    mocks.fail = false;
    manager.dispose();
  });

  it("clears only submitted images after a durable send, keeping other draft images", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "Please inspect");
    await manager.setDraftAttachments("s", [firstImage, secondImage]);
    const submission = await manager.send("s", "Please inspect", [
      { path: firstImage.path, mime: firstImage.mime },
    ]);
    expect(manager.getState().chats.s.draftAttachments).toEqual([secondImage]);
    expect(manager.getState().outbox).toMatchObject([
      {
        submission_id: submission,
        attachments: [{ path: firstImage.path, mime: firstImage.mime }],
      },
    ]);
    const saved = cachePayload(mocks.rows.get("state")!);
    expect(saved.chats.s.draftAttachments).toEqual([secondImage]);
    expect(saved.outbox[0].attachments).toEqual([{ path: firstImage.path, mime: firstImage.mime }]);
    manager.dispose();
  });

  it("preserves ordinary text and image drafts during a voice submission", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "unfinished typed draft");
    await manager.setDraftAttachments("s", [firstImage]);
    await manager.send("s", "spoken words", undefined, { preserveDraft: true, valid: () => true });
    expect(manager.getState().drafts.s).toBe("unfinished typed draft");
    expect(manager.getState().chats.s.draftAttachments).toEqual([firstImage]);
    expect(manager.getState().outbox).toMatchObject([{ text: "spoken words" }]);
    expect(cachePayload(mocks.rows.get("state")!).chats.s.draftAttachments).toEqual([firstImage]);
    manager.dispose();
  });

  it("rejects a share that would exceed the image limit without altering the draft", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    const ten = Array.from({ length: 10 }, (_, index) => ({
      ...firstImage,
      path: `uploads/${index}.jpg`,
    }));
    manager.setDraft("s", "Keep me");
    await manager.setDraftAttachments("s", ten);
    await expect(
      manager.importSharedDraft("s", shareId, "Do not append", [secondImage]),
    ).rejects.toThrow("up to 10");
    expect(manager.getState().drafts.s).toBe("Keep me");
    expect(manager.getState().chats.s.draftAttachments).toEqual(ten);
    expect(manager.getState().outbox).toEqual([]);
    manager.dispose();
  });

  it("returns the originally selected destination when a later navigation finishes first", async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    let finishA!: (value: any) => void;
    mocks.clients[0].openSession = async (sessionId: string) =>
      sessionId === "A"
        ? new Promise((resolve) => {
            finishA = resolve;
          })
        : { session_id: sessionId, execution_generation: 1 };
    const selectingA = manager.openSession("A");
    await vi.waitFor(() => expect(finishA).toBeTypeOf("function"));
    await manager.openSession("B");
    expect(manager.getState().activeSessionId).toBe("B");
    finishA({ session_id: "A", execution_generation: 1 });
    const destination = await selectingA;
    expect(destination).toBe("A");
    expect(manager.getState().activeSessionId).toBe("B");
    await expect(
      manager.importSharedDraft(
        destination!,
        shareId,
        "Never to B",
        [firstImage],
        () => manager.getState().activeSessionId === destination,
      ),
    ).rejects.toThrow("cancelled");
    expect(manager.getState().drafts.A).toBeUndefined();
    expect(manager.getState().drafts.B).toBeUndefined();
    expect(manager.getState().chats.A?.draftAttachments).toBeUndefined();
    expect(manager.getState().chats.B?.draftAttachments).toBeUndefined();
    expect(manager.getState().outbox).toEqual([]);
    manager.dispose();
  });

  it("retains both the failed-send image and a newer image added during checkpoint failure", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    manager.setDraft("s", "Please inspect");
    await manager.setDraftAttachments("s", [firstImage]);
    let reject!: (error: Error) => void;
    mocks.blockWrite = () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      });
    const sending = manager.send("s", "Please inspect", [
      { path: firstImage.path, mime: firstImage.mime },
    ]);
    await vi.waitFor(() => expect(reject).toBeTypeOf("function"));
    const adding = manager.setDraftAttachments("s", [secondImage]);
    expect(manager.getState().chats.s.draftAttachments).toEqual([secondImage]);
    reject(Error("disk full"));
    await expect(sending).rejects.toThrow("disk full");
    await adding;
    expect(manager.getState().drafts.s).toBe("Please inspect");
    expect(manager.getState().chats.s.draftAttachments).toHaveLength(2);
    expect(manager.getState().chats.s.draftAttachments).toEqual(
      expect.arrayContaining([firstImage, secondImage]),
    );
    expect(cachePayload(mocks.rows.get("state")!).chats.s.draftAttachments).toEqual(
      expect.arrayContaining([firstImage, secondImage]),
    );
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire).toEqual([]);
    manager.dispose();
  });

  it("rechecks cancellation after a queued share waits for an earlier durable import", async () => {
    mocks.rows = new Map();
    const manager = new AppManager();
    await manager.initialize();
    let release!: () => void;
    mocks.blockWrite = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const first = manager.importSharedDraft("s", shareId, "First", []);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    let valid = true;
    const cancelledId = "00000000-0000-4000-8000-000000000002";
    const second = manager.importSharedDraft(
      "s",
      cancelledId,
      "Cancelled",
      [firstImage],
      () => valid,
    );
    const rejected = expect(second).rejects.toThrow("cancelled");
    valid = false;
    release();
    await first;
    await rejected;
    expect(manager.getState().drafts.s).toBe("First");
    expect(manager.getState().chats.s.draftAttachments).toEqual([]);
    expect(manager.getState().chats.s.importedShareIds).toEqual([shareId]);
    const saved = cachePayload(mocks.rows.get("state")!);
    expect(saved.drafts.s).toBe("First");
    expect(saved.chats.s.importedShareIds).toEqual([shareId]);
    expect(manager.getState().outbox).toEqual([]);
    manager.dispose();
  });
});

it("preserves new endpoint and same-endpoint recovery during delayed deletion", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const old = mocks.clients[0];
  let release!: () => void, entered!: () => void;
  let blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  old.mutate = async () => ({ deleted: true });
  old.detachSession = async () => {
    entered();
    await blocked;
  };
  const first = manager.mutate("same", "delete", {}, { discardDraft: true });
  await started;
  await manager.setDraftAttachments("same", [
    { uri: "file:///fixture.png", path: "/new.png", mime: "image/png" },
  ]);
  release();
  await first;
  expect(manager.getState().chats.same.sessionUnavailable).toBe(true);
  expect(manager.getState().chats.same.draftAttachments).toHaveLength(1);
  await manager.setDraftAttachments("same", []);
  blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const second = manager.mutate("other", "delete", {});
  await started;
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  try {
    await manager.configure({ baseUrl: "https://new.example", token: "fixture" });
    await manager.setDraftAttachments("other", [
      { uri: "file:///fixture.png", path: "/other.png", mime: "image/png" },
    ]);
    release();
    await second;
    expect(manager.getState().chats.other.draftAttachments).toHaveLength(1);
  } finally {
    release();
    manager.dispose();
    vi.unstubAllGlobals();
  }
});

it("discards an unsent draft and attachments only after delete succeeds", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "fixture");
  mocks.storedRows = [{ id: "s", title: "Untitled chat" }];
  const manager = new AppManager();
  try {
    await manager.initialize();
    await flush();
    manager.setDraft("s", "Unsent note");
    await manager.setDraftAttachments("s", [
      { uri: "file:///fixture.png", path: "/fixture.png", mime: "image/png" },
    ]);
    const client = mocks.clients[0];
    client.mutate = async () => {
      throw new Error("Delete rejected");
    };
    await expect(manager.mutate("s", "delete", {}, { discardDraft: true })).rejects.toThrow(
      "Delete rejected",
    );
    expect(manager.getState().drafts.s).toBe("Unsent note");
    expect(manager.getState().chats.s.draftAttachments).toHaveLength(1);
    client.mutate = async () => {
      mocks.storedRows = [];
      return { deleted: true };
    };
    await manager.mutate("s", "delete", {}, { discardDraft: true });
    expect(manager.getState().drafts.s).toBeUndefined();
    expect(manager.getState().chats.s).toBeUndefined();
    expect(manager.getState().sessions.some((row) => row.id === "s")).toBe(false);
    expect(cachePayload(mocks.rows.get("state:https://example.test")!).drafts.s).toBeUndefined();
  } finally {
    manager.dispose();
  }
});

it("applies queued edit only while captured draft and endpoint remain unchanged", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "original");
  const captured = manager.captureDraft("s");
  manager.setDraft("s", "changed");
  manager.setDraft("s", "original");
  manager.replaceCapturedDraft("s", captured, "queued");
  expect(manager.getState().drafts.s).toBe("original");
  manager.replaceCapturedDraft("s", manager.captureDraft("s"), "queued");
  expect(manager.getState().drafts.s).toBe("queued");
  manager.dispose();
});

it("secure cancellation and late actions belong only to their request", async () => {
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const first = client.opts.requestSecret("sudo", {}, new AbortController().signal);
  const old = manager.getState().secureRequest!;
  const second = client.opts.requestSecret("secret", {}, new AbortController().signal);
  manager.declineSecret(old);
  // The contract's empty answer means declined.
  await expect(first).resolves.toBe("");
  const current = manager.getState().secureRequest!;
  expect(current.method).toBe("secret");
  manager.answerSecret(old, "stale");
  manager.declineSecret(old);
  expect(manager.getState().secureRequest).toBe(current);
  manager.declineSecret(current);
  await expect(second).resolves.toBe("");
  expect(manager.getState().secureRequest).toBeNull();
  manager.dispose();
});

it("limits how many secure requests wait, and declines them all at once", async () => {
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const ask = () => mocks.clients[0].opts.requestSecret("sudo", {}, new AbortController().signal);
  const waiting = Array.from({ length: 5 }, ask);
  expect(manager.getState().secureWaiting).toBe(4);
  // One more is declined at once and raises no alert.
  await expect(ask()).resolves.toBe("");
  expect(manager.getState().secureWaiting).toBe(4);
  expect(mocks.secureAlerts).toHaveLength(5);

  manager.declineAllSecrets();
  expect(manager.getState()).toMatchObject({ secureRequest: null, secureWaiting: 0 });
  await expect(Promise.all(waiting)).resolves.toEqual(["", "", "", "", ""]);
  expect(mocks.secureAlerts).toEqual([]);
  // The next one is asked again.
  void ask().catch(() => {});
  expect(manager.getState().secureRequest).not.toBeNull();
  manager.dispose();
});

it("answers overlapping secure requests in order and withdraws only the aborted one", async () => {
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const ask = (session_id: string) => {
    const abort = new AbortController();
    return { abort, answer: client.opts.requestSecret("sudo", { session_id }, abort.signal) };
  };
  const shown = () => [
    manager.getState().secureRequest?.params.session_id,
    manager.getState().secureWaiting,
  ];
  const [a, b, c, d] = ["a", "b", "c", "d"].map(ask);
  expect(shown()).toEqual(["a", 3]);
  expect(mocks.secureAlerts).toEqual([1, 2, 3, 4].map((id) => `https://old.example ${id}`));
  // A withdrawn request that is still waiting must not disturb the one being typed into.
  const typing = manager.getState().secureRequest;
  b.abort.abort();
  await expect(b.answer).rejects.toThrow("cancelled");
  expect(manager.getState().secureRequest).toBe(typing);
  expect(shown()).toEqual(["a", 2]);
  manager.answerSecret(typing!, "for a");
  await expect(a.answer).resolves.toBe("for a");
  expect(mocks.secureAlerts).toEqual(["https://old.example 3", "https://old.example 4"]);
  expect(shown()).toEqual(["c", 1]);
  c.abort.abort();
  await expect(c.answer).rejects.toThrow("cancelled");
  expect(shown()).toEqual(["d", 0]);
  const rejected = expect(d.answer).rejects.toThrow("disposed");
  manager.dispose();
  await rejected;
  expect(mocks.secureAlerts).toEqual([]);
});

it("clears only its latest recovered draft warning", async () => {
  const manager = new AppManager();
  await manager.initialize();
  mocks.fail = true;
  manager.setDraft("s", "first");
  await flush();
  expect(manager.getState().error).toBe("Could not save your draft.");
  mocks.fail = false;
  manager.setDraft("s", "second");
  leaveApp();
  await flush();
  expect(manager.getState().error).toBeNull();
  manager.dispose();
});

it("does not let an earlier successful checkpoint clear a newer failure or an unrelated error", async () => {
  const manager = new AppManager();
  await manager.initialize();
  let release!: () => void, entered!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let count = 0;
  mocks.writeHook = async () => {
    if (++count === 1) {
      entered();
      await blocked;
    } else throw Error("disk full");
  };
  manager.setDraft("s", "first");
  await started;
  manager.setDraft("s", "second");
  leaveApp();
  release();
  await flush();
  expect(manager.getState().error).toBe("Could not save your draft.");
  mocks.writeHook = null;
  (manager as any).update({ error: "Unrelated connection error" });
  manager.setDraft("s", "third");
  leaveApp();
  await flush();
  expect(manager.getState().error).toBe("Unrelated connection error");
  manager.dispose();
});

it("does not apply a captured queued edit after an endpoint change", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const captured = manager.captureDraft("s");
  vi.stubGlobal("fetch", async () => ({ ok: true }));
  try {
    await manager.configure({ baseUrl: "https://new.example", token: "fixture" });
    manager.replaceCapturedDraft("s", captured, "queued");
    expect(manager.getState().drafts.s ?? "").toBe("");
  } finally {
    manager.dispose();
    vi.unstubAllGlobals();
  }
});

it("keeps a replacement secret request alive after cancellation and an old abort", async () => {
  mocks.secure.set("hermes.baseUrl", "https://old.example");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  const oldAbort = new AbortController();
  const oldPromise = client.opts.requestSecret("sudo", {}, oldAbort.signal);
  const old = manager.getState().secureRequest!;
  manager.declineSecret(old);
  await expect(oldPromise).resolves.toBe("");
  const nextPromise = client.opts.requestSecret("secret", {}, new AbortController().signal);
  const next = manager.getState().secureRequest!;
  oldAbort.abort();
  manager.answerSecret(old, "stale");
  manager.declineSecret(old);
  expect(manager.getState().secureRequest).toBe(next);
  manager.answerSecret(next, "new answer");
  await expect(nextPromise).resolves.toBe("new answer");
  manager.dispose();
});

it("clears a draft warning when a durable send checkpoints the outbox", async () => {
  const manager = new AppManager();
  await manager.initialize();
  mocks.fail = true;
  manager.setDraft("s", "send this");
  await flush();
  expect(manager.getState().error).toBe("Could not save your draft.");
  mocks.fail = false;
  await manager.send("s");
  expect(manager.getState().error).toBeNull();
  expect(cachePayload(mocks.saved).outbox[0].text).toBe("send this");
  manager.dispose();
});

it("clears a draft warning after a full image checkpoint covers it", async () => {
  const manager = new AppManager();
  await manager.initialize();
  mocks.fail = true;
  manager.setDraft("s", "keep this");
  await flush();
  expect(manager.getState().error).toBe("Could not save your draft.");
  mocks.fail = false;
  await manager.setDraftAttachments("s", [
    { uri: "file:///fixture.png", path: "/new.png", mime: "image/png" },
  ]);
  expect(manager.getState().error).toBeNull();
  expect(cachePayload(mocks.saved).drafts.s).toBe("keep this");
  manager.dispose();
});

it("does not let an older full checkpoint clear a newer failed draft", async () => {
  const manager = new AppManager();
  await manager.initialize();
  mocks.fail = true;
  manager.setDraft("s", "first");
  await flush();
  let release!: () => void, entered!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let count = 0;
  mocks.fail = false;
  mocks.writeHook = async () => {
    if (++count === 1) {
      entered();
      await blocked;
    } else throw Error("disk full");
  };
  const full = manager.setDraftAttachments("s", []);
  await started;
  manager.setDraft("s", "newer");
  leaveApp();
  release();
  await full;
  await flush();
  expect(manager.getState().error).toBe("Could not save your draft.");
  mocks.writeHook = null;
  (manager as any).update({ error: "Unrelated connection error" });
  await manager.setDraftAttachments("s", []);
  expect(manager.getState().error).toBe("Unrelated connection error");
  manager.dispose();
});

it("records only the matching typed completion without exporting message content", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  conversationDiagnostics.setEnabled(true);
  const submission = await manager.send("s", "private words");
  await flush();
  const client = mocks.clients[0];
  client.opts.onEvent({
    type: "message.complete",
    session_id: "s",
    payload: { text: "unrelated", persisted_turn: { submission_id: "other" } },
  });
  expect(conversationDiagnostics.export().map((e) => e.stage)).toEqual([
    "submission_start",
    "submission_saved",
  ]);
  client.opts.onEvent({
    type: "message.complete",
    session_id: "wrong-session",
    payload: { text: "other", persisted_turn: { submission_id: submission } },
  });
  expect(conversationDiagnostics.export().map((e) => e.stage)).toEqual([
    "submission_start",
    "submission_saved",
  ]);
  const event = {
    type: "message.complete",
    session_id: "s",
    payload: { text: "private answer", persisted_turn: { submission_id: submission } },
  };
  client.opts.onEvent(event);
  client.opts.onEvent(event);
  const result = conversationDiagnostics.export();
  expect(result.map((e) => e.stage)).toEqual([
    "submission_start",
    "submission_saved",
    "reply_complete",
  ]);
  expect(JSON.stringify(result)).not.toContain("private");
  manager.dispose();
});

it("reports the created session before an open failure and never repeats creation", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.createSession = vi.fn(async () => ({ session_id: "created" }));
  mocks.openHook = async () => {
    throw new Error("open failed");
  };
  const receipt = vi.fn();
  await expect(manager.createSession({ cwd: "/work" }, { onCreated: receipt })).rejects.toThrow(
    "open failed",
  );
  expect(receipt).toHaveBeenCalledWith("created");
  expect(client.createSession).toHaveBeenCalledTimes(1);
  manager.dispose();
});
it("returns the known created session if inventory refresh fails after open", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.createSession = vi.fn(async () => ({ session_id: "created" }));
  mocks.listHook = async () => {
    throw new Error("inventory failed");
  };
  expect(await manager.createSession()).toBe("created");
  expect(client.createSession).toHaveBeenCalledTimes(1);
  manager.dispose();
});

it("atomically consumes only explicitly sent room images while preserving the typed draft", async () => {
  const manager = new AppManager();
  await manager.initialize();
  manager.setDraft("s", "typed");
  const image = (path: string) => ({ path, mime: "image/jpeg", uri: path });
  await manager.setDraftAttachments("s", [image("A"), image("B")]);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  mocks.blockWrite = () => blocked;
  const sending = manager.send("s", "", [image("B")], {
    preserveDraft: true,
    consumeAttachments: true,
  });
  await vi.waitFor(() => expect(manager.getState().outbox).toHaveLength(1));
  const adding = manager.setDraftAttachments("s", [image("A"), image("C")]);
  release();
  await Promise.all([sending, adding]);
  expect(manager.getState().drafts.s).toBe("typed");
  expect(manager.getState().chats.s.draftAttachments?.map((x) => x.path)).toEqual(["A", "C"]);
  expect(manager.getState().outbox).toHaveLength(1);
  expect(manager.getState().outbox[0].attachments?.map((x) => x.path)).toEqual(["B"]);
  const saved = cachePayload(mocks.saved);
  expect(saved.chats.s.draftAttachments.map((x: any) => x.path)).toEqual(["A", "C"]);
  manager.dispose();
});
it("keeps selected room images when the outbox checkpoint fails", async () => {
  const manager = new AppManager();
  await manager.initialize();
  await manager.setDraftAttachments("s", [{ path: "B", mime: "image/jpeg", uri: "B" }]);
  mocks.fail = true;
  await expect(
    manager.send("s", "", [{ path: "B", mime: "image/jpeg" }], {
      preserveDraft: true,
      consumeAttachments: true,
    }),
  ).rejects.toThrow();
  expect(manager.getState().chats.s.draftAttachments?.map((x) => x.path)).toEqual(["B"]);
  expect(manager.getState().outbox).toHaveLength(0);
  manager.dispose();
});

function entryFor(manager: AppManager) {
  const epoch = manager.getEndpointEpoch(),
    origin = manager.getConfiguredOrigin();
  return new VoiceEntryTransaction(epoch, origin, () => ({
    epoch: manager.getEndpointEpoch(),
    origin: manager.getConfiguredOrigin(),
    revision: manager.getNavigationRevision(),
    session: manager.getState().activeSessionId,
  }));
}
it("does not publish a created voice destination after leaving it during inventory refresh", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.createSession = vi.fn(async () => ({ session_id: "created" }));
  let release!: (v: any) => void;
  const pending = new Promise<any>((resolve) => {
    release = resolve;
  });
  mocks.listHook = () => pending;
  const tx = entryFor(manager);
  const creating = manager.createSession({}, { valid: tx.owns, onActivated: tx.activated });
  await vi.waitFor(() => expect(manager.getState().activeSessionId).toBe("created"));
  manager.goHome();
  release({ sessions: [] });
  const target = await creating;
  expect(tx.publish(target)).toBe(false);
  mocks.listHook = null;
  await manager.openSession("created");
  expect(
    consumeVoiceEntry(
      manager.getEndpointEpoch(),
      manager.getConfiguredOrigin(),
      "created",
      manager.getNavigationRevision(),
    ),
  ).toBe(false);
  manager.dispose();
});
it("rejects delayed creation after Home navigation ABA but allows its receipt", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let release!: (v: any) => void;
  client.createSession = vi.fn(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const tx = entryFor(manager),
    receipt = vi.fn();
  const creating = manager.createSession(
    {},
    { valid: tx.owns, onCreated: receipt, onActivated: tx.activated },
  );
  await manager.openSession("other");
  manager.goHome();
  release({ session_id: "created" });
  await expect(creating).rejects.toThrow("cancelled");
  expect(receipt).toHaveBeenCalledWith("created");
  expect(manager.getState().activeSessionId).toBeNull();
  expect(tx.owns()).toBe(false);
  tx.cancel();
  manager.dispose();
});
it("publishes exactly once after its own manager activation and refresh", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  mocks.clients[0].createSession = vi.fn(async () => ({ session_id: "created" }));
  const tx = entryFor(manager);
  const target = await manager.createSession({}, { valid: tx.owns, onActivated: tx.activated });
  expect(tx.publish(target)).toBe(true);
  const args = [
    manager.getEndpointEpoch(),
    manager.getConfiguredOrigin(),
    target,
    manager.getNavigationRevision(),
  ] as const;
  expect(consumeVoiceEntry(...args)).toBe(true);
  expect(consumeVoiceEntry(...args)).toBe(false);
  manager.dispose();
});

it("recovers a known create by opening its exact id without creating again", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.createSession = vi.fn(async () => ({ session_id: "known" }));
  let known = "";
  const first = entryFor(manager);
  mocks.openHook = async () => {
    throw new Error("failed open");
  };
  await expect(
    manager.createSession(
      {},
      {
        valid: first.owns,
        onCreated: (id) => {
          known = id;
        },
        onActivated: first.activated,
      },
    ),
  ).rejects.toThrow("failed open");
  expect(known).toBe("known");
  mocks.openHook = null;
  const retry = entryFor(manager);
  const resolved = await manager.openSession(known, {
    valid: retry.owns,
    onActivated: retry.activated,
  });
  expect(retry.publish(resolved ?? known)).toBe(true);
  expect(client.createSession).toHaveBeenCalledTimes(1);
  expect(
    consumeVoiceEntry(
      manager.getEndpointEpoch(),
      manager.getConfiguredOrigin(),
      "known",
      manager.getNavigationRevision(),
    ),
  ).toBe(true);
  manager.dispose();
});

it("opens a provisional chat immediately and migrates drafts cleanly when session.create finishes", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let releaseCreate!: (snapshot: any) => void;
  const fullSnapshot = {
    session_id: "created-live",
    subscription_id: "sub-live",
    replay_epoch: "ep-1",
    last_sequence: 0,
    revision: 0,
    execution_generation: 0,
    running: false,
    messages: [],
    message_count: 0,
    pending: [],
    prompts: [],
    info: { model: "gpt-5", cwd: "/repo" },
  };
  client.createSession = vi.fn(
    () =>
      new Promise((resolve) => {
        releaseCreate = (snap) => {
          client.opts.onSnapshot(snap.session_id, snap, "resume");
          resolve(snap);
        };
      }),
  );
  client.getSession = vi.fn((id: string) => (id === "created-live" ? fullSnapshot : undefined));
  const openSpy = vi.spyOn(client, "openSession");
  const requestOrig = client.request.bind(client);
  const transcriptSpy = vi.fn();
  client.request = (method: string, params: any) => {
    if (method === "session.transcript") transcriptSpy(params);
    return requestOrig(method, params);
  };

  const { provisionalId, promise } = manager.beginCreateSession({ cwd: "/repo" });
  const revisionBefore = manager.getNavigationRevision();
  expect(provisionalId.startsWith("creating:")).toBe(true);
  expect(manager.getState().activeSessionId).toBe(provisionalId);
  expect(manager.getState().chats[provisionalId]?.creating).toBe(true);

  manager.setDraft(provisionalId, "hello before create");
  expect(manager.getState().drafts[provisionalId]).toBe("hello before create");

  const resolvedPromise = manager.resolvePendingCreate(provisionalId);
  releaseCreate(fullSnapshot);
  const realId = await Promise.all([promise, resolvedPromise]).then(([a]) => a);

  expect(realId).toBe("created-live");
  expect(manager.getState().activeSessionId).toBe("created-live");
  expect(manager.getNavigationRevision()).toBe(revisionBefore);
  expect(manager.getState().drafts["created-live"]).toBe("hello before create");
  expect(manager.getState().drafts[provisionalId]).toBeUndefined();
  expect(manager.getState().chats[provisionalId]).toBeUndefined();
  expect(manager.getState().chats["created-live"]?.cursor).toBeNull();
  expect(manager.getState().sessions.some((s) => s.id === "created-live")).toBe(true);
  expect(openSpy).not.toHaveBeenCalled();
  expect(transcriptSpy).not.toHaveBeenCalled();
  expect(await manager.resolvePendingCreate(provisionalId)).toBe("created-live");
  manager.dispose();
});

it("does not yank navigation back if user leaves before background creation finishes", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let releaseCreate!: (snapshot: any) => void;
  client.createSession = vi.fn(
    () =>
      new Promise((resolve) => {
        releaseCreate = resolve;
      }),
  );
  const { provisionalId, promise } = manager.beginCreateSession({});
  expect(manager.getState().activeSessionId).toBe(provisionalId);
  manager.goHome();
  expect(manager.getState().activeSessionId).toBeNull();
  releaseCreate({
    session_id: "created-bg",
    messages: [],
    message_count: 0,
    pending: [],
    prompts: [],
  });
  await promise;
  expect(manager.getState().activeSessionId).toBeNull();
  expect(manager.getState().chats[provisionalId]).toBeUndefined();
  expect(manager.getState().sessions.some((s) => s.id === "created-bg")).toBe(true);
  manager.dispose();
});

it("preserves draft on background create failure and supports in-place retry", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  let attempt = 0;
  client.createSession = vi.fn(async () => {
    attempt++;
    if (attempt === 1) throw new Error("Gateway busy");
    return { session_id: "retried-id", messages: [], message_count: 0, pending: [], prompts: [] };
  });
  const { provisionalId, promise } = manager.beginCreateSession({ cwd: "/work" });
  manager.setDraft(provisionalId, "keep my draft");
  await expect(promise).rejects.toThrow("Gateway busy");
  expect(manager.getState().activeSessionId).toBe(provisionalId);
  expect(manager.getState().chats[provisionalId]?.createError).toBe("Gateway busy");
  expect(manager.getState().drafts[provisionalId]).toBe("keep my draft");

  const realId = await manager.retryCreateSession(provisionalId);
  expect(realId).toBe("retried-id");
  expect(manager.getState().activeSessionId).toBe("retried-id");
  expect(manager.getState().drafts["retried-id"]).toBe("keep my draft");
  manager.dispose();
});

describe("a chat that did not start", () => {
  const image = { uri: "file:///one.jpg", path: "/images/one.jpg", mime: "image/jpeg" };
  const created = (id: string) => ({
    session_id: id,
    messages: [],
    message_count: 0,
    pending: [],
    prompts: [],
  });
  const start = async () => {
    mocks.rows ??= new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    return { manager, client: mocks.clients.at(-1) };
  };
  const saved = () => cachePayload(mocks.rows!.get("state:https://example.test")!);
  const failing = async (text = "") => {
    const app = await start();
    app.client.createSession = vi.fn(async () => {
      throw new Error("Gateway busy");
    });
    const { provisionalId: id, promise } = app.manager.beginCreateSession({
      cwd: "/work",
      model: "gpt-5",
    });
    if (text) app.manager.setDraft(id, text);
    await expect(promise).rejects.toThrow("Gateway busy");
    return { ...app, id };
  };

  it("keeps its text when the owner leaves before creation fails", async () => {
    const { manager, client } = await start();
    let fail!: (error: Error) => void;
    client.createSession = vi.fn(() => new Promise((_resolve, reject) => (fail = reject)));
    const { provisionalId: id, promise } = manager.beginCreateSession({ cwd: "/work" });
    manager.setDraft(id, "a long prompt");
    manager.goHome();
    fail(new Error("timed out"));
    await expect(promise).rejects.toThrow("timed out");
    expect(manager.getState()).toMatchObject({
      activeSessionId: null,
      drafts: { [id]: "a long prompt" },
      chats: { [id]: { creating: false, createError: "timed out" } },
    });
    manager.dispose();
  });

  it("keeps its text and images after Back, another chat and another new chat", async () => {
    const { manager, client, id } = await failing("a long prompt");
    await manager.setDraftAttachments(id, [image]);
    manager.goHome();
    await manager.openSession("other");
    client.createSession = vi.fn(() => new Promise(() => {}));
    manager.beginCreateSession({});
    expect(manager.getState().drafts[id]).toBe("a long prompt");
    expect(manager.getState().chats[id]?.draftAttachments).toEqual([image]);

    await manager.openUnstartedChat(id);
    expect(manager.getState().activeSessionId).toBe(id);
    client.createSession = vi.fn(async () => created("real"));
    expect(await manager.retryCreateSession(id)).toBe("real");
    expect(client.createSession).toHaveBeenCalledWith({
      cwd: "/work",
      model: "gpt-5",
      request_id: expect.any(String),
    });
    expect(manager.getState().drafts).toMatchObject({ real: "a long prompt" });
    expect(manager.getState().chats.real?.draftAttachments).toEqual([image]);
    await flush();
    expect(Object.keys({ ...saved().chats, ...saved().drafts })).not.toContain(id);
    manager.dispose();
  });

  it("restores its text, model and workspace after Android stops the app", async () => {
    const first = await start();
    first.client.createSession = vi.fn(() => new Promise(() => {}));
    const { provisionalId: id } = first.manager.beginCreateSession({
      cwd: "/work",
      model: "gpt-5",
      provider: "openai",
    });
    first.manager.setDraft(id, "a");
    first.manager.setDraft(id, "a long prompt");
    await flush();
    // Nothing runs before Android ends the process, so there is no dispose() here.
    const { manager, client } = await start();
    expect(manager.getState().drafts[id]).toBe("a long prompt");
    expect(manager.getState().chats[id]).toMatchObject({
      creating: false,
      createError: expect.stringContaining("before it started"),
    });
    await manager.openUnstartedChat(id);
    client.createSession = vi.fn(async () => created("real"));
    await manager.retryCreateSession(id);
    // The gateway may have created it already, and then answers this repeat with the same chat.
    expect(client.createSession).toHaveBeenCalledWith(first.client.createSession.mock.calls[0][0]);
    expect(client.createSession).toHaveBeenCalledWith({
      cwd: "/work",
      model: "gpt-5",
      provider: "openai",
      request_id: expect.any(String),
    });
    expect(manager.getState().drafts.real).toBe("a long prompt");
    first.manager.dispose();
    manager.dispose();
  });

  it.each([
    ["Home", (manager: AppManager) => manager.goHome()],
    ["another chat", (manager: AppManager) => void manager.openSession("other")],
    ["another new chat", (manager: AppManager) => void manager.beginCreateSession({})],
  ])("leaves nothing behind for %s when it holds no work", async (_place, leave) => {
    const { manager, client, id } = await failing();
    expect(manager.getState().chats[id]?.createError).toBe("Gateway busy");
    client.createSession = vi.fn(() => new Promise(() => {}));
    leave(manager);
    expect(manager.getState().chats[id]).toBeUndefined();
    await flush();
    expect(JSON.stringify([...mocks.rows!])).not.toContain("creating:");
    manager.dispose();
  });

  it("is still open and can be started after a new setup code for the same gateway", async () => {
    const { manager, id } = await failing();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    await manager.configure({ baseUrl: "https://example.test", token: "new-token" });
    expect(manager.getState()).toMatchObject({
      activeSessionId: id,
      chats: { [id]: { creating: false, createError: "Gateway busy" } },
    });
    manager.setDraft(id, "typed after setup");
    expect(manager.getState().drafts[id]).toBe("typed after setup");
    mocks.clients.at(-1).createSession = vi.fn(async () => created("real"));
    expect(await manager.retryCreateSession(id)).toBe("real");
    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("is removed from the phone only when the owner discards it", async () => {
    const { manager, id } = await failing("a long prompt");
    // Later text is saved in its own row, apart from the rest of the state.
    manager.setDraft(id, "a long prompt, continued");
    await flush();
    expect(saved().drafts[id]).toBe("a long prompt");
    expect(mocks.rows!.get("drafts:https://example.test")).toContain("a long prompt, continued");
    await manager.discardUnstartedChat(id);
    expect(manager.getState()).toMatchObject({ activeSessionId: null });
    expect(manager.getState().drafts[id]).toBeUndefined();
    expect(JSON.stringify([...mocks.rows!])).not.toContain("a long prompt");
    // A keystroke that was already on its way must not bring the chat back.
    manager.setDraft(id, "a long prompt!");
    await manager.setDraftAttachments(id, [image]);
    expect(manager.getState().drafts[id]).toBeUndefined();
    expect(manager.getState().chats[id]).toBeUndefined();
    await expect(manager.openUnstartedChat(id)).rejects.toThrow("no longer available");
    manager.dispose();
  });

  it("starts again when the owner sends its text", async () => {
    const { manager, client, id } = await failing("a long prompt");
    await expect(manager.resolvePendingCreate(id)).rejects.toThrow("Gateway busy");
    expect(manager.getState().chats[id]?.createError).toBe("Gateway busy");
    client.createSession = vi.fn(async () => created("real"));
    expect(await manager.resolvePendingCreate(id)).toBe("real");
    expect(manager.getState()).toMatchObject({
      activeSessionId: "real",
      drafts: { real: "a long prompt" },
    });
    expect(await manager.resolvePendingCreate(id)).toBe("real");
    expect(client.createSession).toHaveBeenCalledTimes(1);
    manager.dispose();
  });

  it("repeats the request that had no answer, and asks anew after a refusal", async () => {
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    const { manager, client, id } = await failing("a long prompt");
    const requests: string[] = [client.createSession.mock.calls[0][0].request_id];
    client.createSession = vi.fn(async (options: any) => {
      requests.push(options.request_id);
      throw requests.length < 3
        ? new Error("request timed out")
        : new JsonRpcGatewayError("refused", { code: 4001 });
    });
    await expect(manager.retryCreateSession(id)).rejects.toThrow("timed out");
    expect(requests[1]).toBe(requests[0]);
    // Hermes no longer knows the first request, so the same press asks for a new chat.
    await expect(manager.retryCreateSession(id)).rejects.toThrow("refused");
    expect(requests[2]).toBe(requests[0]);
    expect(requests).toHaveLength(4);
    await expect(manager.retryCreateSession(id)).rejects.toThrow("refused");
    expect(requests).toHaveLength(5);
    expect(new Set(requests.slice(2)).size).toBe(3);
    manager.dispose();
  });

  it("does not ask for a second chat when only opening the new one was refused", async () => {
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    const { manager, client, id } = await failing("a long prompt");
    const first = client.createSession.mock.calls[0][0].request_id;
    client.createSession = vi.fn(async () => ({ session_id: "real" }));
    const open = client.openSession;
    client.openSession = async () => {
      throw new JsonRpcGatewayError("busy", { code: 4009 });
    };
    await expect(manager.retryCreateSession(id)).rejects.toThrow("busy");
    client.openSession = open;
    expect(await manager.retryCreateSession(id)).toBe("real");
    expect(client.createSession.mock.calls.map(([options]: any) => options.request_id)).toEqual([
      first,
      first,
    ]);
    manager.dispose();
  });

  it("keeps a draft that was typed in the chat meanwhile", async () => {
    const { manager, client, id } = await failing("a long prompt");
    manager.setDraft("real", "typed there");
    client.createSession = vi.fn(async () => created("real"));
    await manager.retryCreateSession(id);
    expect(manager.getState().drafts).toEqual({ real: "typed there\n\na long prompt" });
    manager.dispose();
  });

  it("saves its model and workspace with later text when the first save failed", async () => {
    const { manager, client } = await start();
    client.createSession = vi.fn(() => new Promise(() => {}));
    const { provisionalId: id } = manager.beginCreateSession({ cwd: "/work", model: "gpt-5" });
    mocks.fail = true;
    manager.setDraft(id, "a");
    await flush();
    expect(manager.getState().error).toBe("Could not save your draft.");
    mocks.fail = false;
    manager.setDraft(id, "a long");
    await flush();
    expect(manager.getState().error).toBeNull();
    expect(saved().chats[id].createOptions).toMatchObject({ cwd: "/work", model: "gpt-5" });
    expect(saved().drafts[id]).toBe("a long");
    manager.dispose();
  });

  it("does not queue a message that could never be delivered", async () => {
    const { manager, id } = await failing("a long prompt");
    await expect(manager.send(id, "spoken text")).rejects.toThrow("not started yet");
    expect(manager.getState().outbox).toEqual([]);
    expect(manager.getState().drafts[id]).toBe("a long prompt");
    manager.dispose();
  });

  it("cannot be discarded while the gateway is creating it", async () => {
    const { manager, client } = await start();
    client.createSession = vi.fn(() => new Promise(() => {}));
    const { provisionalId: id } = manager.beginCreateSession({});
    manager.setDraft(id, "a long prompt");
    await manager.discardUnstartedChat(id);
    expect(manager.getState().drafts[id]).toBe("a long prompt");
    manager.dispose();
  });

  it("gives a late keystroke and image to the chat that the gateway created", async () => {
    const { manager, client } = await start();
    client.createSession = vi.fn(async () => created("real"));
    const { provisionalId: id, promise } = manager.beginCreateSession({});
    await manager.setDraftAttachments(id, [image]);
    await promise;
    const second = { ...image, path: "/images/two.jpg" };
    manager.setDraft(id, "late text");
    await manager.setDraftAttachments(id, (current) => [...current, second]);
    expect(manager.getState().drafts).toMatchObject({ real: "late text" });
    expect(manager.getState().chats.real?.draftAttachments).toEqual([image, second]);
    expect(manager.getState().chats[id]).toBeUndefined();
    expect(manager.currentSessionId(id)).toBe("real");
    manager.dispose();
  });

  it("offers Retry when new connection details stop its creation", async () => {
    const { manager, client } = await start();
    client.createSession = vi.fn(() => new Promise(() => {}));
    const { provisionalId: id } = manager.beginCreateSession({});
    manager.setDraft(id, "a long prompt");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true })),
    );
    await manager.configure({ baseUrl: "https://example.test", token: "new-secret" });
    vi.unstubAllGlobals();
    expect(manager.getState().drafts[id]).toBe("a long prompt");
    expect(manager.getState().chats[id]).toMatchObject({
      creating: false,
      createError: expect.stringContaining("connection changed"),
    });
    manager.dispose();
  });
});

it("dismisses review summaries individually or all at once and schedules persistence", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.opts.onEvent({
    session_id: "s1",
    sequence: 1,
    type: "review.summary",
    payload: { text: "Self-improvement review: Skill 'alpha' patched" },
  });
  client.opts.onEvent({
    session_id: "s1",
    sequence: 2,
    type: "review.summary",
    payload: { text: "Self-improvement review: Skill 'beta' patched" },
  });
  await new Promise((resolve) => setTimeout(resolve, 60));

  expect(manager.getState().chats.s1?.reviewSummaries).toEqual([
    { id: "1", text: "Self-improvement review: Skill 'alpha' patched" },
    { id: "2", text: "Self-improvement review: Skill 'beta' patched" },
  ]);

  // Dismissing an unknown id is a no-op.
  manager.dismissReviewSummary("s1", "missing");
  expect(manager.getState().chats.s1?.reviewSummaries).toHaveLength(2);

  // Dismissing a single id removes only that summary.
  manager.dismissReviewSummary("s1", "1");
  expect(manager.getState().chats.s1?.reviewSummaries).toEqual([
    { id: "2", text: "Self-improvement review: Skill 'beta' patched" },
  ]);

  // Dismissing without an id clears all summaries for the session.
  manager.dismissReviewSummary("s1");
  expect(manager.getState().chats.s1?.reviewSummaries).toEqual([]);
  manager.dispose();
});

describe("AUD-607 bounded transcript confirmation and retry", () => {
  it("stops within MAX_AUTO_CONFIRM_PAGES on the 80-disjoint-page probe, preserves resume rows, and continues safely via loadOlder", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    const resumeRow = { row_id: "resume-only", role: "assistant", text: "Preserved resume row" };
    client.openSession = async (session_id: string) => {
      const snapshot = { session_id, messages: [resumeRow] };
      client.opts.onSnapshot(session_id, snapshot, "resume");
      return snapshot;
    };
    const requestedCursors: Array<string | undefined> = [];
    const baseRequest = client.request.bind(client);
    client.request = (method: string, params: any) => {
      if (method !== "session.transcript") return baseRequest(method, params);
      requestedCursors.push(params.cursor);
      const pageIndex = params.cursor ? Number(String(params.cursor).replace("page-", "")) : 0;
      const rows = Array.from({ length: 10 }, (_, idx) => ({
        row_id: 8000 - pageIndex * 10 - idx,
        text: `page-${pageIndex}-row-${idx}`,
      }));
      return Promise.resolve({
        rows,
        next_cursor: pageIndex < 79 ? `page-${pageIndex + 1}` : null,
      });
    };

    await manager.openSession("s");
    await flush();

    expect(requestedCursors).toHaveLength(MAX_AUTO_CONFIRM_PAGES);
    expect(requestedCursors).toEqual([undefined, "page-1", "page-2", "page-3"]);
    expect(manager.getState().chats.s).toMatchObject({
      messages: [resumeRow],
      cursor: "page-4",
      transcriptIncomplete: true,
    });
    expect(manager.getState().chats.s.transcriptSyncError).toBeTruthy();

    await manager.loadOlder("s");
    expect(requestedCursors).toEqual([undefined, "page-1", "page-2", "page-3", "page-4"]);
    expect(manager.getState().chats.s.cursor).toBe("page-5");
    expect(manager.getState().chats.s.transcriptSyncError).toBeNull();
    expect(manager.getState().chats.s.messages).toContainEqual(resumeRow);
    manager.dispose();
  });

  it("stops within the 200-row budget and 5000ms time budget", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    const resumeRow = { row_id: "resume-row", text: "keep" };
    client.openSession = async (session_id: string) => {
      const snapshot = { session_id, messages: [resumeRow] };
      client.opts.onSnapshot(session_id, snapshot, "resume");
      return snapshot;
    };
    const rowRequests: Array<string | undefined> = [];
    const baseRequest = client.request.bind(client);
    client.request = (method: string, params: any) => {
      if (method !== "session.transcript") return baseRequest(method, params);
      rowRequests.push(params.cursor);
      return Promise.resolve({
        rows: Array.from({ length: 120 }, (_, i) => ({ row_id: `big-${rowRequests.length}-${i}` })),
        next_cursor: `next-${rowRequests.length}`,
      });
    };
    await manager.openSession("s-rows");
    await flush();
    expect(rowRequests).toHaveLength(2); // 240 >= 200 rows -> stops before page 3
    expect(manager.getState().chats["s-rows"]).toMatchObject({
      messages: [resumeRow],
      cursor: "next-2",
      transcriptIncomplete: true,
    });

    let now = 1000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const timeRequests: Array<string | undefined> = [];
      client.request = (method: string, params: any) => {
        if (method !== "session.transcript") return baseRequest(method, params);
        timeRequests.push(params.cursor);
        now += 6000;
        return Promise.resolve({
          rows: [{ row_id: `time-${timeRequests.length}` }],
          next_cursor: `t-${timeRequests.length}`,
        });
      };
      await manager.openSession("s-time");
      await flush();
      expect(timeRequests).toHaveLength(1);
      expect(manager.getState().chats["s-time"]).toMatchObject({
        messages: [resumeRow],
        cursor: "t-1",
        transcriptIncomplete: true,
      });
    } finally {
      nowSpy.mockRestore();
      manager.dispose();
    }
  });

  it("preserves visible rows and retains oldest confirmed cursor on malformed page, failing page, repeated cursor, and disjoint exhaustion", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    const resumeRow = {
      row_id: 1,
      role: "user",
      content: [{ type: "image", path: "uploads/inline.png" }],
    };
    client.openSession = async (session_id: string) => {
      const snapshot = { session_id, messages: [resumeRow] };
      client.opts.onSnapshot(session_id, snapshot, "resume");
      return snapshot;
    };
    const baseRequest = client.request.bind(client);

    // 1. Disjoint exhaustion (next_cursor: null with no overlap) + explicit loadOlder retry when cursor is null
    let allowOverlap = false;
    client.request = (method: string, params: any) => {
      if (method !== "session.transcript") return baseRequest(method, params);
      if (allowOverlap) {
        return Promise.resolve({
          rows: [
            { row_id: 1, truncated: true },
            { row_id: 2, text: "newer" },
          ],
          next_cursor: null,
        });
      }
      return Promise.resolve({ rows: [{ row_id: 99 }], next_cursor: null });
    };
    await manager.openSession("s-disjoint");
    await flush();
    expect(manager.getState().chats["s-disjoint"]).toMatchObject({
      messages: [resumeRow],
      cursor: null,
      transcriptIncomplete: true,
    });
    expect(manager.getState().chats["s-disjoint"].transcriptSyncError).toBeTruthy();

    allowOverlap = true;
    await manager.loadOlder("s-disjoint");
    expect(manager.getState().chats["s-disjoint"]).toMatchObject({
      messages: [resumeRow, { row_id: 2, text: "newer" }],
      cursor: null,
      transcriptIncomplete: false,
      transcriptSyncError: null,
    });

    // 2. Malformed page
    client.request = (method: string, params: any) =>
      method === "session.transcript"
        ? Promise.resolve({ invalid: true })
        : baseRequest(method, params);
    await manager.openSession("s-malformed");
    await flush();
    expect(manager.getState().chats["s-malformed"]).toMatchObject({
      messages: [resumeRow],
      transcriptIncomplete: true,
    });
    expect(manager.getState().chats["s-malformed"].transcriptSyncError).toContain("malformed");

    // 3. Failing second page retains first page cursor
    client.request = (method: string, params: any) => {
      if (method !== "session.transcript") return baseRequest(method, params);
      if (!params.cursor) return Promise.resolve({ rows: [{ row_id: 50 }], next_cursor: "c1" });
      return Promise.reject(new Error("page 2 failed"));
    };
    await manager.openSession("s-fail2");
    await flush();
    expect(manager.getState().chats["s-fail2"]).toMatchObject({
      messages: [resumeRow],
      cursor: "c1",
      transcriptIncomplete: true,
      transcriptSyncError: "page 2 failed",
    });

    // 4. Repeated cursor stops and records error while retaining cursor
    client.request = (method: string, params: any) =>
      method === "session.transcript"
        ? Promise.resolve({ rows: [{ row_id: 50 }], next_cursor: "loop-cursor" })
        : baseRequest(method, params);
    await manager.openSession("s-loop");
    await flush();
    expect(manager.getState().chats["s-loop"]).toMatchObject({
      messages: [resumeRow],
      cursor: "loop-cursor",
      transcriptIncomplete: true,
    });
    expect(manager.getState().chats["s-loop"].transcriptSyncError).toContain("repeated cursor");
    manager.dispose();
  });

  it("handles server reset mid-confirmation and ignores late pages after gateway switch", async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://a.test");
    mocks.secure.set("hermes.token", "secret-a");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const clientA = mocks.clients[0];
    clientA.openSession = async (session_id: string) => {
      const snapshot = { session_id, messages: [{ row_id: 1 }] };
      clientA.opts.onSnapshot(session_id, snapshot, "resume");
      return snapshot;
    };
    const baseRequest = clientA.request.bind(clientA);
    clientA.request = (method: string, params: any) => {
      if (method !== "session.transcript") return baseRequest(method, params);
      if (!params.cursor) return Promise.resolve({ rows: [{ row_id: 2 }], next_cursor: "c1" });
      return Promise.resolve({ rows: [{ row_id: 10 }], next_cursor: "c2", reset: true });
    };
    await manager.openSession("s-reset");
    await flush();
    expect(manager.getState().chats["s-reset"]).toMatchObject({
      messages: [{ row_id: 10 }],
      cursor: "c2",
      transcriptIncomplete: false,
      transcriptSyncError: null,
    });

    let resolveLate!: (value: any) => void;
    clientA.request = (method: string, params: any) =>
      method === "session.transcript"
        ? new Promise((r) => {
            resolveLate = r;
          })
        : baseRequest(method, params);
    await manager.openSession("s-switch");
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    try {
      await manager.configure({ baseUrl: "https://b.test", token: "secret-b" });
      resolveLate({ rows: [{ row_id: 999 }], next_cursor: "stale" });
      await flush();
      expect(manager.getState().chats["s-switch"]).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      manager.dispose();
    }
  });
});

describe("AUD-601 authoritative cross-session approval and clarify", () => {
  it("revalidates unattached approvals via refreshSession, enforces choices & integer generation, and rejects stale/mismatched state", async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    client.getSession = () => undefined;

    let refreshedSnapshot: any = {
      session_id: "s-unattached",
      execution_generation: 7,
      prompts: [{ prompt_id: "p1", choices: ["once", "deny"] }],
    };
    const refreshSpy = vi.fn(async () => refreshedSnapshot);
    client.refreshSession = refreshSpy;
    const sent: Array<{ method: string; params: any }> = [];
    const baseRequest = client.request.bind(client);
    client.request = async (method: string, params: any) => {
      sent.push({ method, params });
      return baseRequest(method, params);
    };

    // Valid unattached approval -> refreshes and sends authoritative integer generation
    await manager.respondApproval("s-unattached", "p1", "once", {
      expectedGeneration: 7,
      expectedOrigin: "https://example.test",
    });
    expect(refreshSpy).toHaveBeenCalledWith("s-unattached");
    expect(sent).toEqual([
      {
        method: "approval.respond",
        params: {
          session_id: "s-unattached",
          execution_generation: 7,
          prompt_id: "p1",
          choice: "once",
        },
      },
    ]);

    // Disallowed choice
    sent.length = 0;
    await expect(manager.respondApproval("s-unattached", "p1", "always")).rejects.toThrow(
      "not permitted",
    );
    expect(sent).toHaveLength(0);

    // Mismatched expectedOrigin
    await expect(
      manager.respondApproval("s-unattached", "p1", "once", {
        expectedOrigin: "https://other.test",
      }),
    ).rejects.toThrow("active gateway");
    expect(sent).toHaveLength(0);

    // Mismatched expectedGeneration
    await expect(
      manager.respondApproval("s-unattached", "p1", "once", {
        expectedGeneration: 6,
        revalidate: true,
      }),
    ).rejects.toThrow("stale");
    expect(sent).toHaveLength(0);

    // Missing/non-integer execution_generation on snapshot
    refreshedSnapshot = {
      session_id: "s-unattached",
      execution_generation: undefined,
      prompts: [{ prompt_id: "p1", choices: ["once", "deny"] }],
    };
    await expect(
      manager.respondApproval("s-unattached", "p1", "once", { revalidate: true }),
    ).rejects.toThrow("This chat is still loading");
    expect(sent).toHaveLength(0);

    // Resolved / missing prompt
    refreshedSnapshot = {
      session_id: "s-unattached",
      execution_generation: 8,
      prompts: [],
    };
    await expect(
      manager.respondApproval("s-unattached", "p1", "once", { revalidate: true }),
    ).rejects.toThrow("no longer active");
    expect(sent).toHaveLength(0);

    // Gateway switch mid-refresh
    let releaseRefresh!: (v: any) => void;
    client.refreshSession = () =>
      new Promise((r) => {
        releaseRefresh = r;
      });
    const pending = manager.respondApproval("s-unattached", "p1", "once", { revalidate: true });
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    try {
      await manager.configure({ baseUrl: "https://other.test", token: "secret-2" });
      releaseRefresh({
        session_id: "s-unattached",
        execution_generation: 7,
        prompts: [{ prompt_id: "p1", choices: ["once", "deny"] }],
      });
      await expect(pending).rejects.toThrow("Gateway changed");
      expect(sent).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      manager.dispose();
    }
  });

  it("revalidates clarify responses and lockClarifyQuestion with expired/remaining parsing", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    client.getSession = () => undefined;

    let refreshedSnapshot: any = {
      session_id: "s-clarify",
      execution_generation: 12,
      prompts: [
        {
          prompt_id: "clarify-1",
          request_id: "req-auth-1",
          kind: "clarify",
          questions: [
            { qid: "q1", question: "Target env?" },
            { qid: "q2", question: "Confirm?" },
          ],
        },
      ],
    };
    client.refreshSession = vi.fn(async () => refreshedSnapshot);
    let lockResponse: Record<string, unknown> = { status: "ok", remaining: ["q2"] };
    const sent: Array<{ method: string; params: any }> = [];
    const baseRequest = client.request.bind(client);
    client.request = async (method: string, params: any) => {
      sent.push({ method, params });
      if (method === "clarify.lock") return lockResponse;
      return baseRequest(method, params);
    };

    // Lock q1 with remaining ["q2"]
    const firstLock = await manager.lockClarifyQuestion("s-clarify", "clarify-1", "q1", {
      answer: "staging",
      expectedGeneration: 12,
      expectedOrigin: "https://example.test",
    });
    expect(firstLock).toEqual({
      locked: true,
      expired: false,
      remaining: 1,
      raw: { status: "ok", remaining: ["q2"] },
    });
    expect(sent[0]).toEqual({
      method: "clarify.lock",
      params: { request_id: "req-auth-1", question_id: "q1", answer: "staging" },
    });

    // Expired lock
    lockResponse = { status: "expired" };
    const expiredLock = await manager.lockClarifyQuestion("s-clarify", "clarify-1", "q2");
    expect(expiredLock).toEqual({
      locked: false,
      expired: true,
      raw: { status: "expired" },
    });

    // Unknown question rejected without sending clarify.lock
    sent.length = 0;
    await expect(
      manager.lockClarifyQuestion("s-clarify", "clarify-1", "missing-q"),
    ).rejects.toThrow("no longer active");
    expect(sent).toHaveLength(0);

    // Valid clarify.respond
    await manager.respondClarify("s-clarify", "clarify-1", "staging", {
      expectedGeneration: 12,
      revalidate: true,
    });
    expect(sent).toEqual([
      {
        method: "clarify.respond",
        params: {
          session_id: "s-clarify",
          execution_generation: 12,
          prompt_id: "clarify-1",
          answer: "staging",
        },
      },
    ]);

    // Approval prompt rejected by respondClarify
    refreshedSnapshot = {
      session_id: "s-clarify",
      execution_generation: 12,
      prompts: [{ prompt_id: "appr-1", choices: ["once", "deny"] }],
    };
    await expect(
      manager.respondClarify("s-clarify", "appr-1", "once", { revalidate: true }),
    ).rejects.toThrow("not a clarification");
    manager.dispose();
  });
});

it("answers a request once, wherever it is answered, and again only after a failed try", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients[0];
  client.getSession = () => undefined;
  client.refreshSession = async (session_id: string) => ({
    session_id,
    execution_generation: 1,
    prompts: [
      { prompt_id: "p", choices: ["once", "deny"], jobs: [{ index: 1 }, { index: 2 }] },
      { prompt_id: "q", kind: "clarify", question: "Which?" },
    ],
  });
  const sent: any[] = [];
  let reply: (params: any) => Promise<unknown>;
  client.request = async (method: string, params: any) => {
    if (!method.endsWith(".respond")) return {};
    sent.push([method, params.prompt_id, params.choice ?? params.answer, params.include]);
    return reply(params);
  };

  // The first try fails, so the next one is sent.
  reply = async () => Promise.reject(new Error("offline"));
  await expect(manager.respondApproval("s", "p", "once", { include: [2] })).rejects.toThrow(
    "offline",
  );
  let release!: (value: unknown) => void;
  reply = () => new Promise((resolve) => (release = resolve));
  const allowed = manager.respondApproval("s", "p", "once", { include: [2] });
  await flush();
  // An alert denies the same request while the answer is on its way.
  const data = { origin: "https://example.test", session: "s", prompt: "p", generation: "1" };
  const denied = manager.denyNotificationApproval(data);
  await flush();
  release({ status: "resolved", prompt_id: "p" });
  expect(await allowed).toBe("sent");
  expect(await denied).toBe("settled");
  expect(await manager.respondApproval("s", "p", "deny")).toBe("already");
  const once = ["approval.respond", "p", "once", [2]];
  expect(sent).toEqual([once, once]);

  // Another device was first.
  sent.length = 0;
  reply = async () => ({ status: "already_resolved", prompt_id: "q" });
  expect(await manager.respondClarify("s", "q", "Oslo")).toBe("already");
  expect(sent).toEqual([["clarify.respond", "q", "Oslo", undefined]]);
  manager.dispose();
});

it("asks for the last check in the folder of the chat, and not in the one of Hermes", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.storedRows = [{ id: "s", cwd: "C:\\Work\\garden" }, { id: "nowhere" }];
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const asked: unknown[] = [];
  const client = mocks.clients[0];
  const request = client.request.bind(client);
  client.request = async (method: string, params: any) => {
    if (method !== "verification.status") return request(method, params);
    asked.push(params);
    return { verification: { status: "unverified", changed_paths: [] } };
  };
  expect(await manager.lastCheck("s")).toEqual({ status: "unverified", changed_paths: [] });
  expect(await manager.lastCheck("nowhere")).toBeNull();
  expect(await manager.lastCheck("unknown")).toBeNull();
  expect(asked).toEqual([{ session_id: "s", cwd: "C:\\Work\\garden" }]);
  manager.dispose();
});

describe("a file from the phone", () => {
  const receipt = { install_id: "pc", path: "/uploads/web-1-Report.pdf", profile_home: "/hermes" };
  const file = (content: Uint8Array | string = "%PDF-1.7", name = "Report für Zoë.pdf") => {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    return { name, size: bytes.length, bytes: async () => bytes };
  };
  const ready = async () => {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const attach = vi.fn(async (_params: unknown): Promise<unknown> => ({
      ref_text: "@file:attachments/Report-fur-Zoe.pdf",
    }));
    const client = mocks.clients[0];
    const request = client.request.bind(client);
    client.request = async (method: string, params: any) =>
      method === "file.attach" ? attach(params) : request(method, params);
    return { manager, attach };
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("goes to the PC, and then to its chat", async () => {
    const { manager, attach } = await ready();
    const upload = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ ok: true, path: receipt.path, size: 8, staged_upload: receipt }),
    );
    vi.stubGlobal("fetch", upload);
    expect(await manager.attachFile("s1", file())).toBe("@file:attachments/Report-fur-Zoe.pdf");
    const [url, init] = upload.mock.calls[0];
    expect(url).toBe("https://example.test/api/chat/file-upload");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer secret");
    const form = await new Response(init.body, { headers: init.headers }).formData();
    const [[field, sent]] = [...(form as unknown as Iterable<[string, File]>)];
    expect([field, sent.name, await sent.text()]).toEqual([
      "file",
      "Report-fur-Zoe.pdf",
      "%PDF-1.7",
    ]);
    const name = "Report-fur-Zoe.pdf";
    expect(attach.mock.lastCall).toEqual([{ session_id: "s1", name, staged_upload: receipt }]);

    // An older Hermes gives no receipt.
    upload.mockImplementation(async () => Response.json({ ok: true, path: receipt.path, size: 8 }));
    await manager.attachFile("s1", file());
    expect(attach.mock.lastCall).toEqual([{ session_id: "s1", name, path: receipt.path }]);
    manager.dispose();
  });

  it("says why it is not taken, and asks nothing more of Hermes", async () => {
    const { manager, attach } = await ready();
    const upload = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", upload);
    await expect(manager.attachFile("s1", file(""))).rejects.toThrow("The file is empty.");
    // The size that the other app gave does not count.
    const large = { ...file(new Uint8Array(16 * 1024 * 1024 + 1)), size: 5 };
    await expect(manager.attachFile("s1", large)).rejects.toThrow("too large");
    expect(upload).not.toHaveBeenCalled();
    await expect(manager.attachFile("s1", file())).rejects.toThrow("takes no files");
    upload.mockImplementation(async () => new Response(null, { status: 413 }));
    await expect(manager.attachFile("s1", file())).rejects.toThrow("too large");
    upload.mockImplementation(async () => new Response(null, { status: 500 }));
    await expect(manager.attachFile("s1", file())).rejects.toThrow("could not save");
    expect(attach).not.toHaveBeenCalled();
    upload.mockImplementation(async () => Response.json({ ok: true, path: receipt.path }));
    attach.mockResolvedValue({ ref_text: "/clear" });
    await expect(manager.attachFile("s1", file())).rejects.toThrow("could not attach");
    manager.dispose();
  });

  it("stops when it is cancelled, takes too long, or the gateway changes", async () => {
    const { manager, attach } = await ready();
    vi.stubGlobal(
      "fetch",
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) =>
          signal!.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );
    const cancel = new AbortController();
    const cancelled = manager.attachFile("s1", file(), cancel.signal);
    await flush();
    cancel.abort();
    await expect(cancelled).rejects.toThrow("aborted");

    vi.useFakeTimers();
    const slow = expect(manager.attachFile("s1", file())).rejects.toThrow("took too long");
    await vi.advanceTimersByTimeAsync(180_000);
    await slow;
    vi.useRealTimers();

    const left = expect(manager.attachFile("s1", file())).rejects.toThrow();
    await flush();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    await left;
    expect(attach).not.toHaveBeenCalled();
    manager.dispose();
  });
});

describe("AUD-604 draft version ownership and operation locking", () => {
  it("prevents concurrent send/steer/btw on the same draft version, clears owned draft across navigation, and keeps newer edits", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];

    manager.setDraft("s1", "hello world");
    const captured = manager.captureDraft("s1");
    expect(captured.origin).toBe("https://example.test");
    expect(manager.isDraftVersionInFlight("s1", captured.version)).toBe(false);

    let releaseBtw!: () => void;
    const baseRequest = client.request.bind(client);
    client.request = (method: string, params: any) => {
      if (method === "prompt.btw") {
        return new Promise((resolve) => {
          releaseBtw = () => resolve({});
        });
      }
      return baseRequest(method, params);
    };

    const btwPromise = manager.sendBtw("s1", "hello world", captured);
    expect(manager.isDraftVersionInFlight("s1", captured.version)).toBe(true);

    // Same captured draft version cannot fire concurrent send or steer while BTW is in flight.
    await expect(() => manager.send("s1", "hello world", undefined, { captured })).toThrow(
      "already in flight",
    );
    await expect(manager.steer("s1", "hello world", captured)).rejects.toThrow("already in flight");

    // User navigates away to Home and another chat while BTW completes.
    manager.goHome();
    await manager.openSession("s2");
    releaseBtw();
    await btwPromise;
    expect(manager.isDraftVersionInFlight("s1", captured.version)).toBe(false);
    expect(manager.getState().drafts.s1).toBe("");

    // Retyping identical text bumps version so an in-flight operation on the old version never clears the new edit.
    manager.setDraft("s1", "retyped");
    const oldCaptured = manager.captureDraft("s1");
    let resolveSteer!: (v: any) => void;
    client.request = (method: string, params: any) =>
      method === "session.steer"
        ? new Promise((r) => {
            resolveSteer = r;
          })
        : baseRequest(method, params);

    const steering = manager.steer("s1", "retyped", oldCaptured);
    expect(manager.isDraftVersionInFlight("s1", oldCaptured.version)).toBe(true);
    manager.setDraft("s1", "");
    manager.setDraft("s1", "retyped");
    const newCaptured = manager.captureDraft("s1");
    expect(newCaptured.version).toBeGreaterThan(oldCaptured.version);
    expect(manager.isDraftVersionInFlight("s1", newCaptured.version)).toBe(false);

    // Release old steer -> older version's ack must NOT wipe newer identical draft!
    resolveSteer({ status: "queued" });
    await steering;
    expect(manager.isDraftVersionInFlight("s1", oldCaptured.version)).toBe(false);
    expect(manager.getState().drafts.s1).toBe("retyped");

    // Uncertain steer keeps draft and releases lock
    client.request = async () => ({ status: "rejected" });
    await expect(manager.steer("s1", "retyped", newCaptured)).rejects.toThrow(
      "Steer delivery is uncertain",
    );
    expect(manager.isDraftVersionInFlight("s1", newCaptured.version)).toBe(false);
    expect(manager.getState().drafts.s1).toBe("retyped");

    // Known undelivered fallback submits once, clears owned draft across navigation, and releases lock
    const fallbackCaptured = manager.captureDraft("s1");
    client.request = async (method: string) => {
      if (method === "session.steer") return { status: "rejected", delivered: false };
      return {};
    };
    manager.goHome();
    await expect(manager.steer("s1", "retyped", fallbackCaptured)).resolves.toEqual({
      status: "rejected",
      delivered: false,
    });
    await flush();
    expect(mocks.wire.filter((x) => x.method === "prompt.submit")).toHaveLength(1);
    expect(manager.isDraftVersionInFlight("s1", fallbackCaptured.version)).toBe(false);
    expect(manager.getState().drafts.s1).toBe("");
    manager.dispose();
  });
});

describe("AUD-610 manager secureRequest abort settlement", () => {
  it("clears secureRequest modal and rejects cleanly when signal aborts even if answerSecret is called late", async () => {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients[0];
    const controller = new AbortController();
    const pendingSecret = client.opts.requestSecret(
      "sudo",
      { session_id: "s1" },
      controller.signal,
    );
    const displayed = manager.getState().secureRequest;
    expect(displayed).toMatchObject({ method: "sudo", params: { session_id: "s1" } });

    controller.abort();
    await expect(pendingSecret).rejects.toThrow("Request cancelled");
    expect(manager.getState().secureRequest).toBeNull();

    // Late answerSecret after abort must be a safe no-op.
    manager.answerSecret(displayed!, "late-secret");
    expect(manager.getState().secureRequest).toBeNull();
    manager.dispose();
  });
});

describe("editing a queued message", () => {
  const image = { path: "/images/one.png", mime: "image/png" };
  const waiting = (admission_id: string, text: string) => ({
    admission_id,
    status: "queued",
    text,
  });
  /** A connected manager whose chat "s" has a sent message waiting in the gateway's queue. */
  async function withQueued(images?: (typeof image)[]) {
    mocks.rows = new Map();
    mocks.secure.set("hermes.baseUrl", "https://a.test");
    mocks.secure.set("hermes.token", "fixture");
    mocks.ackReceipt = { admission_id: "a1" };
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients.at(-1);
    await manager.send("s", "original", images);
    await flush();
    const show = (pending: unknown[]) =>
      client.opts.onSnapshot(
        "s",
        { session_id: "s", messages: [], pending, prompts: [], running: true },
        "resume",
      );
    show([waiting("a1", "original"), waiting("a2", "later")]);
    mocks.wire = [];
    manager.setDraft("s", "my draft");
    manager.beginQueuedDraft("s", "a1", "original");
    return { manager, client, show };
  }

  it("sends one replacement for two taps and leaves the draft alone", async () => {
    mocks.replaceReceipt = { admission_id: "a3", status: "queued" };
    const { manager } = await withQueued([image]);
    manager.editQueuedDraft("s", "edited");
    await Promise.all([manager.submitQueuedDraft("s"), manager.submitQueuedDraft("s")]);
    await flush();
    expect(mocks.wire).toEqual([
      {
        method: "prompt.replace_queued",
        params: {
          session_id: "s",
          admission_id: "a1",
          submission_id: expect.any(String),
          text: "edited",
          attachments: [image],
        },
      },
    ]);
    const state = manager.getState();
    expect(state.drafts.s).toBe("my draft");
    expect(state.queuedDrafts).toEqual({});
    expect(state.queuedEdits).toEqual([]);
    // The phone's copy of the sent message and the queue both show the edit, once.
    expect(state.chats.s.localMessages).toMatchObject([
      {
        text: "edited",
        admission_id: "a3",
        submission_id: mocks.wire[0].params.submission_id,
        status: "accepted",
        attachments: [image],
      },
    ]);
    expect(state.chats.s.pending).toMatchObject([
      { admission_id: "a2", text: "later" },
      { admission_id: "a3", text: "edited", status: "queued" },
    ]);
    manager.dispose();
  });

  it("keeps the edit in storage at every step of sending it", async () => {
    mocks.replaceReceipt = { admission_id: "a3", status: "queued" };
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    await flush();
    const saves: string[] = [];
    mocks.writeHook = async (value: string) => {
      const saved = JSON.parse(value);
      const row = saved.payload ?? saved;
      saves.push(
        [
          row.queuedDrafts?.s?.text === "edited" && "open",
          row.queuedEdits?.some((x: { text: string }) => x.text === "edited") && "queued",
        ]
          .filter(Boolean)
          .join("+"),
      );
    };
    // Typing in the draft saves too, while the edit waits for its turn to be queued.
    const sent = manager.submitQueuedDraft("s");
    manager.setDraft("s", "my longer draft");
    leaveApp();
    expect(manager.getState().queuedDrafts).toEqual({});
    await sent;
    mocks.writeHook = null;
    expect(saves.slice(0, 2)).toEqual(["open", "queued"]);
    manager.dispose();
  });

  it.each([
    ["is in the transcript", "terminal", true, []],
    ["has finished", "terminal", false, [{ text: "edited", status: "completed" }]],
  ])("does not show a sent edit as waiting when it %s", async (_when, status, seen, locals) => {
    const { manager, client } = await withQueued();
    client.request = async (method: string, params: any) => {
      expect(method).toBe("prompt.replace_queued");
      if (seen)
        client.opts.onSnapshot(
          "s",
          {
            session_id: "s",
            messages: [
              { role: "user", text: "edited", row_id: 1, submission_id: params.submission_id },
            ],
            pending: [],
            prompts: [],
            running: false,
          },
          "resume",
        );
      return { admission_id: "a3", status };
    };
    manager.editQueuedDraft("s", "edited");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(manager.getState().queuedEdits).toEqual([]);
    const { localMessages } = manager.getState().chats.s;
    expect(localMessages).toHaveLength(locals.length);
    expect(localMessages).toMatchObject(locals);
    manager.dispose();
  });

  it("does not add a queue row when the queue is already newer than the receipt", async () => {
    mocks.replaceReceipt = { admission_id: "a3", status: "queued" };
    const { manager, show } = await withQueued();
    show([waiting("a2", "later")]);
    manager.editQueuedDraft("s", "edited");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(manager.getState().chats.s.pending).toEqual([waiting("a2", "later")]);
    manager.dispose();
  });

  it("sends nothing more when the original starts first, until the owner chooses to", async () => {
    mocks.rejectReplace = true;
    mocks.rejectReason = "admission_started";
    const { manager } = await withQueued([image]);
    manager.editQueuedDraft("s", "edited");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(mocks.wire.map((x) => x.method)).toEqual(["prompt.replace_queued"]);
    const [refused] = manager.getState().queuedEdits;
    expect(refused).toMatchObject({ text: "edited", reason: "admission_started" });
    expect(refused.error).toContain("already started");
    expect(manager.getState().chats.s.localMessages).toMatchObject([{ text: "original" }]);

    mocks.wire = [];
    await Promise.all([
      manager.sendQueuedEditAsNew(refused.submission_id),
      manager.sendQueuedEditAsNew(refused.submission_id),
    ]);
    await flush();
    expect(mocks.wire).toMatchObject([
      { method: "prompt.submit", params: { session_id: "s", text: "edited" } },
    ]);
    expect(mocks.wire[0].params).not.toHaveProperty("attachments");
    expect(manager.getState().queuedEdits).toEqual([]);
    expect(manager.getState().drafts.s).toBe("my draft");
    manager.dispose();
  });

  it("keeps a refused edit when sending it as a new message cannot be saved", async () => {
    mocks.rejectReplace = true;
    mocks.rejectReason = "not_found";
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    await manager.submitQueuedDraft("s");
    await flush();
    const [refused] = manager.getState().queuedEdits;
    mocks.wire = [];
    mocks.fail = true;
    await expect(manager.sendQueuedEditAsNew(refused.submission_id)).rejects.toThrow("disk full");
    mocks.fail = false;
    await flush();
    expect(manager.getState().queuedEdits).toEqual([refused]);
    expect(manager.getState().outbox).toEqual([]);
    expect(mocks.wire).toEqual([]);
    manager.dispose();
  });

  it("sends the open edit as a new message on request, once", async () => {
    const { manager, show } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    show([]);
    await Promise.all([manager.sendQueuedDraftAsNew("s"), manager.sendQueuedDraftAsNew("s")]);
    await flush();
    expect(mocks.wire).toMatchObject([{ method: "prompt.submit", params: { text: "edited" } }]);
    expect(manager.getState().drafts.s).toBe("my draft");
    expect(manager.getState().queuedDrafts).toEqual({});
    manager.dispose();
  });

  it("refuses empty text and closes an unchanged edit without a request", async () => {
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "  ");
    await expect(manager.submitQueuedDraft("s")).rejects.toThrow("Enter a message");
    await expect(manager.replaceQueued("s", "a1", " ")).rejects.toThrow("Enter a message");
    expect(manager.getState().queuedDrafts.s.text).toBe("  ");
    expect(manager.getState().queuedEdits).toEqual([]);
    manager.editQueuedDraft("s", "original");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(manager.getState().queuedDrafts).toEqual({});
    expect(mocks.wire).toEqual([]);
    manager.dispose();
  });

  it("reopens the edit when it cannot be saved", async () => {
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    await flush();
    mocks.fail = true;
    await expect(manager.submitQueuedDraft("s")).rejects.toThrow("disk full");
    mocks.fail = false;
    expect(manager.getState().queuedDrafts.s.text).toBe("edited");
    expect(manager.getState().queuedEdits).toEqual([]);
    expect(mocks.wire).toEqual([]);
    manager.dispose();
  });

  it("restores an open edit after a restart and never one that was sent", async () => {
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "half an ed");
    // A message in another chat saves everything, which must include the open edit.
    await manager.send("other", "hello");
    await flush();
    manager.dispose();
    const second = new AppManager();
    await second.initialize();
    await flush();
    expect(second.getState().queuedDrafts.s).toEqual({
      admission_id: "a1",
      original: "original",
      text: "half an ed",
    });
    expect(second.getState().drafts.s).toBe("my draft");
    second.editQueuedDraft("s", "edited");
    await second.submitQueuedDraft("s");
    await flush();
    second.dispose();
    const third = new AppManager();
    await third.initialize();
    await flush();
    expect(third.getState().queuedDrafts).toEqual({});
    expect(mocks.wire.filter((x) => x.method === "prompt.replace_queued")).toHaveLength(1);
    third.dispose();
  });

  it("opens one edit at a time and drops it with the chat", async () => {
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    manager.beginQueuedDraft("s", "a2", "later");
    expect(manager.getState().queuedDrafts.s).toMatchObject({ admission_id: "a1", text: "edited" });
    await manager.forgetSession("s", true);
    expect(manager.getState().queuedDrafts.s.text).toBe("edited");
    await manager.forgetSession("s", false, true);
    expect(manager.getState().queuedDrafts).toEqual({});
    manager.dispose();
  });

  it("keeps an open edit when the gateway names the chat differently", async () => {
    const { manager, client } = await withQueued();
    manager.editQueuedDraft("s", "edited");
    client.openSession = async () => ({ session_id: "owner" });
    await manager.openSession("s");
    await flush();
    expect(manager.getState().queuedDrafts).toMatchObject({ owner: { text: "edited" } });
    expect(Object.keys(manager.getState().queuedDrafts)).toEqual(["owner"]);
    manager.dispose();
  });

  it("puts a newer edit in place of a refused one for the same message", async () => {
    mocks.rejectReplace = true;
    const { manager } = await withQueued();
    manager.editQueuedDraft("s", "first");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(manager.getState().queuedEdits).toHaveLength(1);
    mocks.rejectReplace = false;
    manager.beginQueuedDraft("s", "a1", "original");
    manager.editQueuedDraft("s", "second");
    await manager.submitQueuedDraft("s");
    await flush();
    expect(mocks.replacements.map((x) => x.text)).toEqual(["first", "second"]);
    expect(manager.getState().queuedEdits).toEqual([]);
    manager.dispose();
  });
});

it("lists running chats without live events and corrects their rows", async () => {
  mocks.rows = new Map();
  mocks.secure.set("hermes.baseUrl", "https://a.test");
  mocks.secure.set("hermes.token", "fixture");
  const manager = new AppManager();
  await manager.initialize();
  await flush();
  const client = mocks.clients.at(-1);
  client.getSession = (id: string) => (id.startsWith("watched") ? {} : undefined);
  const row = (id: string, running: boolean) => ({ id, title: id, running });
  (manager as any).update({
    sessions: [
      row("watched", true),
      row("watched-idle", false),
      row("started", false),
      row("finished", true),
    ],
  });
  mocks.listCalls = [];
  mocks.listHook = async () => ({
    sessions: [
      row("watched", false),
      row("watched-idle", true),
      row("started", true),
      row("new", true),
      row("idle", false),
    ],
  });
  const rows = await manager.listUnwatchedRunning();
  expect(rows.map(({ id }) => id).sort()).toEqual(["new", "started"]);
  expect(mocks.listCalls).toEqual([{ scope: "live", limit: 200, picker: true }]);
  // Live events keep watched chats right, so the list does not change them.
  expect(manager.getState().sessions.map(({ id, running }) => [id, running])).toEqual([
    ["watched", true],
    ["watched-idle", false],
    ["started", true],
    ["finished", false],
  ]);
  mocks.listHook = null;
  manager.dispose();
});

it("keeps image bytes out of the saved chats and shows them again after a reload", async () => {
  mocks.secure.set("hermes.baseUrl", "https://example.test");
  mocks.secure.set("hermes.token", "secret");
  mocks.rows = new Map();
  const image = "data:image/jpeg;base64," + "A".repeat(700_000);
  const snapshot = {
    session_id: "photos",
    subscription_id: "x",
    replay_epoch: "e",
    last_sequence: 0,
    execution_generation: 1,
    running: false,
    pending: [],
    prompts: [],
    display_messages: [1, 2, 3, 4].map((row_id) => ({
      role: "user",
      row_id,
      content: [{ type: "image_url", image_url: { url: image } }],
    })),
  };
  const shown = (manager: AppManager) =>
    (manager.getState().chats.photos.messages as any[]).map((row) => row.content[0].image_url.url);
  const first = new AppManager();
  await first.initialize();
  await flush();
  mocks.clients[0].opts.onSnapshot("photos", snapshot, "resume");
  const sizes: number[] = [];
  mocks.writeHook = async (_, row) => void sizes.push(row.join("").length);
  await first.send("other", "ok");
  await flush();
  expect(Math.max(...sizes)).toBeLessThan(10_000);
  expect(shown(first)).toEqual([image, image, image, image]);
  first.dispose();

  const second = new AppManager();
  await second.initialize();
  await flush();
  const restored = shown(second);
  expect(restored).toHaveLength(4);
  expect(restored.every((uri) => uri.length < 100)).toBe(true);
  // Opening the chat resumes it. The transcript page that follows leaves the images out.
  const client = mocks.clients.at(-1)!;
  vi.spyOn(client, "openSession").mockImplementation(async (id: any) => {
    client.opts.onSnapshot("photos", snapshot, "resume");
    return { session_id: id, execution_generation: 1 };
  });
  let pages = 0;
  mocks.transcript = async () => {
    pages++;
    return { rows: [1, 2, 3, 4].map((row_id) => ({ row_id, role: "user", text: "" })) };
  };
  await second.openSession("photos");
  await flush();
  expect(pages).toBe(1);
  expect(shown(second)).toEqual([image, image, image, image]);
  second.dispose();
});

it.each(["state", "sessions:", "drafts:"])("starts again after reading %s failed", async (key) => {
  const saved = { sessions: [{ id: "s", title: "Saved" }], drafts: { s: "text" } };
  mocks.rows = new Map([["state", JSON.stringify(saved)]]);
  const manager = new AppManager();
  mocks.readHook = async (read) => {
    if (read === key) throw new Error("disk I/O error");
  };
  const first = manager.initialize();
  expect(manager.initialize()).toBe(first);
  await expect(first).rejects.toThrow("disk I/O error");
  expect(mocks.rows).toEqual(new Map([["state", JSON.stringify(saved)]]));
  expect(manager.getState().started).toBe(false);
  mocks.readHook = null;
  await manager.initialize();
  expect(manager.getState().started).toBe(true);
  expect(manager.getState().drafts.s).toBe("text");
  expect(manager.getState().error).toBeNull();
  manager.dispose();
});

describe("chat list changes", () => {
  const changed = { type: "sessions.changed", payload: {} };
  async function connected() {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    return { manager, client: mocks.clients.at(-1)! };
  }
  afterEach(() => vi.useRealTimers());

  it("reads the list at most twice for ten quick changes and does not save the chats", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mocks.rows = new Map();
    const { manager, client } = await connected();
    mocks.listCalls = [];
    const keys: string[] = [];
    const set = mocks.rows.set.bind(mocks.rows);
    mocks.rows.set = (key, value) => (keys.push(key), set(key, value));
    for (let n = 0; n < 10; n++) {
      mocks.storedRows = [{ id: "s", title: `Title ${n}` }];
      client.opts.onEvent(changed);
      await flush();
    }
    vi.advanceTimersByTime(2_000);
    await flush();
    expect(mocks.listCalls).toHaveLength(4); // live and stored rows, twice
    expect(manager.getState().sessions[0].title).toBe("Title 9");
    expect(new Set(keys)).toEqual(new Set(["sessions:https://example.test"]));
    const saves = keys.length;
    await manager.refreshSessions();
    expect(keys).toHaveLength(saves); // the same list
    mocks.listCalls.length = 4;

    vi.advanceTimersByTime(10_000);
    client.opts.onEvent(changed);
    expect(mocks.listCalls).toHaveLength(6); // a single change shows at once
    client.opts.onEvent(changed);
    manager.dispose();
    vi.advanceTimersByTime(10_000);
    expect(mocks.listCalls).toHaveLength(6);
  });

  it("reads the new gateway's list after a switch and after the clock is set back", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    mocks.rows = new Map();
    const { manager, client } = await connected();
    client.opts.onEvent(changed);
    client.opts.onEvent(changed); // the second refresh waits
    await flush();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    mocks.storedRows = [{ id: "b", title: "On B" }];
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    await flush();
    const b = mocks.clients.at(-1)!;
    expect(b).not.toBe(client);
    mocks.storedRows = [{ id: "b", title: "Renamed on B" }];
    b.opts.onEvent(changed);
    await flush();
    expect(manager.getState().sessions[0].title).toBe("Renamed on B");

    vi.setSystemTime(Date.now() - 3_600_000);
    mocks.storedRows = [{ id: "b", title: "After the clock change" }];
    b.opts.onEvent(changed);
    vi.advanceTimersByTime(2_000);
    await flush();
    expect(manager.getState().sessions[0].title).toBe("After the clock change");
    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("keeps each gateway's own list over switches and restarts", async () => {
    mocks.rows = new Map();
    mocks.storedRows = [{ id: "a", title: "On A" }];
    const { manager } = await connected();
    for (let n = 0; n < 5; n++) await manager.refreshSessions();
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    const go = async (baseUrl: string, title: string) => {
      mocks.storedRows = [{ id: "x", title }];
      await manager.configure({ baseUrl, token: "fixture" });
      await flush();
      await manager.refreshSessions();
    };
    await go("https://b.test", "On B");
    await go("https://example.test", "On A, later");
    await go("https://b.test", "On B, later");
    manager.dispose();
    mocks.listHook = () => new Promise(() => {});
    mocks.secure.clear(); // the phone was last connected to B
    const offline = await connected();
    const titles = () => offline.manager.getState().sessions.map((row) => row.title);
    expect(titles()).toEqual(["On A, later"]);
    await offline.manager.configure({ baseUrl: "https://b.test", token: "fixture" });
    expect(titles()).toEqual(["On B, later"]);
    offline.manager.dispose();
    vi.unstubAllGlobals();
  });

  it("removes the title of a deleted chat from everything that was saved", async () => {
    mocks.rows = new Map();
    mocks.storedRows = [{ id: "s", title: "Private title" }];
    const { manager } = await connected();
    const { emptyChat } = await import("./reducer");
    const messages = [{ row_id: 1, role: "user", text: "Private words" }];
    (manager as any).update({ chats: { s: { ...emptyChat(), messages } } });
    await (manager as any).persist();
    expect(JSON.stringify([...mocks.rows])).toContain("Private title");
    expect(JSON.stringify([...mocks.rows])).toContain("Private words");
    await manager.forgetSession("s", false, true);
    expect(JSON.stringify([...mocks.rows])).not.toContain("Private");
    manager.dispose();
  });

  it("saves the chats too when a chat with local work is on the gateway again", async () => {
    mocks.rows = new Map();
    mocks.storedRows = [{ id: "s", title: "Back" }];
    const { emptyChat } = await import("./reducer");
    const { manager } = await connected();
    const chats = manager.getState().chats;
    (manager as any).update({ chats: { ...chats, s: { ...emptyChat(), localRecovery: true } } });
    await (manager as any).persist();
    await manager.refreshSessions();
    const saved = JSON.parse(mocks.rows.get("state:https://example.test")!).payload;
    expect(saved.chats.s.localRecovery).toBe(false);
    manager.dispose();
  });

  it("knows whether the gateway has answered with its chats", async () => {
    mocks.rows = new Map();
    mocks.storedRows = [];
    let fail = () => {};
    mocks.listHook = () => new Promise((_, reject) => (fail = () => reject(new Error("busy"))));
    const { manager } = await connected();
    expect(manager.getState().sessionList).toBeUndefined();
    fail();
    await flush();
    expect(manager.getState().sessionList).toBe("failed");
    const retry = manager.refreshSessions().catch(() => {});
    expect(manager.getState().sessionList).toBeUndefined();
    fail();
    await retry;
    mocks.listHook = null;
    await manager.refreshSessions();
    expect(manager.getState().sessionList).toBe("loaded");
    // Later failures do not make a known list unknown.
    mocks.listHook = async () => Promise.reject(new Error("busy"));
    await manager.refreshSessions().catch(() => {});
    expect(manager.getState().sessionList).toBe("loaded");

    // A late failure of the previous gateway says nothing about the next one.
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    mocks.listHook = () => new Promise((_, reject) => (fail = () => reject(new Error("closed"))));
    const pending = manager.refreshSessions().catch(() => {});
    await flush();
    const failFirst = fail;
    await manager.configure({ baseUrl: "https://b.test", token: "fixture-b" });
    await flush();
    expect(manager.getState().sessionList).toBeUndefined();
    failFirst();
    await pending;
    expect(manager.getState().sessionList).toBeUndefined();
    manager.dispose();
    vi.unstubAllGlobals();
  });

  it("restores whichever list was saved last", async () => {
    mocks.rows = new Map();
    mocks.storedRows = [{ id: "s", title: "First" }];
    const first = await connected();
    mocks.storedRows = [{ id: "s", title: "From the list" }];
    await first.manager.refreshSessions();
    first.manager.dispose();
    const offline = async () => {
      mocks.listHook = () => new Promise(() => {});
      const { manager } = await connected();
      const title = manager.getState().sessions[0]?.title;
      return { manager, title };
    };
    const second = await offline();
    expect(second.title).toBe("From the list");
    // A rename on this phone saves everything, with a list that is newer than the separate one.
    (second.manager as any).update({ sessions: [{ id: "s", title: "From a full save" }] });
    await (second.manager as any).persist();
    second.manager.dispose();
    const third = await offline();
    expect(third.title).toBe("From a full save");
    third.manager.dispose();

    mocks.rows.set("sessions:https://example.test", "not JSON");
    const fourth = await offline();
    expect(fourth.title).toBeUndefined(); // until the gateway sends the list
    expect(fourth.manager.getState().error).toBeNull();
    fourth.manager.dispose();
  });
});

describe("taking back the last turn", () => {
  const rows = [
    { role: "user", text: "First", row_id: 1 },
    { role: "assistant", text: "One", row_id: 2 },
    { role: "user", text: "Second", row_id: 3 },
    { role: "assistant", text: "Two", row_id: 4 },
  ];
  const turn = { rowId: 3, newest: 3 };
  const receipt = {
    rewound_count: 2,
    execution_generation: 2,
    target_message: { id: 3, content: "Second, in full" },
  };
  async function opened(shown: unknown[] = rows, more: Record<string, unknown> = {}) {
    mocks.secure.set("hermes.baseUrl", "https://example.test");
    mocks.secure.set("hermes.token", "secret");
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    const client = mocks.clients.at(-1)!;
    const chat = { rows: shown, more };
    const open = async (session_id: string) => {
      const snapshot = {
        session_id,
        replay_epoch: "fixture",
        last_sequence: 4,
        execution_generation: 1,
        display_messages: chat.rows,
        messages: [],
        ...chat.more,
      };
      client.opts.onSnapshot(session_id, snapshot, "resume");
      return snapshot;
    };
    client.openSession = vi.fn(open);
    client.refreshSession = vi.fn(open);
    mocks.transcript = async () => ({
      rows: chat.rows,
      next_cursor: null,
      total: chat.rows.length,
    });
    client.mutate = vi.fn(async () => {
      chat.rows = chat.rows.slice(0, 2);
      return receipt;
    });
    await manager.openSession("s");
    await flush();
    const said = () => manager.getState().chats.s.messages.map((row: any) => row.text);
    return { manager, client, chat, said, draft: () => manager.getState().drafts.s ?? "" };
  }
  afterEach(() => {
    mocks.transcript = null;
    mocks.wire = [];
  });

  it("knows which messages Hermes has only in its summary, also after reading them again", async () => {
    const full = rows.map((row) => ({ ...row, timestamp: 1, tokens: 2 }));
    const { manager, client } = await opened(full, {
      display_messages: rows,
      messages: rows.map((row) => ({ ...row, archived: row.row_id === 3 })),
    });
    const shown = manager.getState().chats.s.messages;
    expect(shown[2]).toMatchObject({ row_id: 3, tokens: 2, archived: true });
    expect(shown[0]).not.toHaveProperty("archived");
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("has just changed");
    expect(client.mutate).not.toHaveBeenCalled();
  });
  it("holds the queue with a Stop, and only on a gateway that can do that", async () => {
    const { manager, client, chat } = await opened();
    const sent: unknown[] = [];
    manager.request = vi.fn(async (method: string, params: unknown) => {
      sent.push([method, params]);
    }) as any;
    const held = () => manager.getState().chats.s.queueHeld;
    const info = (payload: object) => {
      client.opts.onEvent({ type: "session.info", session_id: "s", payload });
      (manager as any).flushEvents();
    };
    const stopped = { session_id: "s", execution_generation: 1 };

    expect(held()).toBeUndefined();
    await manager.stop("s");
    expect(sent.pop()).toEqual(["session.interrupt", stopped]);

    chat.more = { queue_held: false };
    await client.openSession("s");
    await manager.stop("s");
    expect(sent.pop()).toEqual(["session.interrupt", { ...stopped, hold_queue: true }]);

    // The phone still has the answer of a newer Hermes.
    const refuse = (reason: string) =>
      vi.mocked(manager.request).mockImplementationOnce(async () => {
        throw Object.assign(new Error(reason), { data: { reason } });
      });
    refuse("invalid_params");
    await manager.stop("s");
    expect(sent.splice(0)).toEqual([["session.interrupt", stopped]]);
    refuse("stale_generation");
    await expect(manager.stop("s")).rejects.toThrow("stale_generation");
    expect(sent).toEqual([]);

    info({ queue_held: true });
    expect(held()).toBe(true);
    info({ title: "Renamed" });
    expect(held()).toBe(true);
    await manager.resumeQueue("s");
    expect(sent.pop()).toEqual(["prompt.resume_queue", { session_id: "s" }]);
    info({ queue_held: false });
    expect(held()).toBe(false);

    // An older Hermes after a downgrade.
    chat.more = {};
    await client.openSession("s");
    expect(held()).toBeUndefined();
    manager.dispose();
  });
  it("answers what Hermes asks about a model change that had to wait", async () => {
    const { manager, client } = await opened();
    client.openSession = async () => ({ session_id: "s" }); // it is open, so no new snapshot comes
    const payload = { model: "big", provider: "lab" };
    client.opts.onEvent({
      type: "session.updated",
      session_id: "s",
      payload: {
        operation: "model",
        status: "confirmation_required",
        confirm: "token-1",
        payload,
        committed_model: "small",
      },
    });
    (manager as any).flushEvents();
    const notice = () => manager.getState().chats.s.modelNotice;
    expect(notice()?.ask).toEqual({ ...payload, confirm: "token-1" });
    manager.dismissModelNotice("s");
    expect(notice()?.dismissed).toBe(true);

    // The chat has moved on, so the first answer no longer counts.
    client.mutate = vi.fn(async () => ({ status: "confirmation_required", confirm: "token-2" }));
    expect(await manager.confirmModelChange("s", notice()!)).toBe("confirmation_required");
    expect(client.mutate).toHaveBeenLastCalledWith("s", "model", {
      ...payload,
      confirm: "token-1",
    });
    expect(notice()).toMatchObject({ ask: { ...payload, confirm: "token-2" }, current: "" });
    expect(notice()?.dismissed).toBeUndefined();

    client.mutate = vi.fn(async () => {
      throw new Error("Hermes is not reachable");
    });
    await expect(manager.confirmModelChange("s", notice()!)).rejects.toThrow("not reachable");
    expect(notice()?.ask?.confirm).toBe("token-2");

    client.mutate = vi.fn(async () => ({ status: "deferred" }));
    expect(await manager.confirmModelChange("s", notice()!)).toBe("deferred");
    expect(client.mutate).toHaveBeenLastCalledWith("s", "model", {
      ...payload,
      confirm: "token-2",
    });
    expect(notice()).toBeUndefined();
    manager.dispose();
  });
  it("says whether a cancelled message had started", async () => {
    const { manager } = await opened();
    const cancel = (receipt: object) => {
      manager.request = vi.fn(async () => receipt) as any;
      return manager.cancelQueued("s", "a");
    };
    expect(await cancel({ status: "terminal", outcome: "cancelled" })).toBe(false);
    expect(await cancel({ status: "started", execution_generation: 7 })).toBe(true);
    const ended = { status: "terminal", execution_generation: 7 };
    expect(await cancel({ ...ended, outcome: "interrupted" })).toBe(true);
    // It was done before the tap, so nothing was stopped.
    expect(await cancel({ ...ended, outcome: "completed" })).toBe(false);
  });
  it("removes the turn and puts its whole text in front of the draft", async () => {
    const { manager, client, said, draft } = await opened();
    manager.setDraft("s", "A thought");
    await manager.undoLastTurn("s", turn);
    expect(client.mutate).toHaveBeenCalledWith("s", "rewind", { target_message_id: 3 });
    expect(said()).toEqual(["First", "One"]);
    expect(draft()).toBe("Second, in full\n\nA thought");
    await flush();
    expect(said()).toEqual(["First", "One"]);
    expect(manager.getState().chats.s.transcriptSyncError).toBeNull();
    expect(manager.getState().outbox).toEqual([]);
    manager.dispose();
  });

  it("sends the text again without touching the draft", async () => {
    const { manager, draft } = await opened();
    manager.setDraft("s", "A thought");
    mocks.wire = [];
    const submission = await manager.undoLastTurn("s", turn, { again: true });
    await flush();
    expect(draft()).toBe("A thought");
    expect(mocks.wire).toEqual([
      {
        method: "prompt.submit",
        params: { session_id: "s", submission_id: submission, text: "Second, in full" },
      },
    ]);
    manager.dispose();
  });

  it("keeps a draft that says the same as the text it sends", async () => {
    const { manager, draft } = await opened();
    manager.setDraft("s", "Second, in full");
    await manager.undoLastTurn("s", turn, { again: true });
    await flush();
    expect(draft()).toBe("Second, in full");
    manager.dispose();
  });

  it("lets the text take the place of the command that asked for it", async () => {
    const undo = await opened();
    undo.manager.setDraft("s", "/undo");
    await undo.manager.undoLastTurn("s", turn, { command: "/undo" });
    expect(undo.draft()).toBe("Second, in full");
    undo.manager.dispose();
    const retry = await opened();
    retry.manager.setDraft("s", "/retry");
    await retry.manager.undoLastTurn("s", turn, { again: true, command: "/retry" });
    expect(retry.draft()).toBe("");
    retry.manager.dispose();
  });

  it("returns the only turn of a chat and leaves it empty", async () => {
    const { manager, client, chat, said } = await opened(rows.slice(0, 2));
    client.mutate = vi.fn(async () => {
      chat.rows = [];
      return { rewound_count: 2, target_message: { id: 1, content: "First" } };
    });
    await manager.undoLastTurn("s", { rowId: 1, newest: 1 });
    await flush();
    expect(said()).toEqual([]);
    expect(manager.getState().chats.s.transcriptSyncError).toBeNull();
    manager.dispose();
  });

  it("changes nothing when the chat has moved on, is working or has waiting messages", async () => {
    const { manager, client, chat, draft, said } = await opened();
    chat.rows = [...rows, { role: "user", text: "From the desktop", row_id: 5 }];
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("has just changed");
    // A background task that ended made Hermes work and answer after the last look.
    chat.rows = [
      ...rows,
      { role: "user", text: "Done", row_id: 5, display_kind: "async_delegation_complete" },
      { role: "assistant", text: "Three", row_id: 6 },
    ];
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("has just changed");
    chat.rows = rows;
    chat.more = { running: true };
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("still working");
    chat.more = {};
    mocks.rejectSubmissionSession = "s";
    await manager.send("s", "Refused");
    await flush();
    mocks.rejectSubmissionSession = "";
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("waiting messages");
    expect(client.mutate).not.toHaveBeenCalled();
    expect(said()).toContain("Two");
    expect(draft()).toBe("");
    manager.dispose();
  });

  it("also takes back what Hermes did by itself after the turn, once the owner saw it", async () => {
    const { manager, client, chat } = await opened();
    chat.rows = [
      ...rows,
      { role: "user", text: "Done", row_id: 5, display_kind: "async_delegation_complete" },
    ];
    await manager.undoLastTurn("s", { rowId: 3, newest: 5 });
    expect(client.mutate).toHaveBeenCalledWith("s", "rewind", { target_message_id: 3 });
    manager.dispose();
  });

  it("does not hold up other messages while Hermes is away or silent", async () => {
    const { manager, client, draft, said } = await opened();
    client.opts.onState("reconnecting");
    client.refreshSession.mockClear();
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("not connected");
    expect(client.refreshSession).not.toHaveBeenCalled();
    client.opts.onState("ready");
    await flush();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const open = client.refreshSession;
      client.refreshSession = vi.fn(() => new Promise(() => {}));
      const check = expect(manager.undoLastTurn("s", turn)).rejects.toThrow("nothing was removed");
      const sent = manager.send("other", "Meanwhile");
      await flush();
      expect(manager.getState().outbox).toEqual([]);
      await vi.advanceTimersByTimeAsync(15_000);
      await check;
      await sent;
      expect(client.mutate).not.toHaveBeenCalled();
      expect(draft()).toBe("");

      client.refreshSession = open;
      client.mutate = vi.fn(() => new Promise(() => {}));
      const undo = expect(manager.undoLastTurn("s", turn)).rejects.toThrow("did not answer");
      await flush();
      await vi.advanceTimersByTimeAsync(30_000);
      await undo;
      expect(draft()).toBe("Second");
      expect(said()).toContain("Two");
    } finally {
      vi.useRealTimers();
    }
    manager.dispose();
  });

  it("saves the text before Hermes forgets it, and keeps what is typed meanwhile", async () => {
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    const { manager, client, chat, draft } = await opened();
    mocks.rows = new Map();
    const saved = () => JSON.parse(mocks.rows!.get("drafts:https://example.test")!).drafts.s;
    manager.setDraft("s", "A thought");
    client.mutate = vi.fn(async () => {
      expect(saved()).toBe("Second\n\nA thought");
      throw new JsonRpcGatewayError("session_busy", { data: { reason: "session_busy" } });
    });
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("still working");
    expect(client.mutate).toHaveBeenCalledOnce();
    expect(draft()).toBe("A thought");
    client.mutate = vi.fn(async () => {
      manager.setDraft("s", `${draft()} and more`);
      chat.rows = rows.slice(0, 2);
      return receipt;
    });
    await manager.undoLastTurn("s", turn);
    expect(draft()).toBe("Second\n\nA thought and more");
    manager.dispose();
  });

  it("does not send a message with images again, but can undo it", async () => {
    const { manager, client, chat, draft } = await opened();
    const content = [
      { type: "text", text: "Second" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ];
    chat.more = { messages: [{ role: "user", row_id: 3, content }] };
    await expect(manager.undoLastTurn("s", turn, { again: true })).rejects.toThrow("images");
    expect(client.mutate).not.toHaveBeenCalled();
    client.mutate = vi.fn(async () => ({ ...receipt, target_message: { id: 3, content } }));
    await manager.undoLastTurn("s", turn);
    expect(draft()).toBe("Second");
    manager.dispose();
  });

  it("puts back what was typed for a skill, and sends again what Hermes got", async () => {
    const skill = [{ ...rows[2], text: "/plan it", display_kind: "skill_invocation" }];
    const { manager, draft } = await opened(skill);
    await manager.undoLastTurn("s", turn);
    expect(draft()).toBe("/plan it");
    manager.dispose();
    const second = await opened(skill);
    mocks.wire = [];
    await second.manager.undoLastTurn("s", turn, { again: true });
    await flush();
    expect(mocks.wire[0].params.text).toBe("Second, in full");
    second.manager.dispose();
  });

  it("says why Hermes refused, and keeps the text when no answer came", async () => {
    const { JsonRpcGatewayError } = await import("@hermes-mobile/protocol");
    const { manager, client, chat, draft, said } = await opened();
    client.mutate = vi.fn(async () => {
      throw new JsonRpcGatewayError("session_busy", { data: { reason: "session_busy" } });
    });
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("still working");
    expect(draft()).toBe("");
    client.mutate = vi.fn(async () => {
      throw new Error("Request timed out");
    });
    mocks.wire = [];
    await expect(manager.undoLastTurn("s", turn, { again: true })).rejects.toThrow(
      "did not answer",
    );
    expect(draft()).toBe("Second");
    expect(said()).toContain("Two");
    expect(mocks.wire).toEqual([]);

    // The next try does not add the text a second time.
    client.mutate = vi.fn(async () => {
      chat.rows = rows.slice(0, 2);
      return receipt;
    });
    await manager.undoLastTurn("s", turn);
    expect(draft()).toBe("Second, in full");
    manager.dispose();
  });

  it("sends the text again after a try without an answer, and leaves only the draft", async () => {
    const { manager, client, draft } = await opened();
    const rewind = client.mutate;
    client.mutate = vi.fn(async () => {
      throw new Error("Request timed out");
    });
    manager.setDraft("s", "A thought");
    await expect(manager.undoLastTurn("s", turn)).rejects.toThrow("did not answer");
    expect(draft()).toBe("Second\n\nA thought");
    client.mutate = rewind;
    await manager.undoLastTurn("s", turn, { again: true });
    expect(draft()).toBe("A thought");
    manager.dispose();
  });

  it("removes a turn that was taken back on another device", async () => {
    const { manager, client, chat, said, draft } = await opened();
    const updated = (payload: object) =>
      client.opts.onEvent({ type: "session.updated", session_id: "s", payload });
    updated({ title: "Renamed" });
    expect(said()).toHaveLength(4);
    chat.rows = rows.slice(0, 2);
    updated(receipt);
    expect(said()).toEqual(["First", "One"]);
    await flush();
    expect(said()).toEqual(["First", "One"]);
    expect(draft()).toBe("");
    manager.dispose();
  });

  it("reads the chat again when the turn begins before the messages on the phone", async () => {
    const { manager, client, chat, said } = await opened(rows.slice(3));
    expect(said()).toEqual(["Two"]);
    chat.rows = rows.slice(0, 2);
    client.opts.onEvent({ type: "session.updated", session_id: "s", payload: receipt });
    await flush();
    expect(said()).toEqual(["First", "One"]);
    // The same report again, with a newer turn on the screen.
    chat.rows = [...rows.slice(0, 2), { role: "user", text: "Newer", row_id: 7 }];
    await manager.openSession("s");
    await flush();
    client.opts.onEvent({ type: "session.updated", session_id: "s", payload: receipt });
    await flush();
    expect(said()).toEqual(["First", "One", "Newer"]);
    manager.dispose();
  });

  it("removes a turn that went before its own message was read back", async () => {
    const { manager, client, chat, said } = await opened(rows.slice(0, 2));
    const submission_id = await manager.send("s", "Second");
    await flush();
    mocks.transcript = () => new Promise(() => {});
    client.opts.onEvent({
      type: "message.complete",
      session_id: "s",
      payload: {
        text: "Two",
        persisted_turn: { submission_id, user_row_id: 3, final_assistant_row_id: 4 },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(said()).toEqual(["First", "One", "Two"]);
    expect(manager.getState().chats.s.localMessages).toHaveLength(1);
    chat.rows = rows.slice(0, 2);
    client.opts.onEvent({ type: "session.updated", session_id: "s", payload: receipt });
    await flush();
    expect(said()).toEqual(["First", "One"]);
    expect(manager.getState().chats.s.localMessages).toEqual([]);
    manager.dispose();
  });

  it("removes the last words of the turn that arrive just before it goes", async () => {
    const { manager, client, said } = await opened();
    mocks.transcript = () => new Promise(() => {}); // no read corrects the chat afterwards
    client.opts.onEvent({
      type: "message.complete",
      session_id: "s",
      payload: { text: "Two, again", persisted_turn: { final_assistant_row_id: 4 } },
    });
    client.opts.onEvent({ type: "session.updated", session_id: "s", payload: receipt });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(said()).toEqual(["First", "One"]);
    manager.dispose();
  });

  it("does not let a read that began before bring the turn back", async () => {
    const { manager, chat, said, client } = await opened();
    let answer!: (page: unknown) => void;
    mocks.transcript = () => new Promise((resolve) => (answer = resolve));
    client.opts.onEvent({
      type: "message.complete",
      session_id: "s",
      payload: { text: "Two", persisted_turn: { final_assistant_row_id: 4 } },
    });
    await flush();
    const late = answer;
    chat.rows = rows.slice(0, 2);
    client.opts.onEvent({ type: "session.updated", session_id: "s", payload: receipt });
    answer({ rows: chat.rows, next_cursor: null, total: 2 });
    late({ rows, next_cursor: null, total: 4 });
    await flush();
    expect(said()).toEqual(["First", "One"]);
    manager.dispose();
  });
});

describe("saving chats one by one", () => {
  const origin = "https://example.test";
  const main = `state:${origin}`;
  const said = (text: string) => ({ row_id: text.length, role: "user", text });
  /** The keys of each statement that wrote, in order. */
  let writes: string[][];
  beforeEach(() => {
    mocks.rows = new Map();
    mocks.listHook = () => new Promise(() => {});
    writes = [];
    mocks.writeHook = async (_, row) => void writes.push(row.filter((_, n) => n % 2 === 0));
    mocks.secure.set("hermes.config.v1", JSON.stringify({ version: 1, origin, token: "t" }));
  });
  const opened = async () => {
    const manager = new AppManager();
    await manager.initialize();
    await flush();
    writes.length = 0;
    const { emptyChat } = await import("./reducer");
    const update = (chats: Record<string, object>) =>
      (manager as any).update({
        chats: Object.fromEntries(
          Object.entries(chats).map(([id, chat]) => [
            id,
            { ...emptyChat(), ...manager.getState().chats[id], ...chat },
          ]),
        ),
      });
    const save = () => (manager as any).persist() as Promise<void>;
    const texts = () =>
      Object.fromEntries(
        Object.entries(manager.getState().chats).map(([id, chat]) => [
          id,
          chat.messages.map((row: any) => row.text),
        ]),
      );
    return { manager, update, save, texts };
  };

  it("writes the history of a chat only when it changed, and has all of it after a restart", async () => {
    const { manager, update, save } = await opened();
    update({ a: { messages: [said("One")] }, b: { messages: [said("Two!")] } });
    await save();
    expect(writes).toEqual([
      [main, `sessions:${origin}`, `chat:${origin}/messages/a`, `chat:${origin}/messages/b`],
    ]);
    writes.length = 0;
    manager.setDraft("a", "typed");
    await save();
    update({ a: {}, b: { messages: [said("Two!"), said("Three")] } });
    await save();
    expect(writes.filter(([key]) => key === main)).toEqual([
      [main],
      [main, `chat:${origin}/messages/b`],
    ]);
    expect(mocks.rows!.get(main)).not.toContain("Two!");
    manager.dispose();

    const next = await opened();
    expect(next.texts()).toEqual({ a: ["One"], b: ["Two!", "Three"] });
    expect(next.manager.getState().drafts.a).toBe("typed");
    await next.save();
    expect(writes).toEqual([[main, `sessions:${origin}`]]);
    next.manager.dispose();
  });

  it("takes over a save of an earlier version", async () => {
    const { emptyChat } = await import("./reducer");
    const chats = { a: { ...emptyChat(), messages: [said("Old")] } };
    const sessions = [{ id: "a", title: "Old list" }];
    const payload = { chats, sessions, listRevision: 4, drafts: { a: "typed" }, recent: ["a"] };
    mocks.rows!.set(main, JSON.stringify({ version: 1, origin, payload }));
    mocks.rows!.set(
      `sessions:${origin}`,
      JSON.stringify({ version: 1, origin, revision: 4, sessions: [], historyTruncated: false }),
    );
    for (let restart = 0; restart < 2; restart++) {
      const { manager, texts, save } = await opened();
      expect(texts()).toEqual({ a: ["Old"] });
      expect(manager.getState().sessions[0].title).toBe("Old list");
      expect(manager.getState().drafts.a).toBe("typed");
      await save();
      expect(mocks.rows!.get(main)).not.toContain("Old");
      manager.dispose();
    }
  });

  it("writes again what a failed save left out, and removes chats that it no longer keeps", async () => {
    const { manager, update, save, texts } = await opened();
    update({ a: { messages: [said("One")] } });
    mocks.fail = true;
    const failed = expect(save()).rejects.toThrow("disk full");
    const second = expect(save()).rejects.toThrow("disk full");
    await Promise.all([failed, second]);
    mocks.fail = false;
    await save();
    expect(mocks.rows!.get(`chat:${origin}/messages/a`)).toContain("One");
    (manager as any).update({ chats: {} });
    await save();
    expect([...mocks.rows!.keys()].filter((key) => key.startsWith("chat:"))).toEqual([]);
    expect(texts()).toEqual({});
    manager.dispose();
  });

  it("keeps the rows of each gateway apart when the owner goes from one to the other", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true }));
    const { manager, update, save, texts } = await opened();
    update({ a: { messages: [said("On A")] } });
    // This save is still on its way when the other gateway opens.
    let release!: () => void;
    mocks.blockWrite = () => new Promise((resolve) => (release = resolve));
    void save();
    await flush();
    const going = manager.configure({ baseUrl: "https://b.test", token: "b" });
    await flush();
    release();
    await going;
    expect(texts()).toEqual({});
    update({ a: { messages: [said("On B")] } });
    await save();
    await manager.configure({ baseUrl: origin, token: "t" });
    expect(texts()).toEqual({ a: ["On A"] });
    await manager.configure({ baseUrl: "https://b.test", token: "b" });
    expect(texts()).toEqual({ a: ["On B"] });
    manager.dispose();
    vi.unstubAllGlobals();
  });
});
