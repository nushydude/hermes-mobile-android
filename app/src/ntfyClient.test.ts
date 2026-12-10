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
  netListener: null as null | ((state: { isConnected: boolean | null }) => void),
  sqliteFail: false,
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
      execSync: () => {},
      getFirstSync: (_sql: string, key: string) => {
        const value = mocks.meta.get(key);
        return value !== undefined ? { value } : null;
      },
      runSync: (sql: string, key: string, value?: string) => {
        if (sql.startsWith("INSERT")) {
          if (value !== undefined) mocks.meta.set(key, value);
        } else if (sql.startsWith("DELETE")) {
          mocks.meta.delete(key);
        }
      },
    };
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
  mocks.netListener = null;
  mocks.sqliteFail = false;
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
});
