import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  onopen: ((ev: any) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  onclose: ((ev: any) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  close() {
    this.closed = true;
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  emitClose() {
    this.onclose?.({});
  }

  emitError() {
    this.onerror?.({});
  }
}

const mocks = vi.hoisted(() => ({
  secure: new Map<string, string>(),
  meta: new Map<string, string>(),
  failedFrames: new Map<
    string,
    {
      frame_id: string;
      attempts: number;
      dead_letter: number;
      last_error: string;
      updated_at: number;
      rowid: number;
    }
  >(),
  nextRowId: 1,
  netListener: null as null | ((state: { isConnected: boolean | null }) => void),
  vpnState: null as boolean | null,
  vpnListener: null as null | ((event: { active: boolean | null; routeChanged?: boolean }) => void),
  sqliteFail: false,
  sqliteWriteFail: false,
}));

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => mocks.secure.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    mocks.secure.set(key, value);
  }),
  deleteItemAsync: vi.fn(async (key: string) => {
    mocks.secure.delete(key);
  }),
}));

vi.mock("expo-sqlite", () => ({
  openDatabaseSync: () => {
    if (mocks.sqliteFail) throw new Error("sqlite unavailable");
    return {
      execSync: () => {
        if (mocks.sqliteFail) throw new Error("sqlite unavailable");
      },
      getFirstSync: (sql: string, key: string) => {
        if (mocks.sqliteFail) throw new Error("sqlite unavailable");
        if (sql.includes("FROM ntfy_failed_frames")) {
          return mocks.failedFrames.get(key) ?? null;
        }
        const value = mocks.meta.get(key);
        return value !== undefined ? { value } : null;
      },
      runSync: (sql: string, ...args: any[]) => {
        if (mocks.sqliteFail || mocks.sqliteWriteFail) {
          throw new Error("sqlite write failed");
        }
        if (sql.includes("INTO meta")) {
          const [key, value] = args;
          if (value !== undefined) mocks.meta.set(String(key), String(value));
          return;
        }
        if (sql.includes("FROM meta")) {
          mocks.meta.delete(String(args[0]));
          return;
        }
        if (sql.includes("INTO ntfy_failed_frames")) {
          const [frameId, attempts, deadLetter, lastError, updatedAt] = args;
          mocks.failedFrames.set(String(frameId), {
            frame_id: String(frameId),
            attempts: Number(attempts),
            dead_letter: Number(deadLetter),
            last_error: String(lastError),
            updated_at: Number(updatedAt),
            rowid: mocks.nextRowId++,
          });
          return;
        }
        if (sql.includes("DELETE FROM ntfy_failed_frames WHERE frame_id = ?")) {
          mocks.failedFrames.delete(String(args[0]));
          return;
        }
        if (sql.includes("ORDER BY updated_at DESC, rowid DESC LIMIT ?")) {
          const limit = Number(args[0]);
          const ordered = Array.from(mocks.failedFrames.values()).sort(
            (a, b) => b.updated_at - a.updated_at || b.rowid - a.rowid,
          );
          const keep = new Set(ordered.slice(0, limit).map((row) => row.frame_id));
          for (const key of Array.from(mocks.failedFrames.keys())) {
            if (!keep.has(key)) mocks.failedFrames.delete(key);
          }
          return;
        }
        if (sql.trim() === "DELETE FROM ntfy_failed_frames") {
          mocks.failedFrames.clear();
        }
      },
    };
  },
}));

vi.mock("./state/vpnStatus", () => ({
  vpnStatus: {
    getVpnState: async () => mocks.vpnState,
    addListener: (_name: string, listener: NonNullable<typeof mocks.vpnListener>) => {
      mocks.vpnListener = listener;
      return { remove: () => {} };
    },
  },
}));

vi.mock("@react-native-community/netinfo", () => ({
  default: {
    addEventListener: vi.fn((cb: (state: { isConnected: boolean | null }) => void) => {
      mocks.netListener = cb;
      return () => {
        mocks.netListener = null;
      };
    }),
  },
}));

const originalWebSocket = globalThis.WebSocket;

beforeEach(() => {
  vi.resetModules();
  mocks.secure.clear();
  mocks.meta.clear();
  mocks.failedFrames.clear();
  mocks.nextRowId = 1;
  mocks.netListener = null;
  mocks.vpnListener = null;
  mocks.vpnState = null;
  mocks.sqliteFail = false;
  mocks.sqliteWriteFail = false;
  MockWebSocket.instances = [];
  (globalThis as any).WebSocket = MockWebSocket;
});

afterEach(() => {
  vi.useRealTimers();
  (globalThis as any).WebSocket = originalWebSocket;
});

describe("ntfyClient", () => {
  it("loads unconfigured state when SecureStore is empty", async () => {
    const client = await import("./ntfyClient");
    await client.initializeNtfy();
    expect(client.getNtfyState()).toEqual({
      loaded: true,
      configured: false,
      hostLabel: null,
      status: "unconfigured",
      errorMessage: null,
      changedAt: null,
      failingSince: null,
    });
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it("connects live-only on first connect, persists last_ntfy_id, and reconnects with since=", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net:9121/topic_abc");
    const client = await import("./ntfyClient");

    const onMessage = vi.fn();
    const onClear = vi.fn();
    client.setNtfyHandlers({ onMessage, onClear });
    client.setNtfyActive(true);
    await client.initializeNtfy();

    expect(MockWebSocket.instances).toHaveLength(1);
    const firstSocket = MockWebSocket.instances[0];
    expect(firstSocket.url).toBe("wss://pc.tailnet.ts.net:9121/topic_abc/ws");
    expect(client.getNtfyState().status).toBe("connecting");

    firstSocket.emitMessage({ event: "open" });
    expect(client.getNtfyState()).toEqual({
      loaded: true,
      configured: true,
      hostLabel: "pc.tailnet.ts.net:9121",
      status: "connected",
      errorMessage: null,
      changedAt: expect.any(Number),
      failingSince: null,
    });

    firstSocket.emitMessage({
      event: "message",
      id: "msg-100",
      title: "Hermes",
      message: "Turn finished",
      priority: 3,
      click: "hermesmobile://session/s1",
      sequence_id: "seq-1",
    });
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(mocks.meta.get("last_ntfy_id")).toBe("msg-100");

    firstSocket.emitMessage({ event: "message_clear", sequence_id: "seq-1" });
    expect(onClear).toHaveBeenCalledWith("seq-1");

    // Socket closes -> reconnecting with backoff -> reconnects with ?since=msg-100
    firstSocket.emitClose();
    expect(client.getNtfyState().status).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(3_000);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[1].url).toBe(
      "wss://pc.tailnet.ts.net:9121/topic_abc/ws?since=msg-100",
    );
  });

  it("triggers immediate reconnect when NetInfo reports isConnected while reconnecting", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_net");
    const client = await import("./ntfyClient");
    client.setNtfyActive(true);
    await client.initializeNtfy();

    MockWebSocket.instances[0].emitError();
    expect(client.getNtfyState().status).toBe("reconnecting");
    expect(MockWebSocket.instances).toHaveLength(1);

    mocks.netListener?.({ isConnected: true });
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(client.getNtfyState().status).toBe("connecting");
  });

  it("leaves a healthy connection alone however long it stays quiet", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    client.setNtfyActive(true);
    await client.initializeNtfy();
    // On this endpoint ntfy sends one "open" message and then only ping frames,
    // which never reach JavaScript.
    MockWebSocket.instances[0].emitMessage({ event: "open", time: 1_000 });
    const connectedAt = Date.now();
    await vi.advanceTimersByTimeAsync(3_600_000);
    client.checkNtfyConnection();
    mocks.netListener?.({ isConnected: true });
    mocks.vpnListener?.({ active: true });
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(client.getNtfyState()).toMatchObject({ status: "connected", changedAt: connectedAt });
  });

  it("replaces a connection that the native ping failed and receives the missed alert once", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    const onMessage = vi.fn();
    client.setNtfyHandlers({ onMessage });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    MockWebSocket.instances[0].emitMessage({ event: "open", time: 1_000 });

    await vi.advanceTimersByTimeAsync(600_000);
    MockWebSocket.instances[0].emitError();
    const lostAt = Date.now();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.getNtfyState()).toMatchObject({ status: "reconnecting", changedAt: lostAt });
    expect(MockWebSocket.instances).toHaveLength(2);
    const second = MockWebSocket.instances[1];
    // No alert has arrived yet, so there is no ID to resume from.
    expect(second.url).toBe("wss://pc.tailnet.ts.net/topic_1/ws?since=1000");
    second.emitMessage({ event: "open", time: 1_605 });
    second.emitMessage({ event: "message", id: "missed", message: "Reply ready", priority: 3 });
    expect(onMessage).toHaveBeenCalledTimes(1);

    second.emitClose();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(MockWebSocket.instances[2].url).toBe("wss://pc.tailnet.ts.net/topic_1/ws?since=missed");
  });

  it("asks again for alerts that a connection lost before delivering them", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    client.setNtfyHandlers({ onMessage: () => Promise.reject(new Error("display failed")) });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    const since = async () => {
      MockWebSocket.instances.at(-1)!.emitClose();
      await vi.advanceTimersByTimeAsync(5_000);
      return new URL(MockWebSocket.instances.at(-1)!.url).searchParams.get("since");
    };
    MockWebSocket.instances[0].emitMessage({ event: "open", time: 1_000 });
    expect(await since()).toBe("1000");
    // Missed alerts come after "open", so its later time must not replace the older one.
    MockWebSocket.instances[1].emitMessage({ event: "open", time: 2_000 });
    expect(await since()).toBe("1000");
    // Nor may an alert that could not be shown be skipped.
    MockWebSocket.instances[2].emitMessage({ event: "message", id: "a", message: "x" });
    await vi.advanceTimersByTimeAsync(0);
    expect(await since()).toBe("1000");
  });

  it("replaces a connection attempt that never opens", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    client.setNtfyActive(true);
    await client.initializeNtfy();
    await vi.advanceTimersByTimeAsync(33_000);
    expect(MockWebSocket.instances[0].closed).toBe(true);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("retries at once when the app, network or VPN comes back", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    // Tailscale was off before this listener started, so only the snapshot says so.
    mocks.vpnState = false;
    const client = await import("./ntfyClient");
    client.setNtfyActive(true);
    await client.initializeNtfy();
    const sockets = () => MockWebSocket.instances.length;
    const open = () => MockWebSocket.instances.at(-1)!.emitMessage({ event: "open" });
    const lose = () => MockWebSocket.instances.at(-1)!.emitClose();

    mocks.vpnListener?.({ active: true });
    expect(sockets()).toBe(2);
    for (const comesBack of [
      () => client.checkNtfyConnection(),
      () => mocks.netListener?.({ isConnected: true }),
      () => mocks.vpnListener?.({ active: true }),
    ]) {
      open();
      const before = sockets();
      comesBack();
      expect(sockets()).toBe(before);
      lose();
      mocks.netListener?.({ isConnected: false });
      mocks.vpnListener?.({ active: null });
      expect(sockets()).toBe(before);
      comesBack();
      expect(sockets()).toBe(before + 1);
    }

    // The open socket belongs to the earlier VPN.
    open();
    const before = sockets();
    mocks.vpnListener?.({ active: false });
    expect(sockets()).toBe(before);
    mocks.vpnListener?.({ active: true });
    expect(sockets()).toBe(before + 1);
    open();
    mocks.vpnListener?.({ active: true, routeChanged: true });
    expect(sockets()).toBe(before + 2);

    client.setNtfyActive(false);
    client.checkNtfyConnection();
    mocks.vpnListener?.({ active: true, routeChanged: true });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sockets()).toBe(before + 2);
  });

  it("tells since when it tries without success, also across a pause", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    const latest = () => MockWebSocket.instances.at(-1)!;
    const since = () => client.getNtfyState().failingSince;
    await client.initializeNtfy();
    expect(since()).toBeNull();
    client.setNtfyActive(true);
    const start = Date.now();
    latest().emitClose();
    await vi.advanceTimersByTimeAsync(60_000);
    client.retryNtfyNow();
    expect(since()).toBe(start);
    client.setNtfyActive(false);
    await vi.advanceTimersByTimeAsync(60_000);
    client.setNtfyActive(true);
    expect(since()).toBe(start);
    latest().emitMessage({ event: "open", time: 1_000 });
    expect(since()).toBeNull();
    client.setNtfyActive(false);
    expect(since()).toBeNull();
    client.setNtfyActive(true);
    latest().emitClose();
    expect(since()).toBe(Date.now());
    await vi.advanceTimersByTimeAsync(60_000);
    await client.saveNtfySubscription("https://new.tailnet.ts.net/topic_2");
    expect(since()).toBe(Date.now());
  });

  it("reports when alerts stopped, and starts again for a new subscription", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    const latest = () => MockWebSocket.instances.at(-1)!;
    client.setNtfyActive(true);
    await client.initializeNtfy();
    expect(client.getNtfyState().changedAt).toBeNull();
    latest().emitMessage({ event: "open", time: 1_000 });

    // The app goes to the background without the monitor, and opens an hour later.
    await vi.advanceTimersByTimeAsync(60_000);
    client.setNtfyActive(false);
    const pausedAt = Date.now();
    await vi.advanceTimersByTimeAsync(3_600_000);
    client.setNtfyActive(true);
    expect(client.getNtfyState()).toMatchObject({ status: "connecting", changedAt: pausedAt });

    // Failed and repeated attempts do not move the time.
    latest().emitClose();
    await vi.advanceTimersByTimeAsync(5_000);
    client.retryNtfyNow();
    expect(client.getNtfyState().changedAt).toBe(pausedAt);
    expect(latest().url).toContain("?since=1000");
    latest().emitMessage({ event: "open", time: 4_700 });
    expect(client.getNtfyState()).toMatchObject({ status: "connected", changedAt: Date.now() });

    // Another server has its own clock and its own connection time.
    await client.saveNtfySubscription("https://new.tailnet.ts.net/topic_2");
    expect(client.getNtfyState()).toMatchObject({ status: "connecting", changedAt: null });
    expect(latest().url).toBe("wss://new.tailnet.ts.net/topic_2/ws");
    latest().emitMessage({ event: "open", time: 9_000 });
    latest().emitClose();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(latest().url).toContain("?since=9000");

    await client.clearNtfySubscription();
    await client.saveNtfySubscription("https://pc.tailnet.ts.net/topic_1");
    expect(latest().url).toBe("wss://pc.tailnet.ts.net/topic_1/ws");
    expect(client.getNtfyState().changedAt).toBeNull();
  });

  it("atomically replaces subscription only after validation and clears cursor on replace/disconnect", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://old.tailnet.ts.net/old_topic");
    mocks.meta.set("last_ntfy_id", "old-msg-1");
    const client = await import("./ntfyClient");
    client.setNtfyActive(true);
    await client.initializeNtfy();

    const oldSocket = MockWebSocket.instances[0];
    oldSocket.emitMessage({ event: "open" });
    expect(client.getNtfyState().status).toBe("connected");

    // Invalid replacement leaves existing SecureStore & socket untouched
    await expect(client.saveNtfySubscription("https://ntfy.sh/public")).rejects.toThrow();
    expect(mocks.secure.get("hermes_ntfy_subscription_v1")).toBe(
      "https://old.tailnet.ts.net/old_topic",
    );
    expect(oldSocket.closed).toBe(false);
    expect(client.getNtfyState().status).toBe("connected");

    // Valid replacement updates SecureStore, clears cursor, closes old socket, opens new live-only socket
    await client.saveNtfySubscription("ntfy://new.tailnet.ts.net:9121/new_topic");
    expect(oldSocket.closed).toBe(true);
    expect(mocks.secure.get("hermes_ntfy_subscription_v1")).toBe(
      "https://new.tailnet.ts.net:9121/new_topic",
    );
    expect(mocks.meta.has("last_ntfy_id")).toBe(false);
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(MockWebSocket.instances[1].url).toBe("wss://new.tailnet.ts.net:9121/new_topic/ws");

    // Disconnect clears SecureStore, closes socket, resets state
    await client.clearNtfySubscription();
    expect(MockWebSocket.instances[1].closed).toBe(true);
    expect(mocks.secure.has("hermes_ntfy_subscription_v1")).toBe(false);
    expect(client.getNtfyState()).toEqual({
      loaded: true,
      configured: false,
      hostLabel: null,
      status: "unconfigured",
      errorMessage: null,
      changedAt: null,
      failingSince: null,
    });
  });

  it("pauses socket when inactive and resumes when active again", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_1");
    const client = await import("./ntfyClient");
    await client.initializeNtfy();
    expect(MockWebSocket.instances).toHaveLength(0);

    client.setNtfyActive(true);
    expect(MockWebSocket.instances).toHaveLength(1);
    const first = MockWebSocket.instances[0];

    client.setNtfyActive(false);
    expect(first.closed).toBe(true);

    client.setNtfyActive(true);
    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it("does not double-increment backoff when onerror is immediately followed by onclose", async () => {
    vi.useFakeTimers();
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_err");
      const client = await import("./ntfyClient");
      client.setNtfyActive(true);
      await client.initializeNtfy();

      const first = MockWebSocket.instances[0];
      first.emitError();
      first.emitClose();
      expect(client.getNtfyState().status).toBe("reconnecting");

      // Attempt 0 with random=0.5 is 2000ms (attempt 1 would be 4000ms).
      await vi.advanceTimersByTimeAsync(2_100);
      expect(MockWebSocket.instances).toHaveLength(2);
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("ignores stale in-flight onMessage cursor writes after saveNtfySubscription replaces the socket", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://old.tailnet.ts.net/old_topic");
    const client = await import("./ntfyClient");

    const deferred = { resolve: () => {} };
    client.setNtfyHandlers({
      onMessage: () =>
        new Promise<void>((resolve) => {
          deferred.resolve = resolve;
        }),
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();

    const oldSocket = MockWebSocket.instances[0];
    oldSocket.emitMessage({ event: "open" });
    oldSocket.emitMessage({ event: "message", id: "stale-old-id", message: "old" });

    await client.saveNtfySubscription("ntfy://new.tailnet.ts.net/new_topic");
    deferred.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.meta.has("last_ntfy_id")).toBe(false);
    expect(MockWebSocket.instances[1].url).toBe("wss://new.tailnet.ts.net/new_topic/ws");
  });

  it("AUD-603 probe: keeps cursor before failed frame 1 when frame 2 succeeds, then recovers cleanly on replay", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_probe");
    mocks.meta.set("last_ntfy_id", "zero");
    const client = await import("./ntfyClient");

    const seen = new Set<string>();
    const displayed: string[] = [];
    let failOne = true;
    client.setNtfyHandlers({
      onMessage: async (frame) => {
        if (frame.id === "one" && failOne) {
          throw new Error("channel creation failed");
        }
        if (seen.has(frame.id)) return;
        seen.add(frame.id);
        displayed.push(frame.id);
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();

    const ws1 = MockWebSocket.instances[0];
    expect(ws1.url).toBe("wss://pc.tailnet.ts.net/topic_probe/ws?since=zero");
    ws1.emitMessage({ event: "open" });
    ws1.emitMessage({ event: "message", id: "one", message: "urgent 1", priority: 4 });
    ws1.emitMessage({ event: "message", id: "two", message: "update 2", priority: 3 });
    await vi.advanceTimersByTimeAsync(0);

    expect(displayed).toEqual(["two"]);
    // Cursor MUST NOT advance past "one" to "two"
    expect(mocks.meta.get("last_ntfy_id")).toBe("zero");
    expect(mocks.failedFrames.get("one")).toMatchObject({
      frame_id: "one",
      attempts: 1,
      dead_letter: 0,
    });

    // Reconnect replays from before "one" (not ?since=two)
    ws1.emitClose();
    await vi.advanceTimersByTimeAsync(3_000);
    const ws2 = MockWebSocket.instances[1];
    expect(ws2.url).toBe("wss://pc.tailnet.ts.net/topic_probe/ws?since=zero");
    expect(ws2.url).not.toContain("since=two");

    // On replay, "one" succeeds and "two" is suppressed without duplicating display
    failOne = false;
    ws2.emitMessage({ event: "open" });
    ws2.emitMessage({ event: "message", id: "one", message: "urgent 1", priority: 4 });
    ws2.emitMessage({ event: "message", id: "two", message: "update 2", priority: 3 });
    await vi.advanceTimersByTimeAsync(0);

    expect(displayed).toEqual(["two", "one"]);
    expect(mocks.meta.get("last_ntfy_id")).toBe("two");
    expect(mocks.failedFrames.has("one")).toBe(false);
  });

  it("holds cursor on initial live-only connection when first frame rejects and advances contiguous async frames in order", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_order");
    const client = await import("./ntfyClient");

    const resolvers = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
    client.setNtfyHandlers({
      onMessage: (frame) =>
        new Promise<void>((resolve, reject) => {
          resolvers.set(frame.id, { resolve, reject });
        }),
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();

    const ws1 = MockWebSocket.instances[0];
    expect(ws1.url).toBe("wss://pc.tailnet.ts.net/topic_order/ws");
    ws1.emitMessage({ event: "open" });
    ws1.emitMessage({ event: "message", id: "f1", message: "1" });
    ws1.emitMessage({ event: "message", id: "f2", message: "2" });

    // f2 settles before f1: cursor must still wait for f1
    resolvers.get("f2")?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.meta.has("last_ntfy_id")).toBe(false);

    // f1 rejects: cursor stays unset, f1 recorded for retry
    resolvers.get("f1")?.reject(new Error("boom"));
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.meta.has("last_ntfy_id")).toBe(false);
    expect(mocks.failedFrames.get("f1")?.attempts).toBe(1);

    // Reconnect does not send ?since=f2
    ws1.emitClose();
    client.retryNtfyNow();
    expect(MockWebSocket.instances[1].url).toBe("wss://pc.tailnet.ts.net/topic_order/ws");
  });

  it("persists bounded retry count across process restarts and dead-letters after max retries", async () => {
    vi.useFakeTimers();
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_dlq");
    mocks.meta.set("last_ntfy_id", "before");

    // Process run 1: attempt 1 fails
    let client = await import("./ntfyClient");
    const calls: string[] = [];
    client.setNtfyHandlers({
      onMessage: async (frame) => {
        calls.push(frame.id);
        if (frame.id === "poison") throw new Error("bad https://secret.ts.net/topic");
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    MockWebSocket.instances[0].emitMessage({ event: "open" });
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "poison", message: "bad" });
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "after", message: "ok" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.meta.get("last_ntfy_id")).toBe("before");
    expect(mocks.failedFrames.get("poison")).toMatchObject({
      attempts: 1,
      dead_letter: 0,
    });
    expect(mocks.failedFrames.get("poison")?.last_error).not.toContain("secret.ts.net");

    // Process restart 2: attempt 2 fails
    vi.resetModules();
    MockWebSocket.instances = [];
    client = await import("./ntfyClient");
    client.setNtfyHandlers({
      onMessage: async (frame) => {
        calls.push(frame.id);
        if (frame.id === "poison") throw new Error("still bad");
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    expect(MockWebSocket.instances[0].url).toBe(
      "wss://pc.tailnet.ts.net/topic_dlq/ws?since=before",
    );
    MockWebSocket.instances[0].emitMessage({ event: "open" });
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "poison", message: "bad" });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.meta.get("last_ntfy_id")).toBe("before");
    expect(mocks.failedFrames.get("poison")).toMatchObject({
      attempts: 2,
      dead_letter: 0,
    });

    // Process restart 3: attempt 3 hits retry budget -> dead-letters & unblocks contiguous cursor
    vi.resetModules();
    MockWebSocket.instances = [];
    client = await import("./ntfyClient");
    client.setNtfyHandlers({
      onMessage: async (frame) => {
        calls.push(frame.id);
        if (frame.id === "poison") throw new Error("fatal");
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    MockWebSocket.instances[0].emitMessage({ event: "open" });
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "poison", message: "bad" });
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "after", message: "ok" });
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.failedFrames.get("poison")).toMatchObject({
      attempts: 3,
      dead_letter: 1,
    });
    expect(mocks.meta.get("last_ntfy_id")).toBe("after");

    // Replaying an already dead-lettered frame skips re-invoking the handler
    const callsBeforeReplay = calls.length;
    MockWebSocket.instances[0].emitMessage({ event: "message", id: "poison", message: "bad" });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(callsBeforeReplay);
  });

  it("bounds ntfy_failed_frames table size and handles SQLite failures without advancing past failed frames", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://pc.tailnet.ts.net/topic_bound");
    const client = await import("./ntfyClient");
    client.setNtfyHandlers({
      onMessage: async () => {
        throw new Error("handler error");
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();
    const ws = MockWebSocket.instances[0];
    ws.emitMessage({ event: "open" });

    for (let i = 0; i < 140; i += 1) {
      ws.emitMessage({ event: "message", id: `fail-${i}`, message: "err" });
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.failedFrames.size).toBeLessThanOrEqual(128);

    // Now test SQLite write failure fallback
    vi.resetModules();
    MockWebSocket.instances = [];
    mocks.meta.clear();
    mocks.failedFrames.clear();
    mocks.sqliteFail = true;

    const fallbackClient = await import("./ntfyClient");
    let failFirst = true;
    fallbackClient.setNtfyHandlers({
      onMessage: async (frame) => {
        if (frame.id === "sql-1" && failFirst) throw new Error("fail");
      },
    });
    fallbackClient.setNtfyActive(true);
    await fallbackClient.initializeNtfy();

    const wsSql = MockWebSocket.instances[0];
    wsSql.emitMessage({ event: "open" });
    wsSql.emitMessage({ event: "message", id: "sql-0", message: "ok" });
    await Promise.resolve();
    wsSql.emitMessage({ event: "message", id: "sql-1", message: "fail" });
    wsSql.emitMessage({ event: "message", id: "sql-2", message: "ok" });
    await Promise.resolve();
    await Promise.resolve();

    // Even without SQLite, in-memory fallback preserves cursor at sql-0 (not sql-2)
    wsSql.emitClose();
    fallbackClient.retryNtfyNow();
    expect(MockWebSocket.instances[1].url).toBe(
      "wss://pc.tailnet.ts.net/topic_bound/ws?since=sql-0",
    );
  });

  it("ignores stale rejections/resolutions and clears failed frames when subscription is replaced while queued", async () => {
    mocks.secure.set("hermes_ntfy_subscription_v1", "https://old.tailnet.ts.net/old_topic");
    const client = await import("./ntfyClient");

    const deferred: { reject: (err: Error) => void } = { reject: () => {} };
    const subChanges: number[] = [];
    let callCount = 0;
    client.setNtfyHandlers({
      onSubscriptionChange: (gen) => subChanges.push(gen),
      onMessage: () => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<void>((_resolve, reject) => {
            deferred.reject = reject;
          });
        }
        return Promise.resolve();
      },
    });
    client.setNtfyActive(true);
    await client.initializeNtfy();

    const oldWs = MockWebSocket.instances[0];
    oldWs.emitMessage({ event: "open" });
    oldWs.emitMessage({
      event: "message",
      id: "old-queued",
      message: "old",
      tags: ["rotating_light", "hermes-event:req:abc"],
      event_id: "ev-1",
    });

    await client.saveNtfySubscription("ntfy://new.tailnet.ts.net/new_topic");
    expect(subChanges.length).toBeGreaterThanOrEqual(2);
    expect(subChanges[subChanges.length - 1]).toBeGreaterThan(subChanges[0]);

    // Old in-flight rejection settles after replacement -> must NOT record retry or cursor
    deferred.reject(new Error("late failure"));
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.failedFrames.has("old-queued")).toBe(false);
    expect(mocks.meta.has("last_ntfy_id")).toBe(false);

    // New subscription delivers enriched tags/event_id and context
    const newWs = MockWebSocket.instances[1];
    newWs.emitMessage({ event: "open" });
    newWs.emitMessage({
      event: "message",
      id: "new-1",
      message: "fresh",
      tags: ["white_check_mark", "hermes-event:turn:def"],
      event_id: "ev-2",
    });
    await Promise.resolve();
    expect(mocks.meta.get("last_ntfy_id")).toBe("new-1");
  });
});
