import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeServer, until, type Frame } from "../../../packages/hermes-protocol/test/fake-gateway";
import { deliverySummary, timeline, waitingIn } from "../components/deliveryText";
import type { DeliveryStep } from "../types";
import {
  endWithoutAnswer,
  joinDeliveries,
  mayHaveArrived,
  noteDelivery,
  receiptStep,
  startDelivery,
} from "./deliveries";
import { emptyChat } from "./reducer";

// The real client and the real manager, with a gateway whose connection can be cut at any point.
const m = vi.hoisted(() => ({
  db: null as any,
  secure: new Map<string, string>(),
  server: null as any,
  reachable: true,
}));
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: async () => ({
    execAsync: async (sql: string) => m.db.exec(sql),
    runAsync: async (sql: string, ...args: any[]) => m.db.prepare(sql).run(...args),
    getFirstAsync: async (sql: string, ...args: any[]) => m.db.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql: string, ...args: any[]) => m.db.prepare(sql).all(...args),
  }),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => m.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void m.secure.set(key, value),
  deleteItemAsync: async (key: string) => void m.secure.delete(key),
}));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => undefined } }));
vi.mock("@react-native-community/netinfo", () => ({
  default: { addEventListener: () => undefined },
}));
vi.mock("../notifications", () => ({
  notifyEvent: async () => {},
  reconcileSnapshot: async () => {},
  alertSecureRequest: () => () => {},
}));
vi.mock("./vpnStatus", () => ({ vpnStatus: null }));
vi.mock("../components/placeVisitsNative", () => ({ placeVisitsNative: null }));
vi.mock("@hermes-mobile/protocol", async (original) => {
  const real = await original<typeof import("@hermes-mobile/protocol")>();
  return {
    ...real,
    CanonicalClient: class extends real.CanonicalClient {
      constructor(options: any) {
        super({
          ...options,
          fetch: async (...args: Parameters<typeof fetch>) => {
            if (!m.reachable) throw new TypeError("Network request failed");
            return m.server.fetch(...args);
          },
          socketFactory: m.server.factory,
          connectTimeoutMs: 100,
          heartbeatIntervalMs: 0,
          backoff: () => 5,
        });
      }
    },
  };
});

const { AppManager } = await import("./index");

describe("a message when the connection drops", () => {
  let server: FakeServer;
  /** Refuses the next message, as a gateway that shuts down does before it looks at the ID. */
  let refuse: boolean;
  /** What the gateway accepted, by submission ID. It answers the same ID with the same receipt. */
  let admitted: Map<string, string>;
  let cut: "before" | "after" | null;
  let manager: InstanceType<typeof AppManager>;
  const start = async () => {
    manager = new AppManager();
    await manager.initialize();
  };
  const connected = () => until(() => manager.getState().connection === "ready");
  const lost = () => until(() => manager.getState().connection !== "ready");
  const deliveries = () => manager.getState().chats.s.deliveries!;
  const steps = () => deliveries().map((entry) => entry.steps.map(({ step }) => step));
  const summary = (n = -1) => {
    const { connection, outbox, queuedEdits, chats } = manager.getState();
    return deliverySummary(deliveries().at(n)!, {
      connected: connection === "ready",
      waiting: waitingIn(outbox, queuedEdits, "s"),
      pending: chats.s.pending,
    });
  };
  beforeEach(async () => {
    m.db = new DatabaseSync(":memory:");
    m.secure.set(
      "hermes.config.v1",
      JSON.stringify({ version: 1, origin: "https://pc.test", token: "hidden" }),
    );
    m.reachable = true;
    m.server = server = new FakeServer();
    admitted = new Map();
    cut = null;
    refuse = false;
    server.custom = (socket, { id, method, params }: Frame) => {
      const drop = () => {
        cut = null;
        m.reachable = false;
        socket.close();
        return true;
      };
      if (method === "session.steer") return cut ? drop() : false;
      if (method !== "prompt.submit") return false;
      if (refuse) {
        const error = { code: -32000, message: "runtime_draining", data: {} };
        queueMicrotask(() => socket.frame({ jsonrpc: "2.0", id, error }));
        return true;
      }
      if (cut === "before") return drop();
      if (!admitted.has(params.submission_id)) admitted.set(params.submission_id, params.text);
      if (cut === "after") return drop();
      const admission_id = `admission-${[...admitted.keys()].indexOf(params.submission_id)}`;
      const result = { status: "queued", admission_id };
      queueMicrotask(() => socket.frame({ jsonrpc: "2.0", id, result }));
      return true;
    };
    await start();
    await connected();
    await manager.openSession("s");
    return () => manager.dispose();
  });

  it.each(["before", "after"] as const)(
    "is sent once when it drops %s Hermes accepts it",
    async (when) => {
      await manager.send("s", "First");
      await until(() => steps()[0].at(-1) === "confirmed");
      expect(summary()).toMatchObject({ label: "Confirmed by Hermes", check: true });

      cut = when;
      await manager.send("s", "Second");
      await lost();
      await manager.send("s", "Third");
      expect(steps()).toEqual([["saved", "sent", "confirmed"], ["saved", "sent"], ["saved"]]);
      // The phone cannot tell whether it arrived, so it does not say that it did not.
      expect(summary(1)).toMatchObject({ label: "Delivery unknown", warning: true });
      expect(summary(1).next).toContain("does not run twice");
      expect(summary(2)).toMatchObject({ label: "Waiting to be sent", warning: false });
      expect(summary(2).next).toContain("did not run yet");
      expect([...admitted.values()]).toEqual(when === "after" ? ["First", "Second"] : ["First"]);

      m.reachable = true;
      await until(() => !manager.getState().outbox.length);
      expect([...admitted.values()]).toEqual(["First", "Second", "Third"]);
      expect(steps()).toEqual([
        ["saved", "sent", "confirmed"],
        ["saved", "sent", "sent", "confirmed"],
        ["saved", "sent", "confirmed"],
      ]);
      expect(deliveries().map((entry) => entry.admission_id)).toEqual([
        "admission-0",
        "admission-1",
        "admission-2",
      ]);
    },
  );

  it("knows after a crash that a message may have arrived", async () => {
    cut = "after";
    await manager.send("s", "Second");
    await lost();
    // The app ends here, with what storage holds now.
    const rows = m.db.prepare("SELECT key, value FROM app_cache").all();
    manager.dispose();
    await new Promise((resolve) => setTimeout(resolve, 30));
    m.db = new DatabaseSync(":memory:");
    m.db.exec("CREATE TABLE app_cache (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)");
    for (const { key, value } of rows)
      m.db.prepare("INSERT INTO app_cache VALUES (?, ?)").run(key, value);
    await start();
    expect(steps()).toEqual([["saved", "sent"]]);
    expect(summary()).toMatchObject({ label: "Delivery unknown", warning: true });
    m.reachable = true;
    manager.retryConnection();
    await until(() => !manager.getState().outbox.length);
    expect([...admitted.values()]).toEqual(["Second"]);
    expect(steps()[0].at(-1)).toBe("confirmed");
  });

  it("does not say that a message did not run because its second copy was refused", async () => {
    cut = "after";
    await manager.send("s", "Second");
    await lost();
    refuse = true;
    m.reachable = true;
    await until(() => !!manager.getState().outbox[0]?.error);
    expect(steps()).toEqual([["saved", "sent", "sent", "refused"]]);
    expect(manager.getState().outbox[0].error).toContain("may have arrived before");
    expect(summary()).toMatchObject({ label: "Delivery unknown", retry: true });
    refuse = false;
    await manager.retryOutbox(manager.getState().outbox[0].submission_id);
    await until(() => !manager.getState().outbox.length);
    expect([...admitted.values()]).toEqual(["Second"]);
    expect(steps()[0].at(-1)).toBe("confirmed");
  });

  it("ends once, and only its own answer ends it", async () => {
    await manager.send("s", "First");
    await manager.send("s", "Second");
    await until(() => steps()[1]?.at(-1) === "confirmed");
    const [first, second] = deliveries();
    let seq = 100;
    const event = (type: string, payload: object, admission_id?: string) =>
      server.socket.event({
        type,
        payload: { ...payload, admission_id },
        seq: ++seq,
        session_id: "s",
        replay_epoch: "epoch",
        execution_generation: 2,
        admission_id,
      });
    const complete = (admission_id: string, payload: object) =>
      event("message.complete", payload, admission_id);
    event("message.start", {});
    event("message.delta", { text: "Working on it" });
    await until(() => manager.getState().chats.s.liveText === "Working on it");
    // Hermes ends a message that somebody takes out of the queue in the same way as an answer.
    complete(second.admission_id!, { text: "", content: "", outcome: "cancelled" });
    await until(() => steps()[1].at(-1) !== "confirmed");
    expect(steps()[1].at(-1)).toBe("withdrawn");
    expect(manager.getState().chats.s).toMatchObject({ running: true, liveText: "Working on it" });
    expect(manager.getState().chats.s.messages).toEqual([]);

    complete(first.admission_id!, {
      text: "Done",
      status: "complete",
      outcome: "completed",
      persisted_turn: { submission_id: first.id },
    });
    await until(() => steps()[0].at(-1) === "finished");
    expect(steps()[0]).toEqual(["saved", "sent", "confirmed", "finished"]);
    expect(manager.getState().chats.s.running).toBe(false);
  });

  it("never repeats a steer, and says that it may have arrived", async () => {
    cut = "before";
    await expect(manager.steer("s", "Use blue")).rejects.toThrow();
    expect(steps()).toEqual([["sent", "unanswered"]]);
    expect(summary()).toMatchObject({ label: "Delivery unknown", warning: true });
    m.reachable = true;
    await connected();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(server.calls.filter((call) => call.method === "session.steer")).toHaveLength(1);
    expect(admitted.size).toBe(0);
  });
});

describe("the record of a message", () => {
  const chat = (...steps: DeliveryStep[]) =>
    steps
      .slice(1)
      .reduce(
        (now, step) => noteDelivery(now, "a", step),
        startDelivery(emptyChat(), { id: "a", kind: "message", text: " Hello " }, steps[0], 1),
      );
  const now = (steps: DeliveryStep[], item?: object, pending: unknown[] = []) =>
    deliverySummary(chat(...steps).deliveries![0], {
      connected: true,
      waiting: item ? [{ submission_id: "a", ...item }] : [],
      pending,
    });

  it("stays small", () => {
    let many = emptyChat();
    for (let n = 0; n < 30; n++)
      many = startDelivery(many, { id: `${n}`, kind: "message", text: "x".repeat(9999) }, "saved");
    for (let n = 0; n < 30; n++) many = noteDelivery(many, "29", "sent", {}, n);
    expect(many.deliveries!.map((entry) => entry.id)).toEqual(
      Array.from({ length: 20 }, (_, n) => `${n + 10}`),
    );
    const last = many.deliveries!.at(-1)!;
    expect(last.text).toHaveLength(200);
    expect(last.steps).toHaveLength(12);
    expect([last.steps[0].step, last.steps.at(-1)!.at]).toEqual(["saved", 29]);
    expect(noteDelivery(many, "unknown", "sent")).toBe(many);
  });

  it("keeps one entry for each message when two chats become one", () => {
    const at = (id: string, time: number) =>
      startDelivery(emptyChat(), { id, kind: "message", text: id }, "saved", time).deliveries!;
    expect(
      joinDeliveries([...at("a", 1), ...at("c", 3)], [...at("a", 1), ...at("b", 2)]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("says which message is safe to send again", () => {
    const error = "The gateway did not confirm it.";
    expect(now(["saved", "sent", "unanswered"], { error })).toMatchObject({
      label: "Delivery unknown",
      retry: true,
    });
    expect(now(["saved", "held"], { error: "Hermes could not open this chat." })).toMatchObject({
      label: "Not sent",
      next: "Hermes could not open this chat. It did not run.",
      retry: true,
    });
    expect(now(["saved", "sent", "refused"], { error, reason: "not_found" }).retry).toBe(false);
    // Discarding does not take back a copy that had left.
    expect(now(["saved", "sent", "unanswered", "discarded"]).warning).toBe(true);
    expect(now(["saved", "discarded"]).next).toBe("It does not run.");
    // Hermes answered only one of the two copies.
    expect(now(["saved", "sent", "sent", "refused"], { error })).toMatchObject({
      label: "Delivery unknown",
      retry: true,
    });
    const lost = noteDelivery(chat("saved", "sent", "confirmed", "lost"), "a", "discarded", {
      detail: "It may have run in part.",
    });
    expect(
      deliverySummary(lost.deliveries![0], { connected: true, waiting: [], pending: [] }).next,
    ).toBe("It may have run in part.");
    expect(now(["saved", "sent", "confirmed", "lost"])).toMatchObject({ warning: true });
  });

  it("notices when Hermes loses track of a message that it had confirmed", () => {
    const { deliveries } = noteDelivery(chat("saved", "sent"), "a", "confirmed", {
      admission_id: "admission-1",
    });
    const summary = (status: string) =>
      deliverySummary(deliveries![0], {
        connected: true,
        waiting: [],
        pending: [{ admission_id: "admission-1", status }],
      });
    expect(summary("queued").warning).toBe(false);
    expect(summary("unknown")).toMatchObject({ label: "Hermes lost track of it", check: true });
  });

  it("reads the receipts of Hermes", () => {
    const step = (status: string, outcome: string | null = null, steer_evidence?: string) =>
      receiptStep({ status, outcome, steer_evidence });
    expect(step("queued")).toEqual({ step: "confirmed", detail: "It waits in the queue." });
    expect(step("unknown")).toEqual({ step: "lost" });
    expect(step("terminal", "completed")).toEqual({ step: "finished" });
    expect(step("terminal", "cancelled")).toEqual({ step: "withdrawn" });
    expect(step("terminal", "failed").detail).toContain("error");
    expect(step("terminal", "interrupted", "needs_confirmation").detail).toContain("may not have");
    expect(() => step("")).toThrow("no receipt");
    // The same answer again only has a newer time.
    const { detail } = step("queued");
    const asked = [5, 6].reduce(
      (value, at) => noteDelivery(value, "a", "confirmed", { detail }, at),
      chat("saved", "sent", "confirmed"),
    );
    expect(asked.deliveries![0].steps.slice(2)).toMatchObject([
      { step: "confirmed" },
      { step: "confirmed", at: 6 },
    ]);
  });

  it("tells the end of an answer from that of a message without one", () => {
    const end = (payload: object, type = "message.complete") => endWithoutAnswer({ type, payload });
    expect(end({ text: "", outcome: "cancelled" })).toBe("withdrawn");
    expect(end({ text: "", outcome: "steered" })).toBe("steered");
    // An answer that was stopped is "cancelled" too.
    expect(end({ text: "Half", outcome: "cancelled", status: "interrupted" })).toBeUndefined();
    expect(end({ text: "Done" })).toBeUndefined();
    expect(end({ outcome: "cancelled" }, "subagent.complete")).toBeUndefined();
  });

  it("tells one thing once, with the reason if there is one", () => {
    const add = (value: ReturnType<typeof chat>, step: DeliveryStep, detail?: string) =>
      noteDelivery(value, "a", step, { detail });
    const last = (value: ReturnType<typeof chat>) =>
      value.deliveries![0].steps.slice(3).map(({ step, detail }) => [step, detail]);
    const confirmed = chat("saved", "sent", "confirmed");
    const detail = "Your edit took its place.";
    expect(last(add(add(confirmed, "withdrawn"), "withdrawn", detail))).toEqual([
      ["withdrawn", detail],
    ]);
    expect(last(add(add(confirmed, "withdrawn", detail), "withdrawn"))).toEqual([
      ["withdrawn", detail],
    ]);
    expect(last(add(add(confirmed, "lost"), "lost"))).toEqual([["lost", undefined]]);
    // It was on its way into an answer that stopped, so it may have been read.
    expect(last(add(add(confirmed, "steered"), "withdrawn"))).toEqual([
      ["steered", undefined],
      ["finished", expect.stringContaining("may not have read")],
    ]);
  });

  it("tells the steps in order", () => {
    const entry = chat("saved", "sent", "sent", "confirmed").deliveries![0];
    expect(timeline(entry).map(({ text }) => text)).toEqual([
      "Saved on this phone",
      "Sent to Hermes",
      "Sent again, as the same message",
      "Confirmed by Hermes",
    ]);
    const { deliveries } = noteDelivery(chat("saved"), "a", "held", { detail: "No room." });
    expect(timeline(deliveries![0]).at(-1)!.text).toBe("Kept on this phone. No room.");
  });

  it("knows when a message may have arrived", () => {
    const open = (...steps: DeliveryStep[]) => mayHaveArrived(chat(...steps).deliveries![0]);
    expect(open("saved")).toBe(false);
    expect(open("saved", "sent")).toBe(true);
    expect(open("saved", "sent", "unanswered", "saved", "held")).toBe(true);
    expect(open("saved", "sent", "sent", "confirmed")).toBe(false);
    expect(open("sent", "resent")).toBe(false);
  });
});
