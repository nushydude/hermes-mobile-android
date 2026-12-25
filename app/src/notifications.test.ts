import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  seen: new Set<string>(),
  shown: new Map<string, any>(),
  createChannels: vi.fn(async (_c: any) => {
    if (m.gate) await m.gate;
  }),
  display: vi.fn(async (n: any) => {
    if (m.failDisplay) throw Error("display");
    m.shown.set(n.id, n);
  }),
  cancel: vi.fn(async (id: string) => {
    m.shown.delete(id);
  }),
  stop: vi.fn(async () => {
    if (m.stopGate) await m.stopGate;
  }),
  state: {
    credentialsConfigured: true,
    connection: "ready",
    chats: {} as Record<string, any>,
    activeSessionId: null as string | null,
    sessions: [] as Array<{ id: string; title: string }>,
  },
  mode: "off",
  modeKnown: true,
  change: undefined as undefined | (() => void),
  appChange: undefined as undefined | ((state: string) => void),
  appListeners: new Set<(state: string) => void>(),
  checkNtfy: vi.fn(),
  runner: undefined as any,
  bg: undefined as any,
  fg: undefined as any,
  link: undefined as any,
  origin: "https://example.test",
  gate: null as null | Promise<void>,
  stopGate: null as null | Promise<void>,
  initialFail: false,
  initial: null as any,
  openFail: false,
  failDisplay: false,
  queries: [] as string[],
  ntfyHandlers: {} as {
    onMessage?: (frame: any, context?: { subscriptionGeneration: number }) => void | Promise<void>;
    onClear?: (
      sequenceId: string,
      context?: { subscriptionGeneration: number },
    ) => void | Promise<void>;
    onSubscriptionChange?: (subscriptionGeneration: number) => void;
  },
  ntfyActiveCalls: [] as boolean[],
  openSession: vi.fn(async (_sessionId: string, _opts?: any) => {
    if (m.openFail) throw Error("open");
  }),
  deny: vi.fn(async (_data: any): Promise<"denied" | "settled"> => "denied"),
  watching: new Set<string>(),
  findUnwatched: vi.fn(async (_epoch: number): Promise<any> => null),
}));
vi.mock("@notifee/react-native", () => ({
  default: {
    createChannels: m.createChannels,
    displayNotification: m.display,
    cancelNotification: m.cancel,
    getDisplayedNotifications: async () =>
      Array.from(m.shown.values()).map((notification) => ({ notification })),
    stopForegroundService: m.stop,
    registerForegroundService: (fn: any) => {
      m.runner = fn;
    },
    onBackgroundEvent: (fn: any) => {
      m.bg = fn;
    },
    onForegroundEvent: (fn: any) => {
      m.fg = fn;
      return () => {};
    },
    getInitialNotification: async () => {
      if (m.initialFail) throw Error("initial");
      return m.initial;
    },
    requestPermission: vi.fn(),
  },
  AndroidForegroundServiceType: { FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING: 512 },
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2 },
  AndroidStyle: { BIGTEXT: 1 },
  AndroidVisibility: { PRIVATE: 0 },
  EventType: { PRESS: 1, ACTION_PRESS: 2 },
}));
vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_n: string, fn: any) => {
      m.appChange = fn;
      m.appListeners.add(fn);
      return { remove: () => m.appListeners.delete(fn) };
    },
  },
  Linking: {
    addEventListener: (_n: string, fn: any) => {
      m.link = fn;
      return { remove() {} };
    },
    getInitialURL: async () => {
      if (m.initialFail) throw Error("initial");
      return null;
    },
  },
}));
vi.mock("expo-sqlite", () => ({
  openDatabaseSync: () => ({
    execSync() {},
    execAsync: async () => {},
    getFirstSync: (_sql: string, key: string) => (m.seen.has(key) ? { key } : null),
    runSync: (sql: string, key: string) => {
      m.queries.push(sql);
      if (sql.startsWith("INSERT")) {
        if (m.seen.has(key)) return { changes: 0 };
        m.seen.add(key);
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  }),
}));
vi.mock("./state", () => ({
  appManager: {
    getState: () => m.state,
    getConfiguredOrigin: () => m.origin,
    subscribe: (fn: any) => {
      m.change = fn;
      return () => {};
    },
    initialize: async () => {},
    openSession: m.openSession,
    denyNotificationApproval: m.deny,
    getEndpointEpoch: () => 1,
    isWatching: (id: string) => m.watching.has(id),
  },
}));
vi.mock("./state/fleetStore", () => ({
  fleetStore: { findUnwatchedApprovals: m.findUnwatched },
}));
vi.mock("./preferences", () => ({
  getMonitorMode: () => m.mode,
  isMonitorModeKnown: () => m.modeKnown,
  subscribeMonitorMode: () => () => {},
}));
vi.mock("./ntfyClient", () => ({
  checkNtfyConnection: m.checkNtfy,
  initializeNtfy: vi.fn(async () => {}),
  setNtfyActive: vi.fn((active: boolean) => {
    m.ntfyActiveCalls.push(active);
  }),
  setNtfyHandlers: vi.fn((handlers: any) => {
    m.ntfyHandlers = handlers;
  }),
}));
import { AppState } from "react-native";
// A new start of the app for each test: the channels, the monitor and its listeners belong to one.
let alertSecureRequest: typeof import("./notifications").alertSecureRequest;
let eraseGatewayAlerts: typeof import("./notifications").eraseGatewayAlerts;
let getMonitorStatus: typeof import("./notifications").getMonitorStatus;
let notifyEvent: typeof import("./notifications").notifyEvent;
let reconcileSnapshot: typeof import("./notifications").reconcileSnapshot;
let registerNotifications: typeof import("./notifications").registerNotifications;
let setupNotifications: typeof import("./notifications").setupNotifications;
const event = {
  type: "approval.request",
  session_id: "s",
  replay_epoch: "e",
  seq: 1,
  execution_generation: 2,
  payload: { prompt_id: "p", choices: ["once", "deny", "always"] },
};
beforeEach(async () => {
  m.appListeners.clear();
  m.change = undefined;
  vi.resetModules();
  ({
    alertSecureRequest,
    eraseGatewayAlerts,
    getMonitorStatus,
    notifyEvent,
    reconcileSnapshot,
    registerNotifications,
    setupNotifications,
  } = await import("./notifications"));
  m.seen.clear();
  m.shown.clear();
  m.display.mockClear();
  m.cancel.mockClear();
  m.origin = "https://example.test";
  m.gate = null;
  m.failDisplay = false;
  m.openFail = false;
  m.initialFail = false;
  m.initial = null;
  m.queries = [];
  m.state.activeSessionId = null;
  m.state.sessions = [];
  m.state.chats = {};
  m.state.connection = "ready";
  m.ntfyActiveCalls = [];
  m.openSession.mockClear();
  m.deny.mockReset();
  m.deny.mockResolvedValue("denied");
});
describe("native notification adapter", () => {
  it("persists a child terminal identity across replays and ignores unconfirmed outcomes", async () => {
    m.state.sessions = [{ id: "s", title: "Release" }];
    const task = {
      type: "subagent.complete",
      session_id: "s",
      payload: {
        subagent_id: "child",
        status: "completed",
        goal: "Run checks",
        summary: "All **green**.\n```sh\nsecret\n```",
      },
    };
    await notifyEvent(m.origin, task);
    await notifyEvent(m.origin, { ...task, seq: 9, replay_epoch: "new" });
    await notifyEvent(m.origin, { ...task, payload: { ...task.payload, status: "failed" } });
    await notifyEvent(m.origin, {
      ...task,
      payload: { ...task.payload, subagent_id: "other", status: "running" },
    });
    expect(m.display).toHaveBeenCalledTimes(1);
    expect(m.seen.size).toBe(1);
    const shown = m.display.mock.calls[0][0];
    expect(shown.title).toBe("Release · Task finished");
    expect(shown.body).toContain("Run checks");
    expect(shown.body).toContain("All green.");
    expect(shown.body).not.toContain("secret");
    expect(shown.android.channelId).toBe("hermes-tasks");
  });
  it("routes urgent, normal, background task, and security risk events to split priority channels", async () => {
    m.state.sessions = [{ id: "s", title: "Prod & <Ops>" }];
    await notifyEvent(m.origin, event);
    expect(m.display.mock.calls[0][0].android.channelId).toBe("hermes-urgent");

    await notifyEvent(m.origin, {
      type: "clarify.request",
      session_id: "s",
      replay_epoch: "e",
      seq: 2,
      execution_generation: 2,
      payload: { prompt_id: "c1", question: "Proceed?" },
    });
    expect(m.display.mock.calls[1][0].android.channelId).toBe("hermes-urgent");

    await notifyEvent(m.origin, {
      type: "tool.output_risk",
      session_id: "s",
      replay_epoch: "e",
      seq: 3,
      payload: { tool_name: "bash", risk_level: "high", output: "SECRET_TOKEN_XYZ" },
    });
    const riskCall = m.display.mock.calls[2][0];
    expect(riskCall.android.channelId).toBe("hermes-urgent");
    expect(riskCall.id).toMatch(/^risk:/);
    expect(riskCall.title).toBe("Prod &amp; &lt;Ops&gt; · Security warning");
    expect(riskCall.body).toContain("bash flagged high risk output");
    expect(riskCall.body).not.toContain("SECRET_TOKEN_XYZ");

    await notifyEvent(m.origin, {
      type: "message.complete",
      session_id: "s",
      replay_epoch: "e",
      seq: 4,
      payload: { status: "error", error: "boom" },
    });
    expect(m.display.mock.calls[3][0].android.channelId).toBe("hermes-urgent");

    await notifyEvent(m.origin, {
      type: "message.complete",
      session_id: "s",
      replay_epoch: "e",
      seq: 5,
      payload: { status: "complete", text: "Done." },
    });
    expect(m.display.mock.calls[4][0].android.channelId).toBe("hermes-events");

    await notifyEvent(m.origin, {
      type: "subagent.complete",
      session_id: "s",
      payload: { subagent_id: "bad-child", status: "failed", goal: "Build APK" },
    });
    const failedTask = m.display.mock.calls[5][0];
    expect(failedTask.android.channelId).toBe("hermes-urgent");
    expect(failedTask.title).toBe("Prod &amp; &lt;Ops&gt; · Task failed");

    // Once for each start of the app, not for each alert.
    expect(m.createChannels.mock.calls).toEqual([
      [
        [
          { id: "hermes-urgent", name: "Hermes urgent actions", importance: 4 },
          { id: "hermes-events", name: "Hermes updates", importance: 3 },
          { id: "hermes-tasks", name: "Hermes background tasks", importance: 2 },
          { id: "hermes-monitor", name: "Connection monitor", importance: 2 },
        ],
      ],
    ]);
  });
  it("deduplicates live replay and snapshots and cancels settled prompts", async () => {
    await notifyEvent("https://example.test", event);
    await notifyEvent("https://example.test", event);
    await reconcileSnapshot("https://example.test", "s", {
      execution_generation: 2,
      prompts: [event.payload],
    });
    expect(m.display).toHaveBeenCalledTimes(1);
    await reconcileSnapshot("https://example.test", "s", { prompts: [] });
    expect(m.cancel).toHaveBeenCalledTimes(1);
  });
  it("offers Review and Deny on approvals, never a way to approve", async () => {
    const actionsFor = async (seq: number, over: object) => {
      await notifyEvent(m.origin, { ...event, seq, session_id: `s${seq}`, ...over });
      return m.display.mock.calls.at(-1)![0].android.actions;
    };
    const review = { title: "Review", pressAction: { id: "review", launchActivity: "default" } };
    const deny = { title: "Deny", pressAction: { id: "deny" } };
    expect(await actionsFor(1, {})).toEqual([review, deny]);
    expect(
      await actionsFor(2, { payload: { prompt_id: "p", choices: ["once", "always"] } }),
    ).toEqual([review]);
    expect(await actionsFor(3, { execution_generation: undefined })).toEqual([review]);
    expect(
      await actionsFor(4, {
        type: "clarify.request",
        payload: { prompt_id: "p", question: "Which?", choices: ["once", "deny"] },
      }),
    ).toEqual([]);
  });
  it("opens the chat from Review without answering, even when opening fails", async () => {
    registerNotifications();
    await notifyEvent(m.origin, event);
    const notification = m.display.mock.calls[0][0];
    const press = { type: 2, detail: { notification, pressAction: { id: "review" } } };
    m.openFail = true;
    await m.bg(press);
    expect(m.cancel).not.toHaveBeenCalled();
    m.openFail = false;
    await m.bg(press);
    expect(m.openSession).toHaveBeenLastCalledWith("s", expect.anything());
    expect(m.cancel).toHaveBeenCalledExactlyOnceWith(notification.id);
    expect(m.deny).not.toHaveBeenCalled();
  });
  it("denies from an alert, and refuses to approve from one posted by an older version", async () => {
    registerNotifications();
    await notifyEvent(m.origin, event);
    const notification = m.display.mock.calls[0][0];
    const press = (id: string) => m.bg({ type: 2, detail: { notification, pressAction: { id } } });
    await press("deny");
    expect(m.deny).toHaveBeenCalledExactlyOnceWith(notification.data);
    expect(m.cancel).toHaveBeenCalledExactlyOnceWith(notification.id);
    m.display.mockClear();
    await press("once");
    expect(m.deny).toHaveBeenCalledTimes(1);
    expect(m.cancel).toHaveBeenCalledTimes(1);
    const notice = m.display.mock.calls[0][0];
    expect(notice).toMatchObject({
      id: notification.id,
      title: "Could not respond to approval",
      body: "Open the chat to check the request.",
    });
    await m.bg({ type: 1, detail: { notification: notice } });
    expect(m.openSession).toHaveBeenLastCalledWith("s", expect.anything());
    // The notice goes away with the request.
    await reconcileSnapshot(m.origin, "s", { prompts: [] });
    expect(m.cancel).toHaveBeenLastCalledWith(notification.id);
    m.cancel.mockClear();
    m.display.mockClear();
    await press("always");
    expect(m.deny).toHaveBeenCalledTimes(1);
    expect(m.display).not.toHaveBeenCalled();
  });
  it("says that a Deny came too late, and keeps that when the request settles", async () => {
    registerNotifications();
    await notifyEvent(m.origin, event);
    const notification = m.display.mock.calls[0][0];
    m.display.mockClear();
    m.deny.mockResolvedValueOnce("settled");
    await m.bg({ type: 2, detail: { notification, pressAction: { id: "deny" } } });
    expect(m.cancel).toHaveBeenCalledExactlyOnceWith(notification.id);
    const notice = m.display.mock.calls[0][0];
    expect(notice).toMatchObject({
      title: "Nothing to deny",
      data: { url: "hermesmobile://session/s", origin: m.origin },
      android: { channelId: "hermes-events" },
    });
    await reconcileSnapshot(m.origin, "s", { prompts: [] });
    await notifyEvent(m.origin, {
      type: "approval.settled",
      session_id: "s",
      payload: { prompt_id: "p" },
    });
    expect([...m.shown.keys()]).toEqual([notice.id]);
    await m.bg({ type: 1, detail: { notification: notice } });
    expect(m.openSession).toHaveBeenLastCalledWith("s", expect.anything());
  });
  it("previews the final reply, replaces only that session alert, and keeps routing", async () => {
    m.state.sessions = [{ id: "s", title: "PC upgrade" }];
    const complete = {
      ...event,
      type: "message.complete",
      payload: { status: "complete", text: "**Try a faster SSD.**" },
    };
    await notifyEvent(m.origin, complete);
    const first = m.display.mock.calls[0][0];
    expect(first.title).toBe("PC upgrade · Reply ready");
    expect(first.body).toBe("Try a faster SSD.");
    expect(first.android.style.text).toBe("Try a faster SSD.");
    expect(first.android.visibility).toBe(0);
    expect(first.data).toMatchObject({
      origin: m.origin,
      session: "s",
      url: "hermesmobile://session/s",
    });
    await notifyEvent(m.origin, { ...complete, seq: 2 });
    expect(m.display.mock.calls[1][0].id).toBe(first.id);
    await notifyEvent(m.origin, { ...complete, session_id: "other", seq: 3 });
    expect(m.display.mock.calls[2][0].id).not.toBe(first.id);
  });
  describe("password, secret and code requests", () => {
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
    const request = (id: number, session_id: unknown = "s") => ({
      id,
      method: "sudo" as const,
      params: { session_id, command: "rm -r /srv", env_var: "DEPLOY_KEY", site: "bank.test" },
    });
    const appState = async (state: string) => {
      (AppState as any).currentState = state;
      for (const listener of m.appListeners) listener(state);
      await settled();
    };
    beforeEach(() => {
      m.appListeners.clear();
      (AppState as any).currentState = "background";
      m.state.sessions = [{ id: "s", title: "Server <update>" }];
      return () => {
        (AppState as any).currentState = "active";
      };
    });

    it("alerts once with the chat only, and clears when the request ends", async () => {
      const clear = alertSecureRequest(m.origin, request(1));
      await settled();
      expect(m.display).toHaveBeenCalledTimes(1);
      const alert = m.display.mock.calls[0][0];
      expect(alert).toMatchObject({
        title: "Server &lt;update&gt; · Input needed",
        data: { url: "hermesmobile://session/s", origin: m.origin },
        android: { channelId: "hermes-urgent", visibility: 0 },
      });
      expect(alert.android.actions).toBeUndefined();
      expect(JSON.stringify(alert)).not.toMatch(/rm -r|DEPLOY_KEY|bank|sudo/);
      clear();
      await settled();
      expect(m.shown.size).toBe(0);
      expect(m.display).toHaveBeenCalledTimes(1);
    });

    it("alerts once if the owner leaves before answering", async () => {
      (AppState as any).currentState = "active";
      const clear = alertSecureRequest(m.origin, request(1));
      const other = alertSecureRequest(m.origin, request(2));
      other();
      await appState("active");
      expect(m.display).not.toHaveBeenCalled();
      await appState("background");
      expect([...m.shown.keys()]).toEqual(["secure:1"]);
      await appState("active");
      await appState("background");
      expect(m.display).toHaveBeenCalledTimes(1);
      clear();
      await appState("active");
      await appState("background");
      expect(m.shown.size).toBe(0);
      expect(m.display).toHaveBeenCalledTimes(1);
      expect(m.appListeners.size).toBe(0);
    });

    it("tries again when Android refused to show the alert", async () => {
      m.failDisplay = true;
      const clear = alertSecureRequest(m.origin, request(1));
      await settled();
      expect(m.shown.size).toBe(0);
      m.failDisplay = false;
      await appState("background");
      expect([...m.shown.keys()]).toEqual(["secure:1"]);
      clear();
      await settled();
    });

    it("keeps one alert for each waiting request, whatever else happens in the chat", async () => {
      const first = alertSecureRequest(m.origin, request(1));
      const second = alertSecureRequest(m.origin, request(2));
      await reconcileSnapshot(m.origin, "s", { prompts: [] });
      expect([...m.shown.keys()]).toEqual(["secure:1", "secure:2"]);
      first();
      await settled();
      expect([...m.shown.keys()]).toEqual(["secure:2"]);
      second();
      await settled();
      expect(m.shown.size).toBe(0);
    });

    it("stays quiet when the app is open, the request has ended or the gateway changed", async () => {
      (AppState as any).currentState = "active";
      alertSecureRequest(m.origin, request(1));
      await settled();
      (AppState as any).currentState = "background";
      alertSecureRequest("https://other.test", request(2));
      alertSecureRequest(m.origin, request(3))();
      await settled();
      // The request can also end while Android creates the channels.
      let release!: () => void;
      m.gate = new Promise((resolve) => (release = resolve));
      const clear = alertSecureRequest(m.origin, request(4));
      await settled();
      clear();
      release();
      await settled();
      expect(m.display).not.toHaveBeenCalled();
    });

    it("opens the app for a request that names no chat", async () => {
      alertSecureRequest(m.origin, request(1, null));
      await settled();
      expect(m.display.mock.calls[0][0]).toMatchObject({
        title: "A chat that is not in your list · Input needed",
        data: {},
        android: { pressAction: { id: "default" } },
      });
    });

    it("removes alerts that an earlier app process left behind", async () => {
      m.shown.set("secure:7", { id: "secure:7" });
      m.shown.set("turn:x", { id: "turn:x" });
      registerNotifications();
      await settled();
      expect([...m.shown.keys()]).toEqual(["turn:x"]);
    });
  });

  it("does not display for the visible chat", async () => {
    m.state.activeSessionId = "s";
    await notifyEvent("https://example.test", event);
    expect(m.display).not.toHaveBeenCalled();
    expect(m.seen.size).toBe(2); // with and without the generation
  });
  it("filters stream events before a blocked native operation", async () => {
    let release!: () => void;
    m.gate = new Promise<void>((r) => {
      release = r;
    });
    const blocked = notifyEvent("https://example.test", event);
    await Promise.resolve();
    let finished = false;
    await notifyEvent("https://example.test", {
      type: "message.delta",
      payload: { text: "large" },
    }).then(() => {
      finished = true;
    });
    expect(finished).toBe(true);
    release();
    await blocked;
  });
  it("rechecks visibility and origin after native channel creation", async () => {
    let release!: () => void;
    m.gate = new Promise<void>((r) => {
      release = r;
    });
    const waiting = notifyEvent("https://example.test", event);
    await Promise.resolve();
    await Promise.resolve();
    m.state.activeSessionId = "s";
    release();
    await waiting;
    expect(m.display).not.toHaveBeenCalled();
    expect(m.seen.size).toBe(2);
    m.seen.clear();
    m.state.activeSessionId = null;
    m.gate = new Promise<void>((r) => {
      release = r;
    });
    const old = notifyEvent("https://example.test", event);
    await Promise.resolve();
    await Promise.resolve();
    m.origin = "https://new.test";
    release();
    await old;
    expect(m.display).not.toHaveBeenCalled();
    expect(m.seen.size).toBe(0);
  });
  it("creates the channels at the next alert when Android refused them", async () => {
    m.createChannels.mockRejectedValueOnce(Error("not ready"));
    await expect(notifyEvent(m.origin, event)).rejects.toThrow("not ready");
    expect(m.seen.size).toBe(0);
    await notifyEvent(m.origin, event);
    expect(m.createChannels).toHaveBeenCalledTimes(2);
    expect(m.display).toHaveBeenCalledOnce();
  });
  it("removes old entries from the ledger once in many alerts", async () => {
    const alerts = 70;
    for (let n = 0; n < alerts; n++)
      await notifyEvent(m.origin, { ...event, payload: { ...event.payload, prompt_id: `p${n}` } });
    expect(m.display).toHaveBeenCalledTimes(alerts);
    const saved = m.queries.filter((sql) => sql.startsWith("INSERT")).length;
    const pruned = m.queries.filter((sql) => sql.startsWith("DELETE FROM seen WHERE created"));
    expect(saved).toBeGreaterThanOrEqual(alerts);
    expect(pruned).toHaveLength(Math.ceil(saved / 64));
  });
  it("retries failed display and bounds the ledger after successful display", async () => {
    m.failDisplay = true;
    await expect(notifyEvent("https://example.test", event)).rejects.toThrow();
    expect(m.seen.size).toBe(0);
    m.failDisplay = false;
    await notifyEvent("https://example.test", event);
    expect(m.display).toHaveBeenCalledTimes(2);
    expect(m.seen.size).toBe(2);
    expect(m.queries.some((sql) => sql.includes("OFFSET 4096"))).toBe(true);
  });
  it("handles initial link and foreground routing failures", async () => {
    m.initialFail = true;
    m.openFail = true;
    const cleanup = setupNotifications();
    m.link({ url: "hermesmobile://session/s" });
    m.fg({
      type: 1,
      detail: {
        notification: { data: { url: "hermesmobile://session/s", origin: "https://example.test" } },
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    cleanup();
  });
  it("opens the chat that started the app, but not after an answer from its alert", async () => {
    await notifyEvent(m.origin, event);
    const notification = m.display.mock.calls[0][0];
    const start = async (id: string) => {
      vi.resetModules(); // Another start of the app.
      ({ setupNotifications } = await import("./notifications"));
      m.openSession.mockClear();
      m.initial = { notification, pressAction: { id } };
      setupNotifications()();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return m.openSession.mock.calls.length;
    };
    expect(await start("default")).toBe(1);
    expect(await start("review")).toBe(1);
    expect(await start("deny")).toBe(0);
    expect(await start("once")).toBe(0);
  });
  it("follows each tap once, though Android reports it twice and keeps it", async () => {
    const alert = (id: string, shown = "1") => ({
      id,
      data: { url: `hermesmobile://session/${id}`, origin: m.origin, shown },
    });
    const opened = () => m.openSession.mock.calls.map(([id]: any[]) => id);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const tap = (id: string) => m.bg({ type: 1, detail: { notification: alert(id) } });
    const screen = async () => {
      const close = setupNotifications();
      await settle();
      return close;
    };
    registerNotifications();
    // The tap starts the app. The event comes after the screen.
    m.initial = { notification: alert("first"), pressAction: { id: "default" } };
    (await screen())();
    await tap("first");
    expect(opened()).toEqual(["first"]);

    // The app runs. Android keeps this tap for the next screen of the same process.
    await tap("second");
    m.initial = { notification: alert("second"), pressAction: { id: "default" } };
    (await screen())();
    expect(opened()).toEqual(["first", "second"]);

    // A new alert of the same chat can be tapped again.
    await tap("second");
    expect(opened()).toEqual(["first", "second", "second"]);

    // An event that got lost while the screen started is not lost.
    m.initial = { notification: alert("third"), pressAction: { id: "default" } };
    (await screen())();
    expect(opened()).toEqual(["first", "second", "second", "third"]);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await tap("third");
    now.mockRestore();
    expect(opened()).toEqual(["first", "second", "second", "third", "third"]);

    // The next alert of that chat has the same ID. Here its event got lost.
    m.initial = { notification: alert("third", "2"), pressAction: { id: "default" } };
    (await screen())();
    expect(opened()).toHaveLength(6);
  });
  it("gives each showing of an alert its own mark", async () => {
    const event = { type: "message.complete", session_id: "s", payload: { status: "complete" } };
    const now = vi.spyOn(Date, "now");
    for (const [seq, at] of [
      [1, 5_000_000],
      [2, 5_000_900],
    ]) {
      now.mockReturnValue(at);
      await notifyEvent(m.origin, {
        ...event,
        seq,
        replay_epoch: "e",
        payload: { ...event.payload, turn_id: `t${seq}` },
      });
    }
    now.mockRestore();
    const [first, second] = m.display.mock.calls.map(([alert]: any[]) => alert);
    expect(second.id).toBe(first.id);
    expect([first.data.shown, second.data.shown]).toEqual(["5000000", "5000900"]);
  });
  it("registers headless callbacks early and starts only while activity is active", async () => {
    registerNotifications();
    expect(m.runner).toBeTypeOf("function");
    expect(m.bg).toBeTypeOf("function");
    m.mode = "always";
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.display).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "hermes-monitor",
        title: "Hermes · Connected",
        body: "Monitoring for approvals and updates",
      }),
    );
    expect(getMonitorStatus()).toBe("running");
    m.display.mockClear();
    // Unchanged pulse does not re-emit monitor notification
    m.change?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.display).not.toHaveBeenCalled();
    // Live running tool pulse updates with escaped HTML & onlyAlertOnce
    m.state.sessions = [{ id: "s1", title: "A & <B>" }];
    m.state.chats = {
      s1: {
        running: true,
        prompts: [],
        blocks: [{ type: "tool.start", payload: { name: "bash" } }],
      },
    };
    m.change?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.display).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "hermes-monitor",
        title: "Hermes · 1 running",
        body: "A &amp; &lt;B&gt; · running bash",
        android: expect.objectContaining({ onlyAlertOnce: true, channelId: "hermes-monitor" }),
      }),
    );
    m.display.mockClear();
    m.state.sessions = [];
    m.state.chats = {};
    m.state.connection = "reconnecting";
    m.failDisplay = true;
    m.change?.();
    await new Promise((r) => setTimeout(r, 0));
    m.failDisplay = false;
    m.change?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.display).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "hermes-monitor",
        title: "Hermes · Reconnecting…",
        body: "Reconnecting to Hermes",
      }),
    );
    let releaseStop!: () => void;
    m.stopGate = new Promise<void>((r) => {
      releaseStop = r;
    });
    m.mode = "off";
    m.change?.();
    await Promise.resolve();
    m.mode = "always";
    m.change?.();
    releaseStop();
    m.stopGate = null;
    await new Promise((r) => setTimeout(r, 0));
    expect(
      m.display.mock.calls.filter(([n]) => n.id === "hermes-monitor").length,
    ).toBeGreaterThanOrEqual(2);
    m.stop.mockClear();
    // Storage that cannot be read makes the mode look off. That is not the owner's choice.
    m.mode = "off";
    m.modeKnown = false;
    m.change?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.stop).not.toHaveBeenCalled();
    m.modeKnown = true;
    m.mode = "always";
    m.change?.();
    vi.useFakeTimers();
    m.mode = "whileturnruns";
    m.change?.();
    expect(getMonitorStatus()).toBe("finishing");
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    expect(m.stop).toHaveBeenCalledTimes(1);
    expect(getMonitorStatus()).toBe("waiting");
    m.display.mockClear();
    (AppState as any).currentState = "background";
    m.mode = "always";
    m.change?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.display).not.toHaveBeenCalled();
    m.checkNtfy.mockClear();
    m.appChange?.("background");
    expect(m.checkNtfy).not.toHaveBeenCalled();
    (AppState as any).currentState = "active";
    m.appChange?.("active");
    expect(m.checkNtfy).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.display).toHaveBeenCalledWith(expect.objectContaining({ id: "hermes-monitor" }));
    vi.useRealTimers();
    cleanup();
  });

  it("displays embedded ntfy messages, deduplicates seen/visible/live-gateway alerts, and cancels on message_clear", async () => {
    m.mode = "off";
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));
    expect(m.ntfyHandlers.onMessage).toBeTypeOf("function");
    expect(m.ntfyHandlers.onClear).toBeTypeOf("function");

    // Display urgent ntfy message with sequence_id and click deep link
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-1",
      title: "Hermes & <PC>",
      message: "Approval needed",
      priority: 4,
      click: "hermesmobile://session/desktop-s1",
      sequence_id: "seq-approval-1",
    });
    expect(m.display).toHaveBeenCalledTimes(1);
    expect(m.display.mock.calls[0][0]).toMatchObject({
      id: "ntfy-seq:seq-approval-1",
      title: "Hermes &amp; &lt;PC&gt;",
      body: "Approval needed",
      data: {
        url: "hermesmobile://session/desktop-s1",
        origin: "https://example.test",
        source: "ntfy",
      },
      android: {
        channelId: "hermes-urgent",
        pressAction: { id: "default" },
        visibility: 0,
      },
    });

    // Seen dedup suppresses replay of same ntfy id
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-1",
      title: "Hermes",
      message: "Replay",
      priority: 4,
      click: "hermesmobile://session/desktop-s1",
      sequence_id: "seq-approval-1",
    });
    expect(m.display).toHaveBeenCalledTimes(1);

    // message_clear cancels by sequence_id
    await m.ntfyHandlers.onClear?.("seq-approval-1");
    expect(m.cancel).toHaveBeenCalledWith("ntfy-seq:seq-approval-1");

    // Visible foreground session suppresses ntfy alert
    m.state.activeSessionId = "visible-s2";
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-2",
      title: "Hermes",
      message: "Reply ready",
      priority: 3,
      click: "hermesmobile://session/visible-s2",
    });
    expect(m.display).toHaveBeenCalledTimes(1);
    expect(m.seen.has("ntfy:ntfy-2")).toBe(true);
    m.state.activeSessionId = null;

    // Cross-path dedup: correlated ntfy frame for same (origin, session, prompt_id) is suppressed,
    // while legacy frame lacking strong per-event correlation ID is delivered rather than dropped.
    const crossSeq = createHash("sha256").update("s-cross\0p-cross").digest("hex").slice(0, 32);
    await notifyEvent(m.origin, {
      ...event,
      session_id: "s-cross",
      seq: 10,
      payload: { prompt_id: "p-cross", choices: ["once", "deny"] },
    });
    expect(m.display).toHaveBeenCalledTimes(2);
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-3-correlated",
      title: "Hermes",
      message: "Duplicate from PC hook",
      priority: 4,
      click: "hermesmobile://session/s-cross",
      sequence_id: crossSeq,
      tags: ["rotating_light", `hermes-event:req:${crossSeq}`],
    });
    expect(m.display).toHaveBeenCalledTimes(2);
    expect(m.seen.has("ntfy:ntfy-3-correlated")).toBe(true);

    // Legacy frame without correlation ID for the same session is delivered (mixed-version fallback)
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-3-legacy",
      title: "Hermes",
      message: "Legacy PC alert without correlation",
      priority: 4,
      click: "hermesmobile://session/s-cross",
    });
    expect(m.display).toHaveBeenCalledTimes(3);
    expect(m.seen.has("ntfy:ntfy-3-legacy")).toBe(true);

    // When gateway is not ready, ntfy alert for same session is delivered on normal channel (priority 3)
    m.state.connection = "reconnecting";
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-4",
      title: "Hermes",
      message: "Delivered while gateway disconnected",
      priority: 3,
      click: "hermesmobile://session/s-cross",
    });
    expect(m.display).toHaveBeenCalledTimes(4);
    expect(m.display.mock.calls[3][0]).toMatchObject({
      id: "ntfy:ntfy-4",
      android: { channelId: "hermes-events" },
    });

    cleanup();
  });

  it("AUD-602 probe: unrelated completion within 15s never suppresses a priority-4 input request", async () => {
    m.mode = "off";
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));

    // Gateway emits message.complete for session "s-probe" while connection is ready
    await notifyEvent(m.origin, {
      type: "message.complete",
      session_id: "s-probe",
      replay_epoch: "e1",
      seq: 1,
      payload: { status: "complete", text: "Turn done.", turn_id: "turn-probe-1" },
    });
    expect(m.display).toHaveBeenCalledTimes(1);

    // Immediately (< 15s), PC hook delivers an urgent priority-4 input request for the SAME session
    const reqSeq = createHash("sha256").update("s-probe\0req-probe-2").digest("hex").slice(0, 32);
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-probe-urgent",
      title: "Hermes",
      message: "Hermes needs your input",
      priority: 4,
      click: "hermesmobile://session/s-probe",
      sequence_id: reqSeq,
      tags: ["rotating_light", `hermes-event:req:${reqSeq}`],
    });
    expect(m.display).toHaveBeenCalledTimes(2);
    expect(m.display.mock.calls[1][0]).toMatchObject({
      id: `ntfy-seq:${reqSeq}`,
      android: { channelId: "hermes-urgent" },
    });

    cleanup();
  });

  it("deduplicates matching event IDs in both arrival orders and isolates concurrent sessions and origins", async () => {
    m.mode = "off";
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));

    // Order A: ntfy arrives FIRST, then gateway arrives for same (origin, session, prompt_id)
    const seqA = createHash("sha256").update("sess-order-a\0prompt-a").digest("hex").slice(0, 32);
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-order-a",
      title: "Hermes",
      message: "Hermes needs your input",
      priority: 4,
      click: "hermesmobile://session/sess-order-a",
      sequence_id: seqA,
      tags: ["rotating_light", `hermes-event:req:${seqA}`],
    });
    await notifyEvent(m.origin, {
      type: "approval.request",
      session_id: "sess-order-a",
      replay_epoch: "e1",
      seq: 1,
      execution_generation: 1,
      payload: { prompt_id: "prompt-a", choices: ["once", "deny"] },
    });
    expect(m.display).toHaveBeenCalledTimes(1);

    // Order B: gateway message.complete with turn_id arrives FIRST, then correlated ntfy frame arrives
    const turnHash = createHash("sha256")
      .update("sess-order-b\0turn\0turn-b-1")
      .digest("hex")
      .slice(0, 32);
    await notifyEvent(m.origin, {
      type: "message.complete",
      session_id: "sess-order-b",
      replay_epoch: "e1",
      seq: 2,
      payload: { status: "complete", text: "Finished", turn_id: "turn-b-1" },
    });
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-order-b",
      title: "Hermes",
      message: "Hermes turn finished",
      priority: 3,
      click: "hermesmobile://session/sess-order-b",
      sequence_id: `turn-${turnHash}`,
      tags: ["white_check_mark", `hermes-event:turn:${turnHash}`],
    });
    expect(m.display).toHaveBeenCalledTimes(2);

    // Concurrent session "sess-order-c" with the SAME prompt_id is NOT suppressed by "sess-order-a"
    const seqC = createHash("sha256").update("sess-order-c\0prompt-a").digest("hex").slice(0, 32);
    await m.ntfyHandlers.onMessage?.({
      event: "message",
      id: "ntfy-order-c",
      title: "Hermes",
      message: "Hermes needs your input",
      priority: 4,
      click: "hermesmobile://session/sess-order-c",
      sequence_id: seqC,
      tags: ["rotating_light", `hermes-event:req:${seqC}`],
    });
    expect(m.display).toHaveBeenCalledTimes(3);

    // Different gateway origin with identical (session, prompt_id) is NOT suppressed across origins
    m.origin = "https://other-gateway.test";
    await notifyEvent(m.origin, {
      type: "approval.request",
      session_id: "sess-order-a",
      replay_epoch: "e1",
      seq: 1,
      execution_generation: 1,
      payload: { prompt_id: "prompt-a", choices: ["once", "deny"] },
    });
    expect(m.display).toHaveBeenCalledTimes(4);

    // After its gateway was erased, nothing remembers that an event was announced.
    m.origin = "https://example.test";
    const again = {
      event: "message",
      title: "Hermes",
      message: "Hermes turn finished",
      priority: 3,
      click: "hermesmobile://session/sess-order-b",
      sequence_id: `turn-${turnHash}`,
      tags: ["white_check_mark", `hermes-event:turn:${turnHash}`],
    };
    await m.ntfyHandlers.onMessage?.({ ...again, id: "before" });
    expect(m.display).toHaveBeenCalledTimes(4);
    await eraseGatewayAlerts(m.origin);
    await m.ntfyHandlers.onMessage?.({ ...again, id: "after" });
    expect(m.display).toHaveBeenCalledTimes(5);

    cleanup();
  });

  it("shows one alert for a failed background task that the PC names by its session", async () => {
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));
    const failed = (child: string) => ({
      type: "subagent.complete",
      session_id: "parent",
      replay_epoch: "e1",
      seq: 1,
      payload: { subagent_id: `sa-${child}`, child_session_id: child, status: "failed" },
    });
    const fromPc = (child: string) => {
      const hash = createHash("sha256").update(`\0subagent\0${child}`).digest("hex").slice(0, 32);
      return {
        event: "message",
        id: `ntfy-${child}`,
        title: "Hermes",
        message: "Hermes background task failed",
        priority: 4,
        click: "hermesmobile://session/another-id-of-the-parent",
        sequence_id: `subagent-${hash}`,
        tags: ["warning", `hermes-event:subagent:${hash}`],
      };
    };
    await notifyEvent(m.origin, failed("child-1"));
    await m.ntfyHandlers.onMessage?.(fromPc("child-1"));
    expect(m.display).toHaveBeenCalledTimes(1);
    await m.ntfyHandlers.onMessage?.(fromPc("child-2"));
    await notifyEvent(m.origin, failed("child-2"));
    expect(m.display).toHaveBeenCalledTimes(2);
    cleanup();
  });

  it("discards delayed ntfy deliveries and blocks tap routing across gateway switch or subscription replacement", async () => {
    m.mode = "off";
    const cleanup = setupNotifications();
    await new Promise((r) => setTimeout(r, 0));

    // 1. Gateway switch while ntfy frame is blocked on channels()
    let release!: () => void;
    m.gate = new Promise<void>((r) => {
      release = r;
    });
    m.ntfyHandlers.onSubscriptionChange?.(1);
    const pendingOriginSwitch = m.ntfyHandlers.onMessage?.(
      {
        event: "message",
        id: "ntfy-stale-origin",
        title: "Hermes",
        message: "Old origin alert",
        priority: 4,
        click: "hermesmobile://session/old-sess",
      },
      { subscriptionGeneration: 1 },
    );
    await Promise.resolve();
    await Promise.resolve();
    m.origin = "https://switched.test";
    release();
    await pendingOriginSwitch;
    expect(m.display).not.toHaveBeenCalled();
    expect(m.seen.has("ntfy:ntfy-stale-origin")).toBe(false);

    // 2. Subscription replacement while ntfy frame is blocked on channels()
    m.gate = new Promise<void>((r) => {
      release = r;
    });
    const pendingSubReplace = m.ntfyHandlers.onMessage?.(
      {
        event: "message",
        id: "ntfy-stale-sub",
        title: "Hermes",
        message: "Old subscription alert",
        priority: 4,
        click: "hermesmobile://session/sub-sess",
        sequence_id: "seq-stale-sub",
      },
      { subscriptionGeneration: 1 },
    );
    await Promise.resolve();
    await Promise.resolve();
    m.ntfyHandlers.onSubscriptionChange?.(2);
    release();
    await pendingSubReplace;
    expect(m.display).not.toHaveBeenCalled();
    expect(m.seen.has("ntfy:ntfy-stale-sub")).toBe(false);

    // Delayed clear from replaced subscription is also discarded
    await m.ntfyHandlers.onClear?.("seq-stale-sub", { subscriptionGeneration: 1 });
    expect(m.cancel).not.toHaveBeenCalled();

    // 3. Notification tap routing blocks stale origin & replaced subscriptionGeneration, allows current
    m.gate = null;
    await m.ntfyHandlers.onMessage?.(
      {
        event: "message",
        id: "ntfy-current",
        title: "Hermes",
        message: "Current alert",
        priority: 4,
        click: "hermesmobile://session/cur-sess",
      },
      { subscriptionGeneration: 2 },
    );
    expect(m.display).toHaveBeenCalledTimes(1);
    const shownData = m.display.mock.calls[0][0].data;
    expect(shownData).toMatchObject({
      origin: "https://switched.test",
      source: "ntfy",
      subscriptionGeneration: 2,
    });

    // Tapping a notification from an old origin or unoriginated legacy ntfy alert must NOT open on new origin
    m.fg({
      type: 1,
      detail: {
        notification: {
          data: { url: "hermesmobile://session/old-sess", origin: "", source: "ntfy" },
        },
      },
    });
    m.fg({
      type: 1,
      detail: {
        notification: {
          data: {
            url: "hermesmobile://session/old-sess",
            origin: "https://switched.test",
            source: "ntfy",
            subscriptionGeneration: 1,
          },
        },
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(m.openSession).not.toHaveBeenCalled();

    // Tapping matching current notification routes cleanly
    m.fg({
      type: 1,
      detail: {
        notification: { data: shownData },
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(m.openSession).toHaveBeenCalledWith("cur-sess", expect.any(Object));

    cleanup();
  });
});

describe("approvals in chats without live events", () => {
  const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60 * 1000);
  const request = { kind: "approval", prompt_id: "p" };
  const found = (approvals: object[], running = ["s"]) => ({
    running,
    answers: [{ sessionId: "s", title: "Backup", approvals }],
  });
  let cleanup = () => {};
  const go = (state: string) => {
    (AppState as any).currentState = state;
    for (const listener of [...m.appListeners]) listener(state);
  };
  beforeEach(async () => {
    m.state.connection = "ready";
    vi.useFakeTimers();
    m.mode = "off";
    m.watching.clear();
    m.findUnwatched.mockReset();
    m.findUnwatched.mockResolvedValue(found([request]));
    go("active");
    cleanup = setupNotifications();
    await vi.advanceTimersByTimeAsync(0);
    m.display.mockClear();
  });
  afterEach(async () => {
    m.state.connection = "offline";
    m.change?.();
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    cleanup();
  });

  it("alerts within the interval, once, and offers only Review", async () => {
    await minutes(2);
    expect(m.display).toHaveBeenCalledOnce();
    const shown = m.display.mock.calls[0][0];
    expect(shown.title).toBe("Backup · Approval needed");
    expect(shown.android.actions.map((action: any) => action.title)).toEqual(["Review"]);
    expect(shown.data).toMatchObject({ url: "hermesmobile://session/s", prompt: "p" });
    await minutes(10);
    // The chat is opened, so live events and snapshots report the same request.
    await notifyEvent(m.origin, event);
    await reconcileSnapshot(m.origin, "s", {
      execution_generation: 2,
      prompts: [event.payload],
    });
    expect(m.display).toHaveBeenCalledOnce();
    expect(m.shown.size).toBe(1);
  });

  it("still alerts when a gateway uses a request ID again in a later turn", async () => {
    await notifyEvent(m.origin, event);
    await notifyEvent(m.origin, { ...event, seq: 2, execution_generation: 3 });
    expect(m.display).toHaveBeenCalledTimes(2);
  });

  it("does not repeat an alert that a live event or ntfy already gave", async () => {
    m.findUnwatched.mockResolvedValue(found([]));
    await notifyEvent(m.origin, event);
    expect(m.display).toHaveBeenCalledOnce();
    m.findUnwatched.mockResolvedValue(found([request, { ...request, prompt_id: "q" }]));
    const digest = createHash("sha256").update("s\0q").digest("hex").slice(0, 32);
    await m.ntfyHandlers.onMessage?.({
      id: "n1",
      event: "message",
      sequence_id: digest,
      title: "Hermes",
      message: "Hermes needs your input",
      click: "hermesmobile://session/s",
      priority: 4,
      tags: [`hermes-event:req:${digest}`],
    });
    expect(m.display).toHaveBeenCalledTimes(2);
    await minutes(5);
    expect(m.findUnwatched.mock.calls.length).toBeGreaterThan(1);
    expect(m.display).toHaveBeenCalledTimes(2);
  });

  it("asks once per interval however often the state changes, and never twice at a time", async () => {
    let answer!: () => void;
    m.findUnwatched.mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve(found([])))),
    );
    for (let i = 0; i < 60; i++) {
      m.change?.();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    await minutes(10);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    answer();
    await minutes(2);
    expect(m.findUnwatched).toHaveBeenCalledTimes(2);
    answer();
  });

  it("checks in the background only while the monitor runs", async () => {
    go("background");
    await minutes(10);
    expect(m.findUnwatched).not.toHaveBeenCalled();
    m.mode = "always";
    go("active");
    await vi.advanceTimersByTimeAsync(0);
    expect(getMonitorStatus()).toBe("running");
    go("background");
    await minutes(2);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    m.mode = "off";
    m.change?.();
    await minutes(10);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    m.state.connection = "reconnecting";
    go("active");
    await minutes(10);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
  });

  it("clears an alert when its request is settled, not when the question was not answered", async () => {
    await minutes(2);
    expect(m.shown.size).toBe(1);
    const [id] = m.shown.keys();
    // The request for this chat failed, or its turn comes in a later check.
    m.findUnwatched.mockResolvedValue({ running: ["s"], answers: [] });
    await minutes(2);
    // The chat now sends live events, so its snapshot decides.
    m.findUnwatched.mockResolvedValue({ running: [], answers: [] });
    m.watching.add("s");
    await minutes(2);
    m.findUnwatched.mockResolvedValue(null);
    await minutes(2);
    expect(m.shown.has(id)).toBe(true);
    m.watching.clear();
    m.findUnwatched.mockResolvedValue(found([]));
    await minutes(2);
    expect(m.shown.size).toBe(0);
  });

  it("clears the alert of a chat that has finished, and leaves other alerts alone", async () => {
    await notifyEvent(m.origin, { ...event, session_id: "live" });
    await minutes(2);
    expect(m.shown.size).toBe(2);
    m.findUnwatched.mockResolvedValue({ running: [], answers: [] });
    await minutes(2);
    expect([...m.shown.values()].map((shown) => shown.data.session)).toEqual(["live"]);
  });

  it("leaves a chat that was opened during the check to its live events", async () => {
    m.findUnwatched.mockImplementation(async () => {
      m.watching.add("s");
      return found([request]);
    });
    await minutes(2);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    expect(m.display).not.toHaveBeenCalled();
  });

  it("drops an answer from the previous gateway", async () => {
    m.findUnwatched.mockImplementation(async () => {
      m.origin = "https://other.test";
      return found([request]);
    });
    await minutes(2);
    expect(m.findUnwatched).toHaveBeenCalledOnce();
    expect(m.display).not.toHaveBeenCalled();
  });
});

it("stops the monitor when the gateway is disconnected, and starts it with the next one", async () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  m.mode = "always";
  const cleanup = setupNotifications();
  await settle();
  expect(getMonitorStatus()).toBe("running");
  m.stop.mockClear();
  try {
    m.state.credentialsConfigured = false;
    m.change?.();
    m.change?.();
    await settle();
    expect(m.stop).toHaveBeenCalledTimes(1);
    expect(getMonitorStatus()).toBe("setup");
    m.state.credentialsConfigured = true;
    m.change?.();
    await settle();
    expect(getMonitorStatus()).toBe("running");
  } finally {
    m.state.credentialsConfigured = true;
    m.mode = "off";
    m.change?.();
    await settle();
    cleanup();
  }
});
