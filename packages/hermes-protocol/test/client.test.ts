import { describe, expect, it, vi } from "vitest";
import { SessionUnavailableError, type Snapshot } from "../src/index.js";
import {
  type FakeSocket,
  FakeServer,
  make,
  sleep,
  snapshot,
  until,
  type Frame,
} from "./fake-gateway.js";

/** Answer the given methods for one session with a JSON-RPC error. */
const refuse =
  (id: string, methods: string[], error: Frame) =>
  (socket: FakeSocket, frame: Frame): boolean => {
    if (!methods.includes(frame.method) || frame.params.session_id !== id) return false;
    queueMicrotask(() => socket.frame({ id: frame.id, error }));
    return true;
  };

/** A gateway where "tip" is now part of "owner" and each connection has one subscription to it. */
const mergedSessions = (server: FakeServer) => {
  let latest = 0;
  let socketWithIt: FakeSocket | undefined;
  const answer = (socket: FakeSocket, frame: Frame): boolean => {
    const reply = (body: Frame) => queueMicrotask(() => socket.frame({ id: frame.id, ...body }));
    if (frame.method === "session.resume" && ["owner", "tip"].includes(frame.params.session_id)) {
      socketWithIt = socket;
      const result = { ...snapshot("owner"), subscription_id: `sub-${++latest}` };
      return (reply({ result }), true);
    }
    if (frame.method !== "session.detach" || frame.params.session_id !== "owner") return false;
    const current = socketWithIt === socket && frame.params.subscription_id === `sub-${latest}`;
    if (current) socketWithIt = undefined;
    reply(current ? { result: {} } : { error: { code: 4001, message: "unknown subscription" } });
    return true;
  };
  return {
    start: () => (server.custom = answer),
    /** The live subscription, or null when the client would silently receive nothing. */
    live: () => (socketWithIt === server.socket ? `sub-${latest}` : null),
  };
};

describe("canonical client transport", () => {
  it("offers a ticket for every dial, checks authority and advertises the correct capabilities", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    expect(client.connectionState).toBe("ready");
    expect(server.socket.protocols).toEqual(["hermes-gateway-v1", "hermes-gateway-ticket.ticket1"]);
    expect(server.calls.find((c) => c.method === "client.capabilities")?.params).toEqual({
      server_requests: true,
    });
    expect(server.calls.find((c) => c.method === "runtime.describe")?.params).toEqual({});
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(server.socket.protocols[1]).toBe("hermes-gateway-ticket.ticket2");
    client.close();
    const incompatible = new FakeServer();
    incompatible.authority = false;
    const other = make(incompatible);
    await expect(other.connect()).rejects.toThrow("session authority");
    expect(other.connectionState).toBe("incompatible");
    other.close();
    expect(() => make(server, { baseUrl: "http://not-secure/" })).toThrow("HTTPS");
  });

  it("correlates out-of-order replies and times out a request", async () => {
    const server = new FakeServer();
    const pending: Frame[] = [];
    server.custom = (_socket, frame) => {
      if (frame.method.startsWith("test.")) {
        pending.push(frame);
        return true;
      }
      return false;
    };
    const client = make(server);
    await client.connect();
    const first = client.request("test.first");
    const second = client.request("test.second");
    server.socket.frame({ id: pending[1].id, result: "second" });
    server.socket.frame({ id: pending[0].id, result: "first" });
    expect(await first).toBe("first");
    expect(await second).toBe("second");
    await expect(client.request("test.timeout", {}, 15)).rejects.toThrow("timed out");
    client.close();
  });

  it("detects a heartbeat death and reconnects with backoff", async () => {
    const server = new FakeServer();
    server.respondPings = false;
    const delays: number[] = [];
    const client = make(server, {
      heartbeatIntervalMs: 10,
      heartbeatDeadlineMs: 25,
      backoff: (n) => {
        delays.push(n);
        return 5;
      },
    });
    await client.connect();
    await until(() => server.tickets >= 2, 500);
    expect(delays[0]).toBe(0);
    expect(server.calls.some((c) => c.method === "gateway.ping")).toBe(true);
    client.close();
  });

  it("increases the backoff for consecutive short-lived connections", async () => {
    const server = new FakeServer();
    const attempts: number[] = [];
    const client = make(server, {
      backoff: (attempt) => {
        attempts.push(attempt);
        return 5;
      },
    });
    await client.connect();
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 3);
    expect(attempts).toEqual([0, 1]);
    client.close();
  });

  it("times out a stalled ticket fetch without opening a socket", async () => {
    const server = new FakeServer();
    const fetch: typeof globalThis.fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("ticket timed out")), {
          once: true,
        });
      });
    const client = make(server, { fetch, connectTimeoutMs: 15, backoff: () => 1000 });
    await expect(client.connect()).rejects.toThrow("timed out");
    expect(server.sockets).toHaveLength(0);
    client.close();
  });

  it.each([
    ["the network route changes", { networkChanged: true }],
    ["a person retries", { manual: true }],
  ])("replaces an in-flight ticket request when %s", async (_reason, options) => {
    const server = new FakeServer();
    let signal: AbortSignal | null | undefined;
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (signal) return server.fetch(url, init);
      signal = init?.signal;
      return new Promise(() => {});
    };
    const client = make(server, { fetch });
    const oldDial = expect(client.connect()).rejects.toThrow("cancelled");
    await until(() => !!signal);
    await client.reconnectNow(options);
    await oldDial;
    expect(signal?.aborted).toBe(true);
    expect(client.connectionState).toBe("ready");
    expect(server.sockets).toHaveLength(1);
    client.close();
  });

  it("reconnects over a changed route while retaining the active session", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    const previousSocket = server.socket;
    await client.reconnectNow({ networkChanged: true });
    expect(server.sockets).toHaveLength(2);
    expect(server.socket).not.toBe(previousSocket);
    expect(client.connectionState).toBe("ready");
    expect(client.getSession("s")).toBeDefined();
    expect(server.calls.some((call) => call.method === "session.events.since")).toBe(true);
    client.close();
  });

  /** Answer ticket requests with this status until it is cleared. */
  const refusing = (server: FakeServer, status: number) => {
    const gate = { status: status as number | null, requests: 0 };
    const fetch = (async (url: any, init: any) => {
      gate.requests++;
      return gate.status
        ? ({ ok: false, status: gate.status, json: async () => ({}) } as Response)
        : server.fetch(url, init);
    }) as typeof globalThis.fetch;
    return { gate, fetch };
  };

  it("recovers by itself after a 403 on the ticket request", async () => {
    const server = new FakeServer();
    const { gate, fetch } = refusing(server, 0);
    const states: string[] = [];
    const client = make(server, {
      fetch,
      refusedRetryMs: 20,
      onState: (state) => states.push(state),
    });
    await client.connect();
    await client.openSession("s");
    states.length = 0;
    gate.status = 403;
    server.socket.close();
    await until(() => gate.requests >= 4);
    gate.status = null;
    await until(() => client.connectionState === "ready");
    // Each slow retry keeps the state, so the screen does not flicker.
    expect(states).toEqual(["reconnecting", "refused", "ready"]);
    expect(server.calls.filter((call) => call.method === "session.resume")).toHaveLength(2);
    client.close();
  });

  it("waits longer than the normal backoff after a 403, unless something changes", async () => {
    const server = new FakeServer();
    const { gate, fetch } = refusing(server, 403);
    const client = make(server, { fetch, backoff: () => 0 });
    await expect(client.connect()).rejects.toThrow("403");
    await sleep(40);
    expect(gate.requests).toBe(1);
    expect(client.connectionState).toBe("refused");
    gate.status = null;
    await client.reconnectNow({ probeIfReady: true });
    expect(client.connectionState).toBe("ready");
    client.close();
  });

  it("returns to the normal backoff when a refused gateway stops answering", async () => {
    const server = new FakeServer();
    let step = 0;
    const states: string[] = [];
    const client = make(server, {
      refusedRetryMs: 5,
      backoff: () => 5,
      onState: (state) => states.push(state),
      fetch: (async (url: any, init: any) => {
        if (step++ === 0) return { ok: false, status: 403, json: async () => ({}) } as Response;
        if (step === 2) throw new Error("Network request failed");
        return server.fetch(url, init);
      }) as typeof globalThis.fetch,
    });
    await expect(client.connect()).rejects.toThrow("403");
    await until(() => client.connectionState === "ready");
    expect(states).toEqual(["connecting", "refused", "reconnecting", "ready"]);
    client.close();
  });

  it("asks again after a 401 only when a person retries", async () => {
    const server = new FakeServer();
    const { gate, fetch } = refusing(server, 401);
    const client = make(server, { fetch, backoff: () => 0, refusedRetryMs: 0 });
    await expect(client.connect()).rejects.toThrow("401");
    await client.reconnectNow();
    await client.reconnectNow({ probeIfReady: true });
    await client.reconnectNow({ networkChanged: true });
    await sleep(30);
    expect(gate.requests).toBe(1);

    await expect(client.reconnectNow({ manual: true })).rejects.toThrow("401");
    await sleep(30);
    expect(gate.requests).toBe(2);
    expect(client.connectionState).toBe("auth-failed");

    gate.status = null;
    await client.reconnectNow({ manual: true });
    expect(client.connectionState).toBe("ready");
    client.close();
  });

  it("checks an incompatible gateway again when a person retries", async () => {
    const server = new FakeServer();
    server.authority = false;
    const client = make(server, { backoff: () => 0 });
    await expect(client.connect()).rejects.toThrow("session authority");
    await client.reconnectNow({ networkChanged: true });
    await sleep(30);
    expect(server.tickets).toBe(1);
    server.authority = true;
    await client.reconnectNow({ manual: true });
    expect(client.connectionState).toBe("ready");
    expect(server.tickets).toBe(2);
    client.close();
  });

  it("applies the ticket deadline through response body parsing", async () => {
    const server = new FakeServer();
    let signal: AbortSignal | null | undefined;
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      signal = init?.signal;
      return { ok: true, status: 200, json: () => new Promise(() => {}) } as unknown as Response;
    };
    const client = make(server, { fetch, connectTimeoutMs: 15, backoff: () => 1000 });
    await expect(client.connect()).rejects.toThrow("timed out");
    expect(signal?.aborted).toBe(true);
    expect(server.sockets).toHaveLength(0);
    client.close();
  });

  it("probes a ready socket on reconnectNow({ probeIfReady: true }) and reconnects on timeout", async () => {
    vi.useFakeTimers();
    try {
      const server = new FakeServer();
      server.respondPings = false;
      const client = make(server, {
        requestTimeoutMs: 30_000,
        connectTimeoutMs: 10_000,
        backoff: () => 60_000,
      });
      await client.connect();
      const firstSocket = server.socket;
      const probing = client.reconnectNow({ probeIfReady: true });
      expect(server.calls.filter((c) => c.method === "gateway.ping")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2_999);
      expect(server.sockets).toHaveLength(1);
      expect(firstSocket.readyState).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await probing;
      expect(firstSocket.readyState).toBe(3);
      expect(server.sockets).toHaveLength(2);
      expect(server.socket).not.toBe(firstSocket);
      expect(server.tickets).toBe(2);
      expect(client.connectionState).toBe("ready");
      client.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves reconnectNow({ probeIfReady: true }) without reconnecting when ping succeeds and deduplicates concurrent probes", async () => {
    const server = new FakeServer();
    let pendingPing: Frame | undefined;
    server.custom = (_socket, frame) => {
      if (frame.method === "gateway.ping") {
        pendingPing = frame;
        return true;
      }
      return false;
    };
    const client = make(server);
    await client.connect();
    const firstSocket = server.socket;
    const first = client.reconnectNow({ probeIfReady: true });
    const second = client.reconnectNow({ probeIfReady: true });
    await until(() => !!pendingPing);
    expect(server.calls.filter((c) => c.method === "gateway.ping")).toHaveLength(1);
    server.socket.frame({ jsonrpc: "2.0", id: pendingPing!.id, result: {} });
    await Promise.all([first, second]);
    expect(server.sockets).toHaveLength(1);
    expect(server.socket).toBe(firstSocket);
    expect(server.tickets).toBe(1);
    expect(client.connectionState).toBe("ready");
    client.close();
  });
});

describe("sessions and durable events", () => {
  it("refreshes cached authority state and releases the freshly acquired subscription", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    server.currentSnapshot = {
      ...snapshot("s", 8, 10),
      subscription_id: "fresh-subscription",
      prompts: [{ prompt_id: "new", choices: ["once", "deny"] }] as any,
    };
    const fresh = await client.refreshSession("s");
    expect(fresh.prompts).toEqual([{ prompt_id: "new", choices: ["once", "deny"] }]);
    expect(client.getSession("s")?.revision).toBe(fresh.revision);
    await client.detachSession("s");
    expect(
      server.calls.filter((c) => c.method === "session.detach").at(-1)?.params.subscription_id,
    ).toBe("fresh-subscription");
    client.close();
  });
  it("shares an in-flight fresh authority request and never returns it after detachment", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    let pending: Frame | undefined;
    server.custom = (_socket, frame) => {
      if (frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      return false;
    };
    const first = client.refreshSession("s"),
      second = client.refreshSession("s");
    const rejected = Promise.all([
      expect(first).rejects.toThrow("detached"),
      expect(second).rejects.toThrow("detached"),
    ]);
    await until(() => !!pending);
    const leaving = client.detachSession("s");
    server.socket.frame({
      id: pending!.id,
      result: { ...snapshot("s", 3, 2), subscription_id: "withdrawn" },
    });
    await leaving;
    await rejected;
    expect(client.getSession("s")).toBeUndefined();
    expect(server.calls.filter((c) => c.method === "session.resume")).toHaveLength(2);
    client.close();
  });
  it.each([
    ["session.events.since", 4001],
    ["session.resume", 4001],
    ["session.events.since", 4004],
    ["session.resume", 4004],
  ])(
    "evicts an unavailable session on reconnect %s with code %i and keeps other streams usable",
    async (method, code) => {
      const server = new FakeServer();
      const unavailable: unknown[] = [];
      const events: Frame[] = [];
      const client = make(server, {
        onSessionUnavailable: (id, detail) => unavailable.push([id, detail]),
        onEvent: (event) => events.push(event),
      });
      await client.connect();
      await client.openSession("bad");
      await client.openSession("good");
      server.custom = (socket, frame) => {
        if (frame.method === method && frame.params.session_id === "bad") {
          queueMicrotask(() =>
            socket.frame({
              id: frame.id,
              error: {
                code,
                message: "private detail",
                data: { reason: "not_found", secret: "private" },
              },
            }),
          );
          return true;
        }
        return false;
      };
      server.socket.close();
      await until(() => client.connectionState === "ready" && server.tickets === 2);
      expect(unavailable).toEqual([["bad", { reason: "not_found", code }]]);
      expect(client.getSession("bad")).toBeUndefined();
      expect(client.getSession("good")?.session_id).toBe("good");
      await expect(client.request("session.list", {})).resolves.toBeDefined();
      server.event(
        "message.delta",
        { turn_id: "t", segment: 0, offset: 0, text: "live" },
        1,
        "good",
      );
      expect(
        events.some((event) => event.session_id === "good" && event.payload.text === "live"),
      ).toBe(true);
      server.socket.close();
      await until(() => client.connectionState === "ready" && server.tickets === 3);
      expect(unavailable).toHaveLength(1);
      client.close();
    },
  );

  it.each([4001, 4004])("isolates a missing initial session with code %i", async (code) => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const events: Frame[] = [];
    const client = make(server, {
      onSessionUnavailable: (...args) => unavailable.push(args),
      onEvent: (event) => events.push(event),
    });
    await client.connect();
    await client.openSession("good");
    let pending: Frame | undefined;
    server.custom = (_socket, frame) => {
      if (frame.method === "session.resume" && frame.params.session_id === "bad") {
        pending = frame;
        return true;
      }
      return false;
    };
    const first = client.openSession("bad");
    const second = client.openSession("bad");
    const failures = Promise.allSettled([first, second]);
    await until(() => !!pending);
    server.socket.frame({
      id: pending!.id,
      error: { code, message: "private", data: { reason: "not_found", secret: "private" } },
    });
    const results = await failures;
    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(SessionUnavailableError);
        expect(result.reason.message).toBe("This chat is unavailable");
      }
    }
    expect(unavailable).toEqual([["bad", { reason: "not_found", code }]]);
    expect(
      server.calls.filter(
        (call) => call.method === "session.resume" && call.params.session_id === "bad",
      ),
    ).toHaveLength(1);
    expect(client.connectionState).toBe("ready");
    expect(client.getSession("good")?.session_id).toBe("good");
    expect(server.tickets).toBe(1);
    server.event(
      "message.delta",
      { turn_id: "t", segment: 0, offset: 0, text: "still live" },
      1,
      "good",
    );
    expect(
      events.some((event) => event.session_id === "good" && event.payload.text === "still live"),
    ).toBe(true);
    client.close();
  });

  it("does not retire the socket or notify when a detached initial resume is missing", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    let pending: Frame | undefined;
    const client = make(server, { onSessionUnavailable: (...args) => unavailable.push(args) });
    await client.connect();
    server.custom = (_socket, frame) => {
      if (frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      return false;
    };
    const opened = client.openSession("bad").catch((error) => error);
    await until(() => !!pending);
    const detached = client.detachSession("bad").catch((error) => error);
    server.socket.frame({
      id: pending!.id,
      error: { code: 4001, message: "missing", data: { reason: "not_found" } },
    });
    await detached;
    expect((await opened).message).toContain("detached");
    expect(unavailable).toEqual([]);
    expect(client.connectionState).toBe("ready");
    expect(server.tickets).toBe(1);
    client.close();
  });

  it("retires the socket when detach fails after a pending resume succeeded", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    let pending: Frame | undefined;
    const client = make(server, {
      backoff: () => 1000,
      onSessionUnavailable: (...args) => unavailable.push(args),
    });
    await client.connect();
    server.custom = (socket, frame) => {
      if (frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      if (frame.method === "session.detach") {
        queueMicrotask(() =>
          socket.frame({
            id: frame.id,
            error: { code: 4001, message: "missing", data: { reason: "not_found" } },
          }),
        );
        return true;
      }
      return false;
    };
    const opened = client.openSession("bad").catch((error) => error);
    await until(() => !!pending);
    const detached = client.detachSession("bad").catch((error) => error);
    server.socket.frame({ id: pending!.id, result: snapshot("bad") });
    await detached;
    await opened;
    expect(unavailable).toEqual([]);
    expect(client.connectionState).toBe("reconnecting");
    expect(server.calls.filter((frame) => frame.method === "session.detach")).toHaveLength(1);
    client.close();
  });

  it("does not report a missing session from a socket retired before its refusal is processed", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    let pending: Frame | undefined;
    const client = make(server, {
      backoff: () => 1000,
      onSessionUnavailable: (...args) => unavailable.push(args),
    });
    await client.connect();
    server.custom = (_socket, frame) => {
      if (frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      return false;
    };
    const opened = client.openSession("bad").catch((error) => error);
    await until(() => !!pending);
    server.socket.frame({
      id: pending!.id,
      error: { code: 4001, message: "missing", data: { reason: "not_found" } },
    });
    server.socket.close();
    await opened;
    expect(unavailable).toEqual([]);
    expect(client.connectionState).toBe("reconnecting");
    client.close();
  });

  it("reports only an established alias and its missing owner", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const client = make(server, { onSessionUnavailable: (...args) => unavailable.push(args) });
    await client.connect();
    server.custom = (socket, frame) => {
      if (frame.method === "session.resume" && frame.params.session_id === "tip") {
        queueMicrotask(() => socket.frame({ id: frame.id, result: snapshot("owner") }));
        return true;
      }
      return false;
    };
    await client.openSession("tip");
    await client.detachSession("owner");
    server.custom = (socket, frame) => {
      if (frame.method === "session.resume" && frame.params.session_id === "owner") {
        queueMicrotask(() =>
          socket.frame({
            id: frame.id,
            error: { code: 4001, message: "missing", data: { reason: "not_found" } },
          }),
        );
        return true;
      }
      return false;
    };
    await expect(client.openSession("tip")).rejects.toBeInstanceOf(SessionUnavailableError);
    expect(unavailable).toEqual([
      ["owner", { reason: "not_found", code: 4001 }],
      ["tip", { reason: "not_found", code: 4001 }],
    ]);
    expect(client.connectionState).toBe("ready");
    client.close();
  });

  it("retires the socket when the reply to an initial resume is malformed", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const client = make(server, {
      backoff: () => 1000,
      onSessionUnavailable: (...args) => unavailable.push(args),
    });
    await client.connect();
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume") return false;
      queueMicrotask(() => socket.frame({ id: frame.id, result: {} }));
      return true;
    };
    await expect(client.openSession("bad")).rejects.toThrow();
    expect(client.connectionState).toBe("reconnecting");
    expect(unavailable).toEqual([]);
    client.close();
  });

  it.each([
    { code: 4001, message: "denied", data: { reason: "permission_denied" } },
    { code: 4001, message: "not_found" },
    { code: -32603, message: "internal error" },
  ])("keeps the socket and other sessions when one open is refused: $message", async (error) => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const events: Frame[] = [];
    const client = make(server, {
      onSessionUnavailable: (...args) => unavailable.push(args),
      onEvent: (event) => events.push(event),
    });
    await client.connect();
    await client.openSession("good");
    server.custom = refuse("bad", ["session.resume"], error);
    await expect(client.openSession("bad")).rejects.toThrow(error.message);
    expect(client.connectionState).toBe("ready");
    expect(server.tickets).toBe(1);
    expect(unavailable).toEqual([]);
    expect(client.getSession("bad")).toBeUndefined();
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "stray" }, 1, "bad");
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "live" }, 1, "good");
    expect(
      events
        .filter((event) => event.session_id)
        .map((event) => [event.session_id, event.payload.text]),
    ).toEqual([["good", "live"]]);
    // Nothing may be sent for a session that is not subscribed.
    await expect(client.submit({ session_id: "bad", text: "hello" })).rejects.toThrow("Resume");
    await expect(client.mutate("bad", "rename", { title: "x" })).rejects.toThrow("Resume");
    expect(server.calls.some((call) => call.method === "prompt.submit")).toBe(false);
    server.custom = undefined;
    expect((await client.openSession("bad")).session_id).toBe("bad");
    expect(server.tickets).toBe(1);
    client.close();
  });

  it.each([
    { code: -32603, message: "replay failed" },
    { code: 4001, message: "missing", data: { reason: "not_found" } },
  ])(
    "opens a running session without its live prefix when replay is refused: $message",
    async (error) => {
      const server = new FakeServer();
      const events: Frame[] = [];
      const partial: unknown[] = [];
      const client = make(server, {
        onEvent: (event) => events.push(event),
        onPartialUnavailable: (id, info) => partial.push([id, info]),
      });
      await client.connect();
      server.currentSnapshot = { ...snapshot(), running: true };
      server.custom = refuse("s", ["session.events.since"], error);
      expect((await client.openSession("s")).session_id).toBe("s");
      expect(client.connectionState).toBe("ready");
      expect(server.tickets).toBe(1);
      server.event("message.delta", { turn_id: "t", segment: 0, offset: 5, text: "tail" }, 1);
      expect(events.filter((event) => event.session_id).map((event) => event.type)).toEqual([
        "session.replay_gap",
        "message.delta",
      ]);
      expect(partial).toEqual([["s", { turn: "t", segment: 0, offset: 5 }]]);
      client.close();
    },
  );

  it("retires an initial acquisition whose response times out", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const client = make(server, {
      backoff: () => 1000,
      requestTimeoutMs: 20,
      onSessionUnavailable: (...args) => unavailable.push(args),
    });
    await client.connect();
    server.custom = (_socket, frame) => frame.method === "session.resume";
    await expect(client.openSession("bad")).rejects.toThrow("timed out");
    expect(client.connectionState).toBe("reconnecting");
    expect(unavailable).toEqual([]);
    client.close();
  });

  it("keeps the earlier subscription when a refresh is refused", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    let pending: Frame | undefined;
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    await client.openSession("s");
    server.custom = (_socket, frame) => {
      if (frame.method !== "session.resume") return false;
      pending = frame;
      return true;
    };
    const refreshed = client.refreshSession("s").catch((error) => error);
    await until(() => !!pending);
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "held" }, 1);
    expect(events.filter((event) => event.session_id)).toEqual([]);
    server.socket.frame({ id: pending!.id, error: { code: 4001, message: "denied" } });
    expect((await refreshed).message).toBe("denied");
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 4, text: " live" }, 2);
    expect(events.filter((event) => event.session_id).map((event) => event.payload.text)).toEqual([
      "held",
      " live",
    ]);
    expect(client.connectionState).toBe("ready");
    expect(client.getSession("s")?.session_id).toBe("s");
    client.close();
  });

  it.each(["initial", "refresh"])(
    "detaches cleanly while an %s resume is being refused",
    async (kind) => {
      const server = new FakeServer();
      let pending: Frame | undefined;
      const client = make(server);
      await client.connect();
      if (kind === "refresh") await client.openSession("s");
      server.custom = (_socket, frame) => {
        if (frame.method !== "session.resume") return false;
        pending = frame;
        return true;
      };
      const opened = (
        kind === "refresh" ? client.refreshSession("s") : client.openSession("s")
      ).catch((error) => error);
      await until(() => !!pending);
      const detached = client.detachSession("s");
      server.socket.frame({ id: pending!.id, error: { code: 4001, message: "denied" } });
      await detached;
      expect((await opened).message).toContain("detached");
      expect(client.connectionState).toBe("ready");
      expect(server.tickets).toBe(1);
      expect(
        server.calls.filter((call) => call.method === "session.detach").map((call) => call.params),
      ).toEqual(kind === "refresh" ? [{ session_id: "s", subscription_id: "sub-s" }] : []);
      client.close();
    },
  );

  it("retires the socket if a refreshed session turns out to be missing", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const client = make(server, {
      backoff: () => 1000,
      onSessionUnavailable: (...args) => unavailable.push(args),
    });
    await client.connect();
    await client.openSession("s");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume") return false;
      queueMicrotask(() =>
        socket.frame({
          id: frame.id,
          error: { code: 4001, message: "missing", data: { reason: "not_found" } },
        }),
      );
      return true;
    };
    await expect(client.refreshSession("s")).rejects.toThrow();
    expect(client.connectionState).toBe("reconnecting");
    expect(unavailable).toEqual([]);
    client.close();
  });

  it("reconnects the other sessions when the gateway refuses one of them", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    const refused: string[] = [];
    const events: Frame[] = [];
    const client = make(server, {
      onSessionUnavailable: (...args) => unavailable.push(args),
      onSessionRefused: (id) => refused.push(id),
      onEvent: (event) => events.push(event),
    });
    const texts = (id: string) =>
      events.filter((event) => event.session_id === id).map((event) => event.payload.text);
    const delta = (id: string, seq: number, offset: number, text: string) =>
      server.event("message.delta", { turn_id: "t", segment: 0, offset, text }, seq, id);
    await client.connect();
    for (const id of ["first", "bad", "last"]) await client.openSession(id);
    delta("bad", 1, 0, "one");
    server.custom = refuse("bad", ["session.events.since", "session.resume"], {
      code: 4001,
      message: "denied",
      data: { reason: "permission_denied" },
    });
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(client.getSession("bad")).toBeUndefined();
    expect(unavailable).toEqual([]);
    expect(refused).toEqual(["bad"]);
    delta("first", 1, 0, "a");
    delta("bad", 2, 3, "stray");
    delta("last", 1, 0, "c");
    expect([texts("first"), texts("bad"), texts("last")]).toEqual([["a"], ["one"], ["c"]]);
    await expect(client.openSession("bad")).rejects.toThrow("denied");
    await sleep(40);
    expect(client.connectionState).toBe("ready");
    expect(server.tickets).toBe(2);
    // Once accepted, it continues after the last delivered event.
    server.custom = undefined;
    server.currentSnapshot = snapshot("bad", 1, 2);
    server.replay = [
      {
        session_id: "bad",
        type: "message.delta",
        seq: 2,
        replay_epoch: "epoch",
        execution_generation: 2,
        payload: { turn_id: "t", segment: 0, offset: 3, text: "two" },
      },
    ];
    await client.openSession("bad");
    expect(
      server.calls.filter((call) => call.method === "session.events.since").at(-1)?.params,
    ).toMatchObject({ session_id: "bad", last_sequence: 1 });
    expect(texts("bad")).toEqual(["one", "two"]);
    client.close();
  });

  it("asks again for a refused session on the next reconnect", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    server.custom = refuse("s", ["session.resume"], { code: 4001, message: "denied" });
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(client.getSession("s")).toBeUndefined();
    server.custom = undefined;
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 3);
    expect(client.getSession("s")?.session_id).toBe("s");
    client.close();
  });

  it("rebuilds a session from its snapshot when only the reconnect replay is refused", async () => {
    const server = new FakeServer();
    const reasons: string[] = [];
    const client = make(server, { onSnapshot: (_id, _snapshot, reason) => reasons.push(reason) });
    await client.connect();
    await client.openSession("s");
    server.custom = refuse("s", ["session.events.since"], { code: -32603, message: "failed" });
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(client.getSession("s")?.session_id).toBe("s");
    expect(reasons).toEqual(["resume", "rebuild"]);
    client.close();
  });

  it.each(["live", "reconnect"])(
    "releases only the session whose rebuild is refused after a %s gap",
    async (when) => {
      const server = new FakeServer();
      const refused: string[] = [];
      const events: Frame[] = [];
      const client = make(server, {
        onSessionRefused: (id) => refused.push(id),
        onEvent: (event) => events.push(event),
      });
      await client.connect();
      await client.openSession("good");
      await client.openSession("bad");
      const denied = { code: 4001, message: "denied" };
      const gap = { type: "session.replay_gap", session_id: "bad", payload: {} };
      if (when === "live") {
        server.custom = refuse("bad", ["session.resume"], denied);
        server.socket.event(gap);
      } else {
        let resumes = 0;
        // Each reconnect resume is accepted, then followed by a gap whose rebuild is refused.
        server.custom = (socket, frame) => {
          if (frame.method !== "session.resume" || frame.params.session_id !== "bad") return false;
          const accept = ++resumes % 2 === 1;
          queueMicrotask(() => {
            if (accept) socket.event(gap);
            socket.frame({
              id: frame.id,
              ...(accept ? { result: snapshot("bad") } : { error: denied }),
            });
          });
          return true;
        };
        server.socket.close();
      }
      await until(() => refused.length === 1 && client.connectionState === "ready");
      await sleep(40);
      const tickets = when === "live" ? 1 : 2;
      expect(server.tickets).toBe(tickets);
      expect(refused).toEqual(["bad"]);
      expect(client.getSession("bad")).toBeUndefined();
      expect(client.getSession("good")?.session_id).toBe("good");
      expect(
        server.calls.filter((call) => call.method === "session.detach").map((call) => call.params),
      ).toEqual([{ session_id: "bad", subscription_id: when === "live" ? "sub-s" : "sub-bad" }]);
      server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "x" }, 1, "bad");
      expect(events.some((event) => event.type === "message.delta")).toBe(false);
      server.custom = undefined;
      expect((await client.openSession("bad")).session_id).toBe("bad");
      expect(server.tickets).toBe(tickets);
      client.close();
    },
  );

  it.each<[string, Frame | null]>([
    ["lost", null],
    ["malformed", { result: {} }],
    ["not-found", { error: { code: 4001, message: "gone", data: { reason: "not_found" } } }],
  ])("reconnects after a %s reply to a rebuild", async (_kind, reply) => {
    const server = new FakeServer();
    const refused: string[] = [];
    const unavailable: string[] = [];
    const client = make(server, {
      requestTimeoutMs: 30,
      onSessionRefused: (id) => refused.push(id),
      onSessionUnavailable: (id) => unavailable.push(id),
    });
    await client.connect();
    await client.openSession("good");
    await client.openSession("s");
    let failures = 1;
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "s") return false;
      if (reply?.error === undefined && failures-- <= 0) return false;
      if (reply) queueMicrotask(() => socket.frame({ id: frame.id, ...reply }));
      return true;
    };
    server.socket.event({ type: "session.replay_gap", session_id: "s", payload: {} });
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(refused).toEqual([]);
    expect(unavailable).toEqual(reply?.error ? ["s"] : []);
    expect(client.getSession("s")?.session_id).toBe(reply?.error ? undefined : "s");
    expect(client.getSession("good")?.session_id).toBe("good");
    client.close();
  });

  it("does not let a refused chat that never opened keep the gateway disconnected", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("owner");
    server.custom = refuse("tip", ["session.resume"], { code: 4001, message: "denied" });
    await expect(client.openSession("tip")).rejects.toThrow("denied");
    // The gateway now accepts it, but its reply cannot be used.
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "tip") return false;
      queueMicrotask(() => socket.frame({ id: frame.id, result: {} }));
      return true;
    };
    server.socket.close();
    await until(() => client.connectionState === "ready");
    expect(server.tickets).toBe(3);
    expect(client.getSession("owner")?.session_id).toBe("owner");
    client.close();
  });

  it("delivers early events for the chat that a refused ID resolves to on reconnect", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    server.custom = refuse("tip", ["session.resume"], { code: 4001, message: "denied" });
    await expect(client.openSession("tip")).rejects.toThrow("denied");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "tip") return false;
      queueMicrotask(() => {
        server.event(
          "message.delta",
          { turn_id: "t", segment: 0, offset: 0, text: "early" },
          1,
          "owner",
        );
        socket.frame({ id: frame.id, result: { ...snapshot("owner"), running: true } });
      });
      return true;
    };
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(events.filter((event) => event.session_id).map((event) => event.payload.text)).toEqual([
      "early",
    ]);
    client.close();
  });

  it("opens an old ID whose owner is already open without disturbing the owner", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    await client.openSession("owner");
    expect((await client.openSession("tip")).session_id).toBe("owner");
    expect(client.getSession("tip")).toBe(client.getSession("owner"));
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "a" }, 1, "owner");
    expect(events.filter((event) => event.session_id)).toHaveLength(1);
    await client.submit({ session_id: "tip", text: "hello" });
    expect(server.calls.findLast((call) => call.method === "prompt.submit")?.params).toMatchObject({
      session_id: "owner",
    });
    expect(client.connectionState).toBe("ready");
    expect(server.tickets).toBe(1);
    client.close();
  });

  it("keeps the owner subscribed when its old ID is closed while it still opens", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    await client.openSession("owner");
    const opening = client.openSession("tip");
    const closing = client.detachSession("tip");
    await expect(opening).rejects.toThrow();
    await closing;
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: "a" }, 1, "owner");
    expect(events.filter((event) => event.session_id)).toHaveLength(1);
    expect(server.tickets).toBe(1);
    client.close();
  });

  it("subscribes an owner again that was still opening when its old ID was closed", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    const owner = client.openSession("owner");
    const opening = client.openSession("tip");
    const closing = client.detachSession("tip");
    await expect(opening).rejects.toThrow();
    await Promise.all([owner, closing]);
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    expect(gateway.live()).not.toBeNull();
    expect(server.tickets).toBe(1);
    client.close();
  });

  it("does not open an owner again that the app closed together with its old ID", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    await client.openSession("owner");
    const opening = client.openSession("tip");
    const closing = client.detachSession("tip");
    await expect(opening).rejects.toThrow();
    await Promise.all([client.detachSession("owner"), closing]);
    expect(client.getSession("owner")).toBeUndefined();
    expect(gateway.live()).toBeNull();
    client.close();
  });

  it("keeps the shared subscription when the old ID is closed while it still opens", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const { subscription_id: shared } = await client.openSession("owner");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "tip") return false;
      const result = { ...snapshot("owner"), subscription_id: shared };
      queueMicrotask(() => socket.frame({ id: frame.id, result }));
      return true;
    };
    const opening = client.openSession("tip");
    const closing = client.detachSession("tip");
    await expect(opening).rejects.toThrow();
    await closing;
    expect(server.calls.some((call) => call.method === "session.detach")).toBe(false);
    client.close();
  });

  it("keeps the shared subscription when both IDs return the same one", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const { subscription_id: shared } = await client.openSession("owner");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "tip") return false;
      const result = { ...snapshot("owner"), subscription_id: shared };
      queueMicrotask(() => socket.frame({ id: frame.id, result }));
      return true;
    };
    expect((await client.openSession("tip")).session_id).toBe("owner");
    expect(server.calls.some((call) => call.method === "session.detach")).toBe(false);
    expect(server.tickets).toBe(1);
    client.close();
  });

  it.each([
    ["refused", 1],
    ["lost", 2],
  ])("still subscribes the owner when the duplicate's release is %s", async (kind, tickets) => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    await client.openSession("owner");
    const answer = server.custom!;
    server.custom = (socket, frame) => {
      if (frame.method !== "session.detach") return answer(socket, frame);
      if (kind === "refused")
        queueMicrotask(() => socket.frame({ id: frame.id, error: { code: 4001, message: "no" } }));
      return true;
    };
    await client.openSession("tip").catch(() => {});
    await until(() => client.connectionState === "ready" && server.tickets === tickets);
    expect(client.getSession("tip")?.session_id).toBe("owner");
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    client.close();
  });

  it.each([
    ["owner", "tip"],
    ["tip", "owner"],
  ])("opens %s and %s at the same time when both are one session", async (...ids) => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    const opened = await Promise.all(ids.map((id) => client.openSession(id)));
    expect(opened.map((result) => result.session_id)).toEqual(["owner", "owner"]);
    expect(client.getSession("tip")?.subscription_id).toBe(gateway.live());
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    expect(server.tickets).toBe(1);
    client.close();
  });

  it.each([
    ["owner", "tip", "other"],
    ["tip", "owner", "other"],
  ])("reconnects %s, %s and %s after the first two became one session", async (...ids) => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    for (const id of ids) await client.openSession(id);
    const gateway = mergedSessions(server);
    gateway.start();
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(client.getSession("tip")?.session_id).toBe("owner");
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    for (const id of ["owner", "other"])
      server.event("message.delta", { turn_id: "t", segment: 0, offset: 0, text: id }, 1, id);
    expect(events.filter((event) => event.session_id).map((event) => event.payload.text)).toEqual([
      "owner",
      "other",
    ]);
    await sleep(40);
    expect(server.tickets).toBe(2);
    client.close();
  });

  it("returns the current state when a refresh finds the merge", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    const { subscription_id: shared } = await client.openSession("owner");
    await client.openSession("tip");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume") return false;
      const result = { ...snapshot("owner", 1, 2), subscription_id: shared };
      queueMicrotask(() => socket.frame({ id: frame.id, result }));
      return true;
    };
    expect((await client.refreshSession("tip")).last_sequence).toBe(2);
    expect(client.getSession("tip")?.session_id).toBe("owner");
    client.close();
  });

  it("reports the owner when it cannot subscribe again after a merge", async () => {
    const server = new FakeServer();
    const refused: string[] = [];
    const client = make(server, { onSessionRefused: (id) => refused.push(id) });
    await client.connect();
    const gateway = mergedSessions(server);
    gateway.start();
    await client.openSession("owner");
    const answer = server.custom!;
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "owner")
        return answer(socket, frame);
      queueMicrotask(() =>
        socket.frame({ id: frame.id, error: { code: -32603, message: "busy" } }),
      );
      return true;
    };
    await expect(client.openSession("tip")).rejects.toThrow("busy");
    expect(refused).toEqual(["owner"]);
    expect(client.connectionState).toBe("ready");
    server.custom = answer;
    await client.openSession("owner");
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    client.close();
  });

  it("recovers when a rebuild shows that two open sessions became one", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    for (const id of ["owner", "tip"]) await client.openSession(id);
    const gateway = mergedSessions(server);
    gateway.start();
    server.socket.event({ type: "session.replay_gap", session_id: "tip", payload: {} });
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(client.getSession("tip")?.session_id).toBe("owner");
    expect(client.getSession("owner")?.subscription_id).toBe(gateway.live());
    await sleep(40);
    expect(server.tickets).toBe(2);
    client.close();
  });

  it("does not report missing live text for an idle session", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    await client.openSession("s");
    server.currentSnapshot = snapshot("s", 1, 5);
    server.custom = refuse("s", ["session.events.since"], { code: -32603, message: "failed" });
    await client.refreshSession("s");
    expect(events.filter((event) => event.session_id)).toEqual([]);
    expect(client.connectionState).toBe("ready");
    client.close();
  });

  it.each(["lost", "malformed"])(
    "does not swallow a %s reply during reconnect",
    async (failure) => {
      const server = new FakeServer();
      const unavailable: unknown[] = [];
      const client = make(server, {
        backoff: () => 1000,
        onSessionUnavailable: (...args) => unavailable.push(args),
      });
      await client.connect();
      await client.openSession("bad");
      await client.openSession("good");
      server.custom = (socket, frame) => {
        if (frame.method === "session.events.since" && frame.params.session_id === "bad") {
          if (failure === "malformed")
            queueMicrotask(() => socket.frame({ id: frame.id, result: { events: "invalid" } }));
          return true;
        }
        return false;
      };
      server.socket.close();
      await expect(client.reconnectNow()).rejects.toThrow();
      expect(client.connectionState).toBe("reconnecting");
      expect(unavailable).toEqual([]);
      await expect(client.request("session.list", {})).rejects.toThrow("not ready");
      client.close();
    },
  );

  it("does not notify for a session detached while reconnect replay is pending", async () => {
    const server = new FakeServer();
    const unavailable: unknown[] = [];
    let pending: Frame | undefined;
    const client = make(server, { onSessionUnavailable: (...args) => unavailable.push(args) });
    await client.connect();
    await client.openSession("bad");
    await client.openSession("good");
    server.custom = (_socket, frame) => {
      if (frame.method === "session.events.since" && frame.params.session_id === "bad") {
        pending = frame;
        return true;
      }
      return false;
    };
    server.socket.close();
    await until(() => !!pending);
    await client.detachSession("bad");
    server.socket.frame({
      id: pending!.id,
      error: { code: 4004, message: "not_found", data: { reason: "not_found" } },
    });
    await until(() => client.connectionState === "ready");
    expect(unavailable).toEqual([]);
    expect(client.getSession("good")?.session_id).toBe("good");
    client.close();
  });

  it.each([
    { oldId: "s", owner: "s", reopenId: "s" },
    { oldId: "stored-tip", owner: "owner", reopenId: "owner" },
  ])(
    "waits for cancelled $oldId cleanup before opening $reopenId",
    async ({ oldId, owner, reopenId }) => {
      const server = new FakeServer();
      const events: Frame[] = [];
      let oldResume: Frame | undefined;
      let pendingDetach: Frame | undefined;
      server.custom = (_socket, frame) => {
        if (frame.method === "session.resume" && !oldResume) {
          oldResume = frame;
          return true;
        }
        if (frame.method === "session.detach" && !pendingDetach) {
          pendingDetach = frame;
          return true;
        }
        return false;
      };
      const client = make(server, {
        onEvent: (event) => events.push(event),
        requestTimeoutMs: 200,
      });
      await client.connect();
      const oldOpen = client.openSession(oldId).catch((error) => error);
      await until(() => !!oldResume);
      const oldDetach = client.detachSession(oldId);
      const replacement = client.openSession(reopenId);
      await sleep(5);
      expect(server.calls.filter((frame) => frame.method === "session.resume")).toHaveLength(1);
      server.socket.frame({ id: oldResume!.id, result: snapshot(owner) });
      await until(() => !!pendingDetach);
      await sleep(5);
      expect(server.calls.filter((frame) => frame.method === "session.resume")).toHaveLength(1);
      expect(pendingDetach!.params).toEqual({ session_id: owner, subscription_id: `sub-${owner}` });
      server.socket.frame({ id: pendingDetach!.id, result: { detached: true } });
      await oldDetach;
      expect((await oldOpen).message).toContain("detached");
      expect((await replacement).session_id).toBe(owner);
      expect(client.getSession(reopenId)?.session_id).toBe(owner);
      server.event(
        "message.delta",
        { turn_id: "next", segment: 0, offset: 0, text: "new view" },
        1,
        owner,
      );
      expect(
        events.filter((event) => event.type === "message.delta").map((event) => event.payload.text),
      ).toEqual(["new view"]);
      const methods = server.calls
        .filter((frame) => frame.method === "session.resume" || frame.method === "session.detach")
        .map((frame) => frame.method);
      expect(methods).toEqual(["session.resume", "session.detach", "session.resume"]);
      client.close();
    },
  );

  it("detaches every new acquisition when a subscription ID is reused", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    await client.detachSession("s");
    await client.openSession("s");
    await client.detachSession("s");
    const detaches = server.calls.filter((frame) => frame.method === "session.detach");
    expect(detaches.map((frame) => frame.params)).toEqual([
      { session_id: "s", subscription_id: "sub-s" },
      { session_id: "s", subscription_id: "sub-s" },
    ]);
    client.close();
  });

  it("detaches a pending initial resume without publishing a resolved-owner snapshot", async () => {
    const server = new FakeServer();
    let pending: Frame | undefined;
    const snapshots: Snapshot[] = [];
    const events: Frame[] = [];
    server.custom = (_socket, frame) => {
      if (frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      return false;
    };
    const client = make(server, {
      onSnapshot: (_id, value) => snapshots.push(value),
      onEvent: (event) => events.push(event),
    });
    await client.connect();
    const opening = client.openSession("stored-tip");
    const openingOutcome = opening.catch((error) => error);
    await until(() => !!pending);
    server.socket.event({
      session_id: "owner",
      type: "message.delta",
      seq: 1,
      replay_epoch: "epoch",
      payload: { text: "hidden", segment: 0, offset: 0 },
    });
    const detaching = client.detachSession("stored-tip");
    server.socket.frame({ id: pending!.id, result: snapshot("owner") });
    await detaching;
    expect((await openingOutcome).message).toContain("detached");
    expect(snapshots).toEqual([]);
    expect(events.some((event) => event.session_id === "owner")).toBe(false);
    expect(client.getSession("stored-tip")).toBeUndefined();
    expect(client.getSession("owner")).toBeUndefined();
    const detach = server.calls.filter((frame) => frame.method === "session.detach");
    expect(detach).toHaveLength(1);
    expect(detach[0].params).toEqual({ session_id: "owner", subscription_id: "sub-owner" });
    client.close();
  });

  it("detaches a pending reconnect resume and does not reopen that session", async () => {
    const server = new FakeServer();
    let pending: Frame | undefined;
    let snapshots = 0;
    const client = make(server, {
      onSnapshot: () => {
        snapshots++;
      },
    });
    await client.connect();
    await client.openSession("s");
    server.custom = (_socket, frame) => {
      if (server.tickets === 2 && frame.method === "session.resume") {
        pending = frame;
        return true;
      }
      return false;
    };
    server.socket.close();
    await until(() => !!pending);
    const detaching = client.detachSession("s");
    server.socket.frame({ id: pending!.id, result: snapshot("s", 2, 0) });
    await detaching;
    await until(() => client.connectionState === "ready");
    expect(snapshots).toBe(1);
    expect(client.getSession("s")).toBeUndefined();
    const detach = server.calls.filter((frame) => frame.method === "session.detach");
    expect(detach).toHaveLength(1);
    expect(detach[0].params).toEqual({ session_id: "s", subscription_id: "sub-s" });
    client.close();
  });

  it("does not resume a session detached while its reconnect replay is pending", async () => {
    const server = new FakeServer();
    let pending: Frame | undefined;
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    server.custom = (_socket, frame) => {
      if (server.tickets === 2 && frame.method === "session.events.since") {
        pending = frame;
        return true;
      }
      return false;
    };
    server.socket.close();
    await until(() => !!pending);
    await client.detachSession("s");
    server.socket.frame({
      id: pending!.id,
      result: {
        events: [],
        snapshot_required: false,
        truncated: false,
        replay_epoch: "epoch",
        last_sequence: 0,
      },
    });
    await until(() => client.connectionState === "ready");
    expect(server.calls.filter((frame) => frame.method === "session.resume")).toHaveLength(1);
    expect(client.getSession("s")).toBeUndefined();
    client.close();
  });

  it("routes an older compressed session to the owner returned by resume", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const active = { ...snapshot("owner", 2, 1), running: true };
    const delta = {
      session_id: "owner",
      type: "message.delta",
      seq: 1,
      execution_generation: 2,
      replay_epoch: "epoch",
      payload: { turn_id: "turn", segment: 0, offset: 0, text: "live" },
    };
    server.replay = [delta];
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || frame.params.session_id !== "stored-tip")
        return false;
      socket.event(delta);
      queueMicrotask(() => socket.frame({ id: frame.id, result: active }));
      return true;
    };
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    expect((await client.openSession("stored-tip")).session_id).toBe("owner");
    expect(client.getSession("stored-tip")?.session_id).toBe("owner");
    expect(events.filter((e) => e.type === "message.delta").map((e) => e.payload.text)).toEqual([
      "live",
    ]);
    await client.submit({ session_id: "stored-tip", text: "continue" });
    expect(server.calls.find((c) => c.method === "prompt.submit")?.params.session_id).toBe("owner");
    await client.detachSession("stored-tip");
    expect(server.calls.find((c) => c.method === "session.detach")?.params.session_id).toBe(
      "owner",
    );
    client.close();
  });

  it("recovers the active partial reply when first joining an already-running session", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const order: string[] = [];
    server.currentSnapshot = { ...snapshot("s", 2, 4), running: true };
    server.replay = [
      {
        session_id: "s",
        type: "message.delta",
        seq: 1,
        execution_generation: 1,
        replay_epoch: "epoch",
        payload: { turn_id: "old", segment: 0, offset: 0, text: "old turn" },
      },
      {
        session_id: "s",
        type: "message.delta",
        seq: 4,
        execution_generation: 2,
        replay_epoch: "epoch",
        payload: { turn_id: "current", segment: 0, offset: 0, text: "partial" },
      },
    ];
    const client = make(server, {
      onEvent: (event) => {
        events.push(event);
        order.push(event.type);
      },
      onSnapshot: () => order.push("snapshot"),
    });
    await client.connect();
    await client.openSession("s");
    expect(events.filter((e) => e.type === "message.delta").map((e) => e.payload.text)).toEqual([
      "partial",
    ]);
    expect(order.indexOf("snapshot")).toBeLessThan(order.indexOf("message.delta"));
    expect(server.calls.find((c) => c.method === "session.events.since")?.params).toEqual({
      session_id: "s",
      last_sequence: 0,
      replay_epoch: "epoch",
    });
    client.close();
  });

  it("replays each open session before resume and drops overlapping deltas by offset", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    await client.openSession("s");
    server.event("message.delta", { turn_id: "turn", segment: 0, offset: 0, text: "hi" }, 1);
    server.replay = [
      {
        session_id: "s",
        type: "message.delta",
        seq: 2,
        replay_epoch: "epoch",
        payload: { turn_id: "turn", segment: 0, offset: 0, text: "hi!" },
      },
    ];
    server.currentSnapshot = snapshot("s", 2, 2);
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    const lastReplay = server.calls.map((c) => c.method).lastIndexOf("session.events.since");
    expect(lastReplay).toBeLessThan(
      server.calls.map((c) => c.method).lastIndexOf("session.resume"),
    );
    expect(server.calls[lastReplay]?.params).toEqual({
      session_id: "s",
      last_sequence: 1,
      replay_epoch: "epoch",
    });
    expect(events.filter((e) => e.type === "message.delta").map((e) => e.payload.text)).toEqual([
      "hi",
      "!",
    ]);
    client.close();
  });

  it("delivers the catch-up events the authority emits before the resume response", async () => {
    const server = new FakeServer();
    const events: Frame[] = [];
    const client = make(server, { onEvent: (event) => events.push(event) });
    await client.connect();
    await client.openSession("s");
    server.event("message.delta", { turn_id: "turn", segment: 0, offset: 0, text: "a" }, 1);
    server.replay = [
      {
        session_id: "s",
        type: "message.delta",
        seq: 2,
        replay_epoch: "epoch",
        payload: { turn_id: "turn", segment: 0, offset: 1, text: "b" },
      },
    ];
    server.currentSnapshot = snapshot("s", 2, 3);
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || server.tickets !== 2) return false;
      socket.event({
        session_id: "s",
        type: "message.delta",
        seq: 3,
        replay_epoch: "epoch",
        payload: { turn_id: "turn", segment: 0, offset: 2, text: "c" },
      });
      queueMicrotask(() => socket.frame({ id: frame.id, result: server.currentSnapshot }));
      return true;
    };
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(events.filter((e) => e.type === "message.delta").map((e) => e.payload.text)).toEqual([
      "a",
      "b",
      "c",
    ]);
    client.close();
  });

  it("keeps separate per-session cursors when multiple sessions reconnect", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    await client.openSession("t");
    server.event("session.info", { revision: 2 }, 3, "s");
    server.event("session.info", { revision: 2 }, 7, "t");
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    const requests = server.calls.filter((c) => c.method === "session.events.since");
    expect(requests.map((c) => [c.params.session_id, c.params.last_sequence])).toEqual([
      ["s", 3],
      ["t", 7],
    ]);
    client.close();
  });

  it("recovers multiple subscribed sessions concurrently on reconnect", async () => {
    const server = new FakeServer();
    const client = make(server);
    await client.connect();
    await client.openSession("s1");
    await client.openSession("s2");
    let pendingReplay1: Frame | undefined;
    server.custom = (_socket, frame) => {
      if (
        server.tickets === 2 &&
        frame.method === "session.events.since" &&
        frame.params.session_id === "s1"
      ) {
        pendingReplay1 = frame;
        return true;
      }
      return false;
    };
    server.socket.close();
    await until(
      () =>
        !!pendingReplay1 &&
        server.calls.filter((c) => c.method === "session.resume" && c.params.session_id === "s2")
          .length === 2,
    );
    expect(client.connectionState).toBe("reconnecting");
    server.socket.frame({
      jsonrpc: "2.0",
      id: pendingReplay1!.id,
      result: {
        events: [],
        snapshot_required: false,
        truncated: false,
        replay_epoch: "epoch",
        last_sequence: 0,
      },
    });
    await until(() => client.connectionState === "ready");
    expect(client.getSession("s1")?.session_id).toBe("s1");
    expect(client.getSession("s2")?.session_id).toBe("s2");
    client.close();
  });

  it("rebuilds on snapshot_required and replay_gap", async () => {
    const server = new FakeServer();
    const reasons: string[] = [];
    const client = make(server, { onSnapshot: (_id, _snapshot, reason) => reasons.push(reason) });
    await client.connect();
    await client.openSession("s");
    server.snapshotRequired = true;
    server.currentSnapshot = snapshot("s", 3, 9);
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(reasons).toEqual(["resume", "rebuild"]);
    server.event("session.replay_gap", { latest_seq: 11 }, 10);
    await until(() => reasons.length === 3);
    expect(reasons[2]).toBe("rebuild");
    client.close();
  });

  it.each(["snapshot_required", "replay_gap"] as const)(
    "continues a running turn with an unknown prefix after %s",
    async (reason) => {
      const server = new FakeServer();
      const deltas: Frame[] = [];
      const partial: Frame[] = [];
      const snapshots: string[] = [];
      const client = make(server, {
        onEvent: (event) => {
          if (event.type === "message.delta") deltas.push(event);
        },
        onPartialUnavailable: (id, info) => partial.push({ id, ...info }),
        onSnapshot: (_id, _snapshot, why) => snapshots.push(why),
      });
      await client.connect();
      await client.openSession("s");
      server.currentSnapshot = { ...snapshot("s", 3, 9), running: true };
      if (reason === "snapshot_required") {
        server.snapshotRequired = true;
        server.socket.close();
        await until(() => client.connectionState === "ready" && server.tickets === 2);
      } else {
        server.event("session.replay_gap", { latest_seq: 9 }, 9);
        await until(() => snapshots.includes("rebuild"));
      }
      server.event("message.delta", { turn_id: "turn", segment: 0, offset: 20, text: "tail" }, 10);
      server.event("message.delta", { turn_id: "turn", segment: 0, offset: 22, text: "il!" }, 11);
      await sleep(10);
      expect(snapshots.filter((why) => why === "rebuild")).toHaveLength(1);
      expect(partial).toEqual([{ id: "s", turn: "turn", segment: 0, offset: 20 }]);
      expect(deltas.map((event) => [event.payload.offset, event.payload.text])).toEqual([
        [20, "tail"],
        [24, "!"],
      ]);
      expect(server.calls.filter((frame) => frame.method === "session.resume")).toHaveLength(2);
      client.close();
    },
  );

  it("waits for a replay gap received during reconnect to rebuild before becoming ready", async () => {
    const server = new FakeServer();
    let rebuildSeen = false;
    let resumeCount = 0;
    const client = make(server, {
      onSnapshot: (_id, _snapshot, reason) => {
        if (reason === "rebuild") rebuildSeen = true;
      },
    });
    await client.connect();
    await client.openSession("s");
    server.custom = (socket, frame) => {
      if (frame.method !== "session.resume" || server.tickets !== 2) return false;
      resumeCount++;
      if (resumeCount === 1)
        socket.event({
          session_id: "s",
          type: "session.replay_gap",
          payload: {},
          seq: 1,
          replay_epoch: "epoch",
        });
      queueMicrotask(() => socket.frame({ id: frame.id, result: server.currentSnapshot }));
      return true;
    };
    server.socket.close();
    await until(() => client.connectionState === "ready" && server.tickets === 2);
    expect(rebuildSeen).toBe(true);
    expect(resumeCount).toBe(2);
    client.close();
  });

  it("persists before sending, retries lost reply with the same submission ID and acknowledges once", async () => {
    const server = new FakeServer();
    const operations: string[] = [];
    const ids: string[] = [];
    server.custom = (socket, frame) => {
      if (frame.method !== "prompt.submit") return false;
      operations.push("send");
      ids.push(frame.params.submission_id);
      if (ids.length === 1) socket.close();
      else queueMicrotask(() => socket.frame({ id: frame.id, result: { status: "started" } }));
      return true;
    };
    const client = make(server, {
      createId: () => "stable-id",
      persistSubmission: async () => {
        operations.push("persist");
      },
      acknowledgeSubmission: async () => {
        operations.push("ack");
      },
    });
    await client.connect();
    await client.openSession("s");
    await client.submit({ session_id: "s", text: "hello" });
    expect(ids).toEqual(["stable-id", "stable-id"]);
    expect(operations).toEqual(["persist", "send", "send", "ack"]);
    client.close();
  });

  it("reports each prompt.submit just before it is sent and ignores a failing reporter", async () => {
    const server = new FakeServer();
    const operations: string[] = [];
    server.custom = (socket, frame) => {
      if (frame.method !== "prompt.submit") return false;
      operations.push("send");
      if (operations.filter((x) => x === "send").length === 1) socket.close();
      else queueMicrotask(() => socket.frame({ id: frame.id, result: { status: "started" } }));
      return true;
    };
    const client = make(server, {
      createId: () => "stable-id",
      persistSubmission: async () => {
        operations.push("persist");
      },
      acknowledgeSubmission: async () => {
        operations.push("ack");
      },
      onSubmitSent: (submission) => {
        operations.push(`sent:${submission.submission_id}`);
        throw new Error("diagnostics failure");
      },
    });
    await client.connect();
    await client.openSession("s");
    await client.submit({ session_id: "s", text: "hello" });
    expect(operations).toEqual([
      "persist",
      "sent:stable-id",
      "send",
      "sent:stable-id",
      "send",
      "ack",
    ]);
    client.close();
  });

  it("retries a fenced mutation once using the conflict revision and generation", async () => {
    const server = new FakeServer();
    const calls: Frame[] = [];
    server.custom = (socket, frame) => {
      if (frame.method !== "session.mutate") return false;
      calls.push(frame);
      queueMicrotask(() =>
        socket.frame(
          calls.length === 1
            ? {
                id: frame.id,
                error: {
                  code: 4001,
                  message: "revision_conflict",
                  data: { reason: "revision_conflict", revision: 5, execution_generation: 3 },
                },
              }
            : { id: frame.id, result: { revision: calls.length + 4 } },
        ),
      );
      return true;
    };
    const client = make(server, { createId: () => "mutation-id" });
    await client.connect();
    await client.openSession("s");
    await client.mutate("s", "rename", { title: "x" });
    await client.mutate("s", "archive", { archived: true });
    expect(calls.map((c) => c.params.expected_revision)).toEqual([1, 5, 6]);
    expect(calls[1].params.request_id).toBe("mutation-id");
    client.close();
  });

  it("refreshes the generation fence on a stale_generation response and retries only once", async () => {
    const server = new FakeServer();
    const calls: Frame[] = [];
    server.custom = (socket, frame) => {
      if (frame.method !== "session.mutate") return false;
      calls.push(frame);
      queueMicrotask(() =>
        socket.frame({
          id: frame.id,
          error: {
            code: 4001,
            message: "stale_generation",
            data: { reason: "stale_generation", revision: 4, execution_generation: 8 },
          },
        }),
      );
      return true;
    };
    const client = make(server);
    await client.connect();
    await client.openSession("s");
    await expect(client.mutate("s", "model", { model: "model" }, true)).rejects.toThrow(
      "stale_generation",
    );
    expect(calls).toHaveLength(2);
    expect(calls[1].params.expected_revision).toBe(4);
    expect(calls[1].params.expected_generation).toBe(8);
    client.close();
  });
});

describe("branching", () => {
  it("repeats an unanswered branch as the same request, until a turn runs", async () => {
    const server = new FakeServer();
    const calls: Frame[] = [];
    let answers = false;
    server.custom = (socket, frame) => {
      if (frame.method !== "session.mutate") return false;
      calls.push(frame);
      if (!answers) return true;
      const result = { revision: 2, branched_session_id: "copy" };
      queueMicrotask(() => socket.frame({ id: frame.id, result }));
      return true;
    };
    const client = make(server, { requestTimeoutMs: 20 });
    await client.connect();
    await client.openSession("s");
    const branch = (payload = {}) => client.mutate("s", "branch", payload);
    await expect(branch()).rejects.toThrow("timed out");
    // Hermes made the copy, and its other viewers have seen that.
    server.event("session.info", { revision: 2 }, 1);
    answers = true;
    expect(await branch()).toMatchObject({ branched_session_id: "copy" });
    expect(calls[1].params).toEqual(calls[0].params);

    // The first answer ended it, and another name or a new turn asks for another copy.
    answers = false;
    await expect(branch()).rejects.toThrow("timed out");
    await expect(branch({ title: "x" })).rejects.toThrow("timed out");
    server.event("message.start", { execution_generation: 9 }, 2);
    await expect(branch({ title: "x" })).rejects.toThrow("timed out");
    const requests = () => new Set(calls.map((call) => call.params.request_id)).size;
    expect(requests()).toBe(4);

    // By then the owner may have found the copy and gone on in it.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6 * 60_000);
    await expect(branch({ title: "x" })).rejects.toThrow("timed out");
    now.mockRestore();
    expect(requests()).toBe(5);
    client.close();
  });
});

describe("taking a turn back", () => {
  it.each(["revision_conflict", "stale_generation"])(
    "does not repeat a rewind after %s, because the chat has moved on",
    async (reason) => {
      const server = new FakeServer();
      const calls: Frame[] = [];
      server.custom = (socket, frame) => {
        if (frame.method !== "session.mutate") return false;
        calls.push(frame);
        queueMicrotask(() =>
          socket.frame(
            calls.length === 1
              ? {
                  id: frame.id,
                  error: {
                    code: 4001,
                    message: reason,
                    data: { reason, revision: 5, execution_generation: 3 },
                  },
                }
              : { id: frame.id, result: { revision: 6, execution_generation: 4 } },
          ),
        );
        return true;
      };
      const client = make(server);
      await client.connect();
      await client.openSession("s");
      await expect(client.mutate("s", "rewind", { target_message_id: 7 })).rejects.toThrow(reason);
      expect(calls).toHaveLength(1);
      // The next try, after the caller has looked again, is for the chat as it is now.
      await client.mutate("s", "rewind", { target_message_id: 9 });
      expect(calls[1].params).toMatchObject({ expected_revision: 5, expected_generation: 3 });
      client.close();
    },
  );
});

describe("server requests", () => {
  it("answers secure input, declines bridges, rejects unknown requests, and aborts withdrawn input", async () => {
    const server = new FakeServer();
    let cancelSignal: AbortSignal | undefined;
    const client = make(server, {
      requestSecret: async (method, _params, signal) => {
        if (method === "sudo") return "secure-value";
        cancelSignal = signal;
        return new Promise(() => {});
      },
    });
    await client.connect();
    server.socket.frame({ jsonrpc: "2.0", id: "r1", method: "sudo", params: { session_id: "s" } });
    server.socket.frame({ jsonrpc: "2.0", id: "r2", method: "preview.open", params: {} });
    server.socket.frame({ jsonrpc: "2.0", id: "r3", method: "unknown", params: {} });
    server.socket.frame({ jsonrpc: "2.0", id: "r4", method: "secret", params: {} });
    server.socket.event({ type: "request.cancel", payload: { id: "r4" } });
    await until(() => server.socket.sent.some((frame) => frame.id === "r1" && frame.result));
    expect(server.socket.sent.find((f) => f.id === "r1" && f.result)?.result).toEqual({
      value: "secure-value",
    });
    expect(server.socket.sent.find((f) => f.id === "r2" && f.error)?.error.code).toBe(4404);
    expect(server.socket.sent.find((f) => f.id === "r3" && f.error)?.error.code).toBe(-32601);
    expect(cancelSignal?.aborted).toBe(true);
    expect(server.socket.sent.some((f) => f.id === "r4" && (f.error || f.result))).toBe(false);
    client.close();
  });

  it("routes vault.code to requestSecret while still declining desktop vault bridges with 4404", async () => {
    const server = new FakeServer();
    const seen: Array<{ method: string; params: Record<string, unknown> }> = [];
    const client = make(server, {
      requestSecret: async (method, params) => {
        seen.push({ method, params });
        return "654321";
      },
    });
    await client.connect();
    server.socket.frame({
      jsonrpc: "2.0",
      id: "v1",
      method: "vault.code",
      params: { site: "github.com", hint: "6-digit TOTP" },
    });
    server.socket.frame({
      jsonrpc: "2.0",
      id: "v2",
      method: "vault.preview.fill",
      params: { site: "github.com" },
    });
    server.socket.frame({
      jsonrpc: "2.0",
      id: "v3",
      method: "vault.save_login",
      params: {},
    });
    server.socket.frame({
      jsonrpc: "2.0",
      id: "v4",
      method: "vault.unlock_prompt",
      params: {},
    });
    await until(() => server.socket.sent.some((frame) => frame.id === "v1" && frame.result));
    expect(seen).toEqual([
      { method: "vault.code", params: { site: "github.com", hint: "6-digit TOTP" } },
    ]);
    expect(server.socket.sent.find((f) => f.id === "v1" && f.result)?.result).toEqual({
      value: "654321",
    });
    expect(server.socket.sent.find((f) => f.id === "v2" && f.error)?.error.code).toBe(4404);
    expect(server.socket.sent.find((f) => f.id === "v3" && f.error)?.error.code).toBe(4404);
    expect(server.socket.sent.find((f) => f.id === "v4" && f.error)?.error.code).toBe(4404);
    client.close();
  });

  it("aborts inbound secure requests when connect/recovery fails and blocks late replies on old or new sockets", async () => {
    const server = new FakeServer();
    let staleSignal: AbortSignal | undefined;
    let resolveStale!: (value: string) => void;
    let freshSignal: AbortSignal | undefined;
    let resolveFresh!: (value: string) => void;
    const client = make(server, {
      backoff: () => 5000,
      requestSecret: (method, _params, signal) =>
        new Promise((resolve) => {
          if (method === "secret") {
            staleSignal = signal;
            resolveStale = resolve;
          } else {
            freshSignal = signal;
            resolveFresh = resolve;
          }
        }),
    });

    await client.connect();
    await client.openSession("s");

    let failRecovery = true;
    server.custom = (socket, frame) => {
      if (failRecovery && frame.method === "session.events.since") {
        // Inbound server request arrives during the recovery window before recovery rejects.
        socket.frame({
          jsonrpc: "2.0",
          id: "stale-secret",
          method: "secret",
          params: { prompt: "Enter secret" },
        });
        queueMicrotask(() =>
          socket.frame({
            id: frame.id,
            result: { events: "malformed" },
          }),
        );
        return true;
      }
      return false;
    };

    server.socket.close();
    await expect(client.reconnectNow()).rejects.toThrow();
    const retiredSocket = server.socket;
    expect(staleSignal?.aborted).toBe(true);
    expect(retiredSocket.sent.some((f) => f.id === "stale-secret")).toBe(false);

    // Connect a fresh replacement socket, then resolve the stale request late.
    failRecovery = false;
    await client.reconnectNow();
    const freshSocket = server.socket;
    expect(freshSocket).not.toBe(retiredSocket);

    resolveStale("leaked-secret");
    await sleep(20);
    expect(retiredSocket.sent.some((f) => f.id === "stale-secret")).toBe(false);
    expect(freshSocket.sent.some((f) => f.id === "stale-secret")).toBe(false);

    // An intentional secure request on the current connection still works normally.
    freshSocket.frame({
      jsonrpc: "2.0",
      id: "fresh-sudo",
      method: "sudo",
      params: { session_id: "s" },
    });
    await until(() => Boolean(freshSignal));
    expect(freshSignal?.aborted).toBe(false);
    resolveFresh("fresh-value");
    await until(() => freshSocket.sent.some((f) => f.id === "fresh-sudo" && f.result));
    expect(freshSocket.sent.find((f) => f.id === "fresh-sudo" && f.result)?.result).toEqual({
      value: "fresh-value",
    });
    client.close();
  });
});

describe("session.create snapshot adoption", () => {
  it("adopts a complete snapshot from session.create without sending a duplicate session.resume", async () => {
    const server = new FakeServer();
    server.custom = (socket, frame) => {
      if (frame.method === "session.create") {
        socket.frame({
          id: frame.id,
          result: {
            ...snapshot("created-1"),
            subscription_id: "sub-created-1",
            info: { desktop_protocol: "hermes-gateway-v1", model: "gpt-5" },
          },
        });
        return true;
      }
      return false;
    };
    const snapshots: Array<{ id: string; reason: string }> = [];
    const client = make(server, {
      onSnapshot: (id, _snap, reason) => snapshots.push({ id, reason }),
    });
    await client.connect();
    const created = await client.createSession({});
    expect(created.session_id).toBe("created-1");
    expect(snapshots).toEqual([{ id: "created-1", reason: "resume" }]);
    expect(client.getSession("created-1")?.subscription_id).toBe("sub-created-1");

    const opened = await client.openSession("created-1");
    expect(opened.session_id).toBe("created-1");
    expect(server.calls.filter((c) => c.method === "session.resume")).toHaveLength(0);
    client.close();
  });
});
