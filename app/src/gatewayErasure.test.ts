import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Real SQL and the real stores, so that this finds a store that erasing forgot.
const m = vi.hoisted(() => ({
  databases: new Map<string, any>(),
  secure: new Map<string, string>(),
  shown: new Map<string, any>(),
  files: [] as Array<{ name: string; uri: string; delete: () => void }>,
  clients: [] as any[],
  stop: vi.fn(async () => {}),
  failDelete: "",
  failInsert: false,
  failConnect: false,
  whileSavingToken: null as null | (() => void),
}));
vi.mock("expo-sqlite", () => {
  const open = (name: string) => {
    if (!m.databases.has(name)) m.databases.set(name, new DatabaseSync(":memory:"));
    const db = m.databases.get(name) as DatabaseSync;
    const run = (sql: string, ...args: any[]) => {
      if (m.failDelete === name && sql.startsWith("DELETE")) throw Error("disk full");
      if (m.failInsert && sql.startsWith("INSERT")) throw Error("disk full");
      return db.prepare(sql).run(...args);
    };
    const first = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) ?? null;
    return {
      execSync: (sql: string) => db.exec(sql),
      execAsync: async (sql: string) => db.exec(sql),
      runSync: run,
      runAsync: async (sql: string, ...args: any[]) => run(sql, ...args),
      getFirstSync: first,
      getFirstAsync: async (sql: string, ...args: any[]) => first(sql, ...args),
      getAllAsync: async (sql: string, ...args: any[]) => db.prepare(sql).all(...args),
      closeSync: () => {},
    };
  };
  return { openDatabaseSync: open, openDatabaseAsync: async (name: string) => open(name) };
});
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => m.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    m.secure.set(key, value);
    m.whileSavingToken?.();
  },
  deleteItemAsync: async (key: string) => void m.secure.delete(key),
}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: class {
    list = () => [...m.files];
  },
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Linking: { addEventListener: () => ({ remove() {} }), getInitialURL: async () => null },
}));
vi.mock("@react-native-community/netinfo", () => ({
  default: { addEventListener: () => () => {} },
}));
vi.mock("@notifee/react-native", () => ({
  default: {
    createChannels: async () => {},
    displayNotification: async (n: any) => void m.shown.set(n.id, n),
    cancelNotification: async (id: string) => void m.shown.delete(id),
    getDisplayedNotifications: async () =>
      [...m.shown.values()].map((notification) => ({ notification })),
    getInitialNotification: async () => null,
    onForegroundEvent: () => () => {},
    stopForegroundService: m.stop,
  },
  AndroidForegroundServiceType: {},
  AndroidImportance: {},
  AndroidStyle: {},
  AndroidVisibility: {},
  EventType: {},
}));
vi.mock("./components/missionControlNative", () => ({
  missionControlNative: { available: false },
}));
vi.mock("./components/placeVisitsNative", () => ({ placeVisitsNative: null }));
vi.mock("./state/vpnStatus", () => ({ vpnStatus: null }));
vi.mock("@hermes-mobile/protocol", async (original) => ({
  ...(await original<any>()),
  CanonicalClient: class {
    connectionState = "offline";
    close = vi.fn();
    constructor(readonly opts: any) {
      m.clients.push(this);
    }
    async connect() {
      if (m.failConnect) throw new Error("Could not connect.");
      this.connectionState = "ready";
      this.opts.onState("ready");
    }
    async request() {
      return { sessions: [] };
    }
    async recoverSessions() {}
    getAttachedSessions = () => [];
    setAttached() {}
    async reconnectNow() {}
  },
}));
vi.stubGlobal("fetch", async () => ({ ok: true, status: 200 }));

const A = "https://a.test";
const B = "https://b.test:9120";
let app: typeof import("./gatewayErasure") & {
  manager: (typeof import("./state"))["appManager"];
  notify: (typeof import("./notifications"))["notifyEvent"];
  preferences: typeof import("./preferences");
};
/** Everything the phone holds, as text. */
const stored = () => {
  const rows: string[] = [];
  for (const [name, db] of m.databases)
    for (const { name: table } of db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all())
      for (const row of db.prepare(`SELECT * FROM ${table}`).all())
        rows.push(`${name} ${table} ${JSON.stringify(row)}`);
  for (const entry of m.secure) rows.push(`secure ${JSON.stringify(entry)}`);
  for (const row of m.shown.values()) rows.push(`alert ${JSON.stringify(row)}`);
  return rows;
};
const about = (origin: string) => stored().filter((row) => row.includes(origin));
/** Pages that deleted rows left in the file of each database. */
const leftovers = () =>
  [...m.databases].map(([name, db]) => [name, db.prepare("PRAGMA freelist_count").get()]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** Leaves a trace of the gateway in every store. */
async function use(origin: string, draft: string) {
  await app.manager.configure({ baseUrl: origin, token: `token-of-${origin}` });
  app.manager.setDraft("chat", draft);
  await app.notify(origin, {
    type: "approval.request",
    session_id: "chat",
    replay_epoch: "e",
    seq: 1,
    execution_generation: 1,
    payload: { prompt_id: "p", choices: ["once", "deny"] },
  });
  m.clients.at(-1).opts.onEvent({
    type: "subagent.complete",
    session_id: "chat",
    payload: { subagent_id: "child", status: "completed", goal: "Count", summary: "Done" },
  });
  m.clients.at(-1).opts.onEvent({
    type: "message.complete",
    session_id: "chat",
    payload: { text: `Answer from ${origin}` },
  });
  app.preferences.markSinceYouLeftReviewed(origin, 1000);
  await vi.waitFor(() => expect(app.manager.getState().chats.chat.messages).toHaveLength(1));
  await (app.manager as any).persist();
  await settle();
}
/** The lists of the connected gateway that exist in memory only. */
const watchLists = async () =>
  [
    (await import("./state/fleetStore")).fleetStore,
    (await import("./state/opsStore")).opsStore,
    (await import("./state/projectsStore")).projectsStore,
  ].map((store) => vi.spyOn(store, "reset"));
const stores = [
  "hermes-mobile.db app_cache",
  'hermes-mobile.db app_cache {"key":"chat:',
  "hermes-tasks.db task_cache",
  "hermes-notifications.db seen",
  "hermes-preferences.db preferences",
  "secure",
  "alert",
];

beforeEach(async () => {
  vi.resetModules();
  for (const map of [m.databases, m.secure, m.shown]) map.clear();
  m.files = [];
  m.clients = [];
  m.failDelete = "";
  m.failInsert = false;
  m.failConnect = false;
  m.whileSavingToken = null;
  m.stop.mockClear();
  const erasure = await import("./gatewayErasure");
  app = {
    ...erasure,
    manager: (await import("./state")).appManager,
    notify: (await import("./notifications")).notifyEvent,
    preferences: await import("./preferences"),
  };
  (await import("./notifications")).setupNotifications();
});

describe("erasing a gateway", () => {
  it("removes every trace of the connected one and nothing of another", async () => {
    await use(A, "");
    await use(B, "Not sent yet");
    m.secure.set("hermes_ntfy_subscription_v1", "https://pc.test/topic");
    const kept = about(A);
    expect(kept.length).toBeGreaterThan(3);
    for (const store of stores)
      expect(
        about(B).some((row) => row.startsWith(store)),
        store,
      ).toBe(true);
    const removed: string[] = [];
    m.files = ["http-cache", "hermes-voice-1.mp3", "image_cache", "ImagePicker", "other"].map(
      (name) => ({
        name,
        uri: `file:///cache/${name}`,
        delete: () => void removed.push(name),
      }),
    );
    expect(app.manager.unsentWork()).toMatchObject([{ items: ["Draft: Not sent yet"] }]);
    const client = m.clients.at(-1);
    expect(m.databases.size).toBe(4);
    for (const db of m.databases.values())
      db.exec("CREATE TABLE old (x); INSERT INTO old VALUES (zeroblob(9000)); DROP TABLE old");
    for (const [, { freelist_count }] of leftovers()) expect(freelist_count).toBeGreaterThan(0);
    const resets = await watchLists();

    await app.eraseGateway(B);
    await settle();

    expect(about(B)).toEqual([]);
    // The time of the last visit is one row for all gateways.
    const others = (rows: string[]) => rows.filter((row) => !row.includes("since_you_left"));
    expect(others(about(A))).toEqual(others(kept));
    expect(app.preferences.getSinceYouLeftLastReviewedAt(A)).toBe(1000);
    expect(leftovers()).toEqual([...m.databases.keys()].map((n) => [n, { freelist_count: 0 }]));
    for (const db of m.databases.values())
      expect(db.prepare("PRAGMA secure_delete").get()).toEqual({ secure_delete: 1 });
    for (const reset of resets) expect(reset).toHaveBeenCalledTimes(1);
    expect(m.secure.size).toBe(0);
    expect(removed.sort()).toEqual([
      "ImagePicker",
      "hermes-voice-1.mp3",
      "http-cache",
      "image_cache",
    ]);
    expect(client.close).toHaveBeenCalled();
    expect(app.manager.getConfiguredOrigin()).toBe("");
    const { credentialsConfigured, sessions, chats, drafts, connection } = app.manager.getState();
    expect({ credentialsConfigured, sessions, chats, drafts, connection }).toEqual({
      credentialsConfigured: false,
      sessions: [],
      chats: {},
      drafts: {},
      connection: "offline",
    });
    expect(await app.manager.savedGateways()).toEqual([{ origin: A, unsent: [] }]);

    await app.eraseGateway(A);
    expect(about(A)).toEqual([]);
    expect(await app.manager.savedGateways()).toEqual([]);
  });

  it("does not write the erased chats again when the connection reports late", async () => {
    await use(A, "Secret plan");
    const client = m.clients.at(-1);
    await app.eraseGateway(A);
    client.opts.onEvent({
      type: "subagent.complete",
      session_id: "chat",
      payload: { subagent_id: "late", status: "completed", goal: "Late", summary: "Late" },
    });
    client.opts.onState("reconnecting");
    app.manager.setDraft("chat", "");
    await settle();
    expect(about(A)).toEqual([]);
    expect(stored().join()).not.toMatch(/Secret plan|Late/);
    expect(app.manager.getState().connection).toBe("offline");
  });

  it("drops what was about to be written, and a question that was open", async () => {
    await use(A, "Secret plan");
    const client = m.clients.at(-1);
    void client.opts
      .requestSecret("secret", { session_id: "chat" }, new AbortController().signal)
      .catch(() => {});
    // A running task is saved half a second later.
    client.opts.onEvent({
      type: "subagent.start",
      session_id: "chat",
      payload: { subagent_id: "running", goal: "Secret task" },
    });
    expect(app.manager.getState().secureRequest).toBeTruthy();
    await app.eraseGateway(A);
    expect(app.manager.getState()).toMatchObject({ secureRequest: null, secureWaiting: 0 });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(about(A)).toEqual([]);
    expect(stored().join()).not.toContain("Secret");
    await app.connectGateway({ baseUrl: B, token: "secret" });
    expect(app.manager.getState().drafts).toEqual({});
    await settle();
    expect(stored().join()).not.toContain("Secret");
  });

  it("erases another gateway without touching the connected one or its draft images", async () => {
    await use(A, "Left behind");
    m.failDelete = "hermes-tasks.db";
    await app.connectGateway({ baseUrl: B, token: "secret" }, true);
    m.failDelete = "";
    app.manager.setDraftAttachments("chat", [
      { uri: "file:///cache/ImagePicker/b.jpg", path: "/b.jpg", mime: "image/jpeg" },
    ]);
    const removed: string[] = [];
    const file = (uri: string) => ({
      name: uri.split("/").at(-1)!,
      uri,
      delete: () => void removed.push(uri),
    });
    m.files = [
      Object.assign(Object.create((await import("expo-file-system")).Directory.prototype), {
        ...file("file:///cache/ImagePicker"),
        list: () => [
          file("file:///cache/ImagePicker/a.jpg"),
          file("file:///cache/ImagePicker/b.jpg"),
        ],
      }),
      file("file:///cache/hermes-voice-1.mp3"),
    ];
    expect(await app.manager.savedGateways()).toMatchObject([
      { origin: A, unsent: [{ items: ["Draft: Left behind"] }] },
    ]);
    const resets = await watchLists();
    await app.eraseGateway(A);
    for (const reset of resets) expect(reset).not.toHaveBeenCalled();
    expect(removed).toEqual([
      "file:///cache/ImagePicker/a.jpg",
      "file:///cache/hermes-voice-1.mp3",
    ]);
    expect(app.manager.getConfiguredOrigin()).toBe(B);
    expect(app.manager.unsentWork()).toMatchObject([{ items: ["Draft image"] }]);
    expect(await app.manager.savedGateways()).toEqual([]);
  });

  it("knows the draft images of every gateway, and forgets those of an erased one", async () => {
    const image = (name: string) => ({
      uri: `file:///data/user/0/app/cache/ImagePicker/${name}`,
      path: `/${name}`,
      mime: "image/jpeg",
    });
    await use(A, "");
    await app.manager.setDraftAttachments("chat", [image("a.jpg")]);
    await app.manager.disconnect();
    await use(B, "");
    await app.manager.setDraftAttachments("chat", [image("b.jpg"), image("removed.jpg")]);
    await app.manager.setDraftAttachments("chat", [image("b.jpg")]);
    // Android can give the same folder another address.
    const isDraftImage = (name: string) =>
      app.manager.isDraftImage(`file:///data/data/app/cache/ImagePicker/${name}`);
    expect(await isDraftImage("a.jpg")).toBe(true);
    expect(await isDraftImage("b.jpg")).toBe(true);
    expect(await isDraftImage("removed.jpg")).toBe(false);
    await app.eraseGateway(A);
    expect(await isDraftImage("a.jpg")).toBe(false);
    expect(await isDraftImage("b.jpg")).toBe(true);
  });

  it("forgets a save that failed and would have been tried again", async () => {
    await use(A, "");
    m.whileSavingToken = () => {
      m.whileSavingToken = null;
      app.manager.setDraft("chat", "Typed while connecting");
      m.failInsert = true;
    };
    await app.connectGateway({ baseUrl: B, token: "secret" });
    expect(app.manager.getState().error).toContain("Could not save a previous gateway draft");
    m.failInsert = false;
    await app.eraseGateway(A);
    // Connecting is when it is tried again.
    await app.connectGateway({ baseUrl: B, token: "secret" });
    await settle();
    expect(about(A).filter((row) => !row.includes("since_you_left"))).toEqual([]);
    expect(stored().join()).not.toContain("Typed while connecting");
  });

  it("does not give the next gateway older copies that were erased", async () => {
    await use(A, "");
    await app.manager.disconnect();
    // As left by a version that saved one gateway without its address.
    m.databases
      .get("hermes-mobile.db")
      .prepare("INSERT OR REPLACE INTO app_cache (key, value) VALUES ('state', ?)")
      .run(JSON.stringify({ drafts: { old: "Secret plan" } }));
    vi.resetModules();
    const erasure = await import("./gatewayErasure");
    const { appManager } = await import("./state");
    await appManager.initialize();
    expect(appManager.getState().drafts).toEqual({ old: "Secret plan" });
    m.secure.set("hermes.config.v1", "damaged token-of-a");
    await erasure.eraseGateway(A);
    expect(m.secure.size).toBe(0);
    await erasure.connectGateway({ baseUrl: B, token: "secret" });
    await settle();
    expect(appManager.getState().drafts).toEqual({});
    expect(stored().join()).not.toContain("Secret plan");
  });

  it("lists a gateway until all of its data is gone", async () => {
    await use(A, "Not sent yet");
    m.failDelete = "hermes-tasks.db";
    await expect(app.eraseGateway(A)).rejects.toThrow("could not be removed");
    expect(app.manager.getState().credentialsConfigured).toBe(false);
    expect(app.manager.getState().drafts).toEqual({});
    expect(await app.manager.savedGateways()).toMatchObject([
      { origin: A, unsent: [{ items: ["Draft: Not sent yet"] }] },
    ]);
    m.failDelete = "";
    await app.eraseGateway(A);
    expect(about(A)).toEqual([]);
  });
});

describe("the chats of a gateway while the owner changes it", () => {
  const said = (text: string) => ({ row_id: text.length, role: "user", text });
  const setChats = async (chats: Record<string, string[]>) => {
    const { emptyChat } = await import("./state/reducer");
    (app.manager as any).update({
      chats: Object.fromEntries(
        Object.entries(chats).map(([id, texts]) => [
          id,
          { ...emptyChat(), messages: texts.map(said) },
        ]),
      ),
    });
  };
  const save = () => (app.manager as any).persist() as Promise<void>;
  const texts = () =>
    Object.fromEntries(
      Object.entries(app.manager.getState().chats).map(([id, chat]) => [
        id,
        chat.messages.map((row: any) => row.text),
      ]),
    );
  const go = (baseUrl: string) => app.manager.configure({ baseUrl, token: "t" });
  const chatRows = () => stored().filter((row) => row.includes('{"key":"chat:'));
  const restart = async () => {
    app.manager.dispose();
    vi.resetModules();
    app.manager = (await import("./state")).appManager;
    await app.manager.initialize();
  };

  it.each([false, true])(
    "removes a chat that is deleted during the change (the save fails first: %s)",
    async (fails) => {
      await go(A);
      await setChats({ a: ["Stays"], gone: ["Secret words"] });
      await save();
      let saved: Promise<unknown> = Promise.resolve();
      m.whileSavingToken = () => {
        m.whileSavingToken = null;
        const { gone: _, ...chats } = app.manager.getState().chats;
        (app.manager as any).update({ chats });
        m.failInsert = fails;
        saved = save().catch(() => {
          m.failInsert = false;
        });
      };
      await go(B);
      await saved;
      expect(stored().join("\n")).not.toContain("Secret words");
      await go(A);
      expect(texts()).toEqual({ a: ["Stays"] });
      await restart();
      expect(texts()).toEqual({ a: ["Stays"] });
    },
  );

  it("saves what changes during the change, also when the first try fails", async () => {
    await go(A);
    await setChats({ a: ["One"] });
    await save();
    let saved: Promise<unknown> = Promise.resolve();
    m.whileSavingToken = () => {
      m.whileSavingToken = null;
      const { a } = app.manager.getState().chats;
      const chats = { a: { ...a, messages: [...a.messages, said("Later")] }, n: { ...a } };
      (app.manager as any).update({ chats });
      m.failInsert = true;
      saved = save().catch(() => {
        m.failInsert = false;
      });
    };
    await go(B);
    await saved;
    await go(A);
    expect(texts()).toEqual({ a: ["One", "Later"], n: ["One"] });
    await save();
    await restart();
    expect(texts()).toEqual({ a: ["One", "Later"], n: ["One"] });
  });

  it("removes the rows of chats that it no longer keeps on return", async () => {
    await go(A);
    await setChats(
      Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`c${n}`, [`Chat ${n}`]])),
    );
    await save();
    expect(chatRows()).toHaveLength(12);
    await go(B);
    await go(A);
    await save();
    const kept = Object.keys(app.manager.getState().chats).length;
    expect(kept).toBeLessThan(12);
    expect(chatRows()).toHaveLength(kept);
  });
});

describe("replacing a gateway", () => {
  it("refuses to leave unsent work behind, unless it is to be erased", async () => {
    await use(A, "Not sent yet");
    const next = { baseUrl: B, token: "secret" };
    await expect(app.connectGateway(next)).rejects.toThrow("Resolve drafts");
    expect(app.manager.getConfiguredOrigin()).toBe(A);

    m.failConnect = true;
    await expect(app.connectGateway(next, true)).rejects.toThrow("Could not connect.");
    expect(app.manager.getState().drafts.chat).toBe("Not sent yet");
    m.failConnect = false;

    await expect(app.connectGateway(next, true)).resolves.toBeNull();
    await settle();
    expect(app.manager.getConfiguredOrigin()).toBe(B);
    expect(app.manager.getState().credentialsConfigured).toBe(true);
    expect(app.manager.getState().drafts).toEqual({});
    expect(about(A)).toEqual([]);
  });

  it("knows in advance when the old gateway cannot be kept", async () => {
    await use(A, "");
    expect(app.manager.hasUnfinishedWork()).toBe(false);
    app.manager.setDraft("chat", "  ");
    expect(app.manager.unsentWork()).toEqual([]);
    expect(app.manager.hasUnfinishedWork()).toBe(true);
    await expect(app.connectGateway({ baseUrl: B, token: "secret" })).rejects.toThrow("Resolve");
  });

  it("keeps the saved data on request, but not alerts that lead nowhere", async () => {
    await use(A, "");
    await expect(app.connectGateway({ baseUrl: B, token: "secret" })).resolves.toBeNull();
    expect(m.shown.size).toBe(0);
    expect(await app.manager.savedGateways()).toEqual([{ origin: A, unsent: [] }]);
  });

  it("says so when the new connection works but the old data could not be removed", async () => {
    await use(A, "");
    m.failDelete = "hermes-tasks.db";
    await expect(app.connectGateway({ baseUrl: B, token: "secret" }, true)).resolves.toMatch(
      "could not be removed",
    );
    expect(app.manager.getConfiguredOrigin()).toBe(B);
    expect(await app.manager.savedGateways()).toEqual([{ origin: A, unsent: [] }]);
  });
});
