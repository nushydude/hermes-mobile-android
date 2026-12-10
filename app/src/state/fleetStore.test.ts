import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  epoch: 1,
  request: vi.fn(),
  sessions: [] as Array<{ id: string; is_live?: boolean; running?: boolean }>,
}));

vi.mock("./index", () => ({
  appManager: {
    getEndpointEpoch: () => m.epoch,
    getState: () => ({ sessions: m.sessions }),
    request: m.request,
  },
}));

import { fleetStore } from "./fleetStore";

const deferred = <T = unknown>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  m.epoch++;
  m.request.mockReset();
  m.sessions = [];
  fleetStore.reset();
});

describe("fleetStore", () => {
  it("aggregates roster, delegation status, and session-scoped pending approvals with fallback session_id binding", async () => {
    const listener = vi.fn();
    const unsub = fleetStore.subscribe(listener);

    m.sessions = [
      { id: "s-live", is_live: true },
      { id: "s1", running: true },
      { id: "s-idle", is_live: false, running: false },
      { id: "creating:tmp", running: true },
    ];

    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "subagent.roster") {
        return {
          sessions: [
            { session_id: "s1", subagents: 2, background: 1 },
            { session_id: "s2", subagents: 1, processes: 3 },
          ],
        };
      }
      if (method === "delegation.status") {
        return {
          active: [{ subagent_id: "c1" }, { subagent_id: "c2" }, { subagent_id: "c3" }],
          paused: true,
          max_spawn_depth: 2,
          max_concurrent_children: 6,
        };
      }
      if (method === "approval.pending") {
        const sid = params?.session_id;
        if (sid === "s-live") {
          return { approvals: [] };
        }
        if (sid === "s1") {
          // Contract PendingApproval rows do NOT include session_id
          return {
            approvals: [
              {
                request_id: "req-1",
                command: "rm -rf build",
                description: "Remove build dir",
                choices: ["once", "deny"],
                execution_generation: 4,
              },
            ],
          };
        }
        if (sid === "s2") {
          return {
            approvals: [
              {
                prompt_id: "clar-1",
                kind: "clarify",
                question: "Which target?",
                choices: ["ios", "android"],
              },
            ],
          };
        }
        throw new Error(`Unexpected approval.pending session_id: ${String(sid)}`);
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await fleetStore.refresh(m.epoch);
    unsub();

    expect(m.request).toHaveBeenCalledWith("approval.pending", { session_id: "s-live" });
    expect(m.request).toHaveBeenCalledWith("approval.pending", { session_id: "s1" });
    expect(m.request).toHaveBeenCalledWith("approval.pending", { session_id: "s2" });
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", {});
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", { session_id: "s-idle" });
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", { session_id: "creating:tmp" });

    const snap = fleetStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.lastUpdatedAt).toBeTypeOf("number");
    expect(snap.roster).toEqual({
      s1: { subagents: 2, processes: 1 },
      s2: { subagents: 1, processes: 3 },
    });
    expect(snap.activeSubagents).toBe(3);
    expect(snap.activeProcesses).toBe(4);
    expect(snap.delegationPaused).toBe(true);
    expect(snap.maxConcurrent).toBe(6);
    expect(snap.pendingApprovals).toEqual([
      {
        session_id: "s1",
        prompt_id: "req-1",
        kind: "approval",
        command: "rm -rf build",
        description: "Remove build dir",
        choices: ["once", "deny"],
        execution_generation: 4,
      },
      {
        session_id: "s2",
        prompt_id: "clar-1",
        kind: "clarify",
        question: "Which target?",
        choices: ["ios", "android"],
      },
    ]);
    expect(listener).toHaveBeenCalled();
  });

  it("caps session-scoped approval.pending queries to 12 sessions", async () => {
    m.sessions = Array.from({ length: 15 }, (_, idx) => ({
      id: `live-${idx + 1}`,
      is_live: true,
    }));

    m.request.mockImplementation(async (method: string) => {
      if (method === "subagent.roster")
        return { sessions: [{ session_id: "roster-1", subagents: 1 }] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") return { approvals: [] };
      throw new Error(`Unexpected method ${method}`);
    });

    await fleetStore.refresh(m.epoch);

    const approvalCalls = m.request.mock.calls.filter(([method]) => method === "approval.pending");
    expect(approvalCalls).toHaveLength(12);
    expect(approvalCalls[0][1]).toEqual({ session_id: "live-1" });
    expect(approvalCalls[11][1]).toEqual({ session_id: "live-12" });
  });

  it("handles graceful partial RPC failure and silently ignores -32601 unsupported errors", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });
    m.sessions = [{ id: "s1", running: true }];

    m.request.mockImplementation(async (method: string) => {
      if (method === "subagent.roster") throw unsupported;
      if (method === "delegation.status") {
        return {
          active: [{ subagent_id: "c1" }, { subagent_id: "c2" }],
          paused: false,
          max_concurrent_children: 4,
        };
      }
      if (method === "approval.pending") throw new Error("Temporary timeout");
      throw unsupported;
    });

    await fleetStore.refresh(m.epoch);
    const snap = fleetStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.activeSubagents).toBe(2);
    expect(snap.maxConcurrent).toBe(4);
    expect(snap.roster).toEqual({});

    // When all calls fail with non-unsupported errors, error is surfaced
    m.request.mockRejectedValue(new Error("Gateway unreachable"));
    await fleetStore.refresh(m.epoch);
    expect(fleetStore.getSnapshot().error).toBe("Gateway unreachable");
    expect(fleetStore.getSnapshot().refreshing).toBe(false);
  });

  it("fences refresh responses by endpoint epoch across roster and approval.pending phases", async () => {
    const gate = deferred<{ sessions: Array<{ session_id: string; subagents: number }> }>();
    const epoch = m.epoch;

    m.request.mockImplementation((method: string) => {
      if (method === "subagent.roster") return gate.promise;
      return Promise.resolve({});
    });

    const pending = fleetStore.refresh(epoch);
    expect(fleetStore.getSnapshot().refreshing).toBe(true);

    m.epoch++;
    gate.resolve({ sessions: [{ session_id: "stale", subagents: 5 }] });
    await pending;

    expect(fleetStore.getSnapshot().roster).toEqual({});
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", expect.anything());

    // Fence during phase 2 (approval.pending in flight)
    fleetStore.reset();
    m.request.mockReset();
    const approvalGate = deferred<{ approvals: Array<{ request_id: string; command: string }> }>();
    const epoch2 = m.epoch;
    m.sessions = [{ id: "s-live", is_live: true }];

    m.request.mockImplementation((method: string) => {
      if (method === "subagent.roster") return Promise.resolve({ sessions: [] });
      if (method === "delegation.status") return Promise.resolve({ paused: false, active: [] });
      if (method === "approval.pending") return approvalGate.promise;
      return Promise.resolve({});
    });

    const pending2 = fleetStore.refresh(epoch2);
    await vi.waitFor(() => {
      expect(m.request).toHaveBeenCalledWith("approval.pending", { session_id: "s-live" });
    });

    m.epoch++;
    approvalGate.resolve({ approvals: [{ request_id: "stale-req", command: "ls" }] });
    await pending2;

    expect(fleetStore.getSnapshot().pendingApprovals).toEqual([]);
  });

  it("toggles delegation pause via delegation.pause RPC and fences by epoch", async () => {
    m.request.mockResolvedValueOnce({ paused: true });
    await fleetStore.toggleDelegationPause(true, m.epoch);
    expect(m.request).toHaveBeenCalledWith("delegation.pause", { paused: true });
    expect(fleetStore.getSnapshot().delegationPaused).toBe(true);

    // Stale epoch before call does not send RPC
    await fleetStore.toggleDelegationPause(false, m.epoch - 1);
    expect(m.request).toHaveBeenCalledTimes(1);
    expect(fleetStore.getSnapshot().delegationPaused).toBe(true);

    // Stale epoch after call does not mutate state
    const gate = deferred<{ paused: boolean }>();
    const epoch = m.epoch;
    m.request.mockReturnValueOnce(gate.promise);
    const pending = fleetStore.toggleDelegationPause(false, epoch);
    m.epoch++;
    gate.resolve({ paused: false });
    await pending;
    expect(fleetStore.getSnapshot().delegationPaused).toBe(true);
  });

  it("deduplicates markApprovalReceived per (epoch, sessionId, requestId) and clears on reset", () => {
    m.request.mockResolvedValue({ acknowledged: true });
    const epoch = m.epoch;

    fleetStore.markApprovalReceived("s1", "req-1", epoch);
    fleetStore.markApprovalReceived("s1", "req-1", epoch);
    fleetStore.markApprovalReceived("s1", "req-2", epoch);
    fleetStore.markApprovalReceived("s2", "req-1", epoch);

    expect(m.request).toHaveBeenCalledTimes(3);
    expect(m.request).toHaveBeenNthCalledWith(1, "approval.received", {
      session_id: "s1",
      request_id: "req-1",
    });

    // Stale epoch is ignored
    fleetStore.markApprovalReceived("s1", "req-3", epoch - 1);
    expect(m.request).toHaveBeenCalledTimes(3);

    // New epoch allows re-sending for same (sessionId, requestId)
    m.epoch++;
    fleetStore.markApprovalReceived("s1", "req-1", m.epoch);
    expect(m.request).toHaveBeenCalledTimes(4);

    // reset() clears deduplication cache
    fleetStore.reset();
    fleetStore.markApprovalReceived("s1", "req-1", m.epoch);
    expect(m.request).toHaveBeenCalledTimes(5);
  });
});
