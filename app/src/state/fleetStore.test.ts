import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  epoch: 1,
  origin: "https://gateway-a.example",
  request: vi.fn(),
  sessions: [] as Array<{ id: string; is_live?: boolean; running?: boolean }>,
  unwatched: vi.fn(async (): Promise<Array<{ id: string; title?: string }>> => []),
}));

vi.mock("./index", () => ({
  appManager: {
    getEndpointEpoch: () => m.epoch,
    getConfiguredOrigin: () => m.origin,
    getState: () => ({ sessions: m.sessions }),
    request: m.request,
    listUnwatchedRunning: m.unwatched,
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
  m.origin = "https://gateway-a.example";
  m.request.mockReset();
  m.sessions = [];
  fleetStore.reset();
});

describe("fleetStore", () => {
  it("aggregates roster, delegation status, and session-scoped pending approvals with AUD-601 metadata", async () => {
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
    expect(snap.lastRefreshAt).toBeTypeOf("number");
    expect(snap.checkedCount).toBe(3);
    expect(snap.totalEligibleCount).toBe(3);
    expect(snap.failedSessionIds).toEqual([]);
    expect(snap.partialCoverage).toBe(false);
    expect(snap.approvalDiscoverySupported).toBe(true);
    expect(snap.sessionCoverage["s-live"]).toMatchObject({ status: "ok", pendingCount: 0 });
    expect(snap.sessionCoverage["s1"]).toMatchObject({ status: "ok", pendingCount: 1 });
    expect(snap.sessionCoverage["s2"]).toMatchObject({ status: "ok", pendingCount: 1 });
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
        origin: "https://gateway-a.example",
        source: "legacy",
        verified: false,
        stale: false,
        lastCheckedAt: snap.lastRefreshAt,
      },
      {
        session_id: "s2",
        prompt_id: "clar-1",
        kind: "clarify",
        question: "Which target?",
        choices: ["ios", "android"],
        origin: "https://gateway-a.example",
        source: "legacy",
        verified: false,
        stale: false,
        lastCheckedAt: snap.lastRefreshAt,
      },
    ]);
    expect(listener).toHaveBeenCalled();
  });

  it("caps each refresh to 12 sessions with bounded concurrency and rotates beyond 12 across refreshes", async () => {
    m.sessions = Array.from({ length: 15 }, (_, idx) => ({
      id: `live-${idx + 1}`,
      is_live: true,
    }));

    let inFlight = 0;
    let peakInFlight = 0;
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "subagent.roster")
        return { sessions: [{ session_id: "live-1", subagents: 1 }] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") {
        inFlight++;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await Promise.resolve();
        inFlight--;
        if (params?.session_id === "live-14") {
          return {
            approvals: [{ request_id: "req-14", command: "echo 14", execution_generation: 2 }],
          };
        }
        return { approvals: [] };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await fleetStore.refresh(m.epoch);

    const firstCalls = m.request.mock.calls.filter(([method]) => method === "approval.pending");
    expect(firstCalls).toHaveLength(12);
    expect(firstCalls[0][1]).toEqual({ session_id: "live-1" });
    expect(firstCalls[11][1]).toEqual({ session_id: "live-12" });
    expect(peakInFlight).toBeLessThanOrEqual(4);

    const snap1 = fleetStore.getSnapshot();
    expect(snap1.checkedCount).toBe(12);
    expect(snap1.totalEligibleCount).toBe(15);
    expect(snap1.partialCoverage).toBe(true);
    expect(snap1.sessionCoverage["live-13"].status).toBe("unchecked");
    expect(snap1.sessionCoverage["live-14"].status).toBe("unchecked");
    expect(snap1.sessionCoverage["live-15"].status).toBe("unchecked");

    // Second refresh rotates window to cover live-13..15 and wraps around
    m.request.mockClear();
    await fleetStore.refresh(m.epoch);
    const secondCalls = m.request.mock.calls.filter(([method]) => method === "approval.pending");
    expect(secondCalls).toHaveLength(12);
    expect(
      secondCalls.slice(0, 3).map(([, p]) => (p as { session_id: string }).session_id),
    ).toEqual(["live-13", "live-14", "live-15"]);

    const snap2 = fleetStore.getSnapshot();
    expect(snap2.checkedCount).toBe(15);
    expect(snap2.totalEligibleCount).toBe(15);
    expect(snap2.partialCoverage).toBe(false);
    expect(snap2.pendingApprovals.map((a) => a.session_id)).toEqual(["live-14"]);
  });

  it("AUD-622 probe: preserves T stale pending items and error when S succeeds and T fails, then clears on retrySessions", async () => {
    m.sessions = [
      { id: "S", is_live: true },
      { id: "T", is_live: true },
    ];

    // Initial refresh: T has a pending request, S is empty
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "subagent.roster") return { sessions: [] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") {
        if (params?.session_id === "T") {
          return {
            approvals: [{ request_id: "req-T", command: "deploy.sh", execution_generation: 9 }],
          };
        }
        return { approvals: [] };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await fleetStore.refresh(m.epoch);
    expect(fleetStore.getSnapshot().pendingApprovals).toHaveLength(1);
    const firstCheckedT = fleetStore.getSnapshot().sessionCoverage["T"].lastCheckedAt;
    expect(firstCheckedT).toBeTypeOf("number");

    // Second refresh: S returns empty, T fails -> T's item MUST remain marked stale, error preserved!
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "subagent.roster") return { sessions: [] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") {
        if (params?.session_id === "S") return { approvals: [] };
        if (params?.session_id === "T") throw new Error("Session T read timed out");
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await fleetStore.refresh(m.epoch);
    const partialSnap = fleetStore.getSnapshot();
    expect(partialSnap.partialCoverage).toBe(true);
    expect(partialSnap.checkedCount).toBe(1);
    expect(partialSnap.totalEligibleCount).toBe(2);
    expect(partialSnap.failedSessionIds).toEqual(["T"]);
    expect(partialSnap.error).toBe("Session T read timed out");
    expect(partialSnap.sessionCoverage["S"]).toMatchObject({ status: "ok", pendingCount: 0 });
    expect(partialSnap.sessionCoverage["T"]).toMatchObject({
      status: "error",
      error: "Session T read timed out",
      lastCheckedAt: firstCheckedT,
      pendingCount: 1,
    });
    expect(partialSnap.pendingApprovals).toHaveLength(1);
    expect(partialSnap.pendingApprovals[0]).toMatchObject({
      session_id: "T",
      prompt_id: "req-T",
      stale: true,
      execution_generation: 9,
    });

    // Targeted retry for T confirms T is now empty -> stale item cleared, error cleared!
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "approval.pending" && params?.session_id === "T") {
        return { approvals: [] };
      }
      throw new Error(`Unexpected call ${method}`);
    });

    await fleetStore.retrySessions(["T"], m.epoch);
    const recoveredSnap = fleetStore.getSnapshot();
    expect(recoveredSnap.partialCoverage).toBe(false);
    expect(recoveredSnap.checkedCount).toBe(2);
    expect(recoveredSnap.failedSessionIds).toEqual([]);
    expect(recoveredSnap.error).toBeNull();
    expect(recoveredSnap.pendingApprovals).toEqual([]);
    expect(recoveredSnap.sessionCoverage["T"].status).toBe("ok");
  });

  it("handles offline refresh, partial retry retention, and removed sessions", async () => {
    m.sessions = [
      { id: "s1", is_live: true },
      { id: "s2", is_live: true },
    ];
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "subagent.roster") return { sessions: [] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") {
        if (params?.session_id === "s1") {
          return { approvals: [{ request_id: "p1", command: "ls" }] };
        }
        return { approvals: [{ request_id: "p2", command: "pwd" }] };
      }
      return {};
    });

    await fleetStore.refresh(m.epoch);
    expect(fleetStore.getSnapshot().pendingApprovals).toHaveLength(2);

    // Gateway goes offline -> all calls reject; both items preserved as stale, error surfaced
    m.request.mockRejectedValue(new Error("Gateway unreachable"));
    await fleetStore.refresh(m.epoch);
    const offlineSnap = fleetStore.getSnapshot();
    expect(offlineSnap.error).toBe("Gateway unreachable");
    expect(offlineSnap.partialCoverage).toBe(true);
    expect(offlineSnap.failedSessionIds).toEqual(["s1", "s2"]);
    expect(offlineSnap.pendingApprovals.every((a) => a.stale === true)).toBe(true);

    // Retry only s1 succeeds while s2 remains failed -> error & partialCoverage remain for s2
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "approval.pending" && params?.session_id === "s1") {
        return { approvals: [] };
      }
      throw new Error("Still unreachable");
    });
    await fleetStore.retrySessions(["s1"], m.epoch);
    const midSnap = fleetStore.getSnapshot();
    expect(midSnap.checkedCount).toBe(1);
    expect(midSnap.failedSessionIds).toEqual(["s2"]);
    expect(midSnap.partialCoverage).toBe(true);
    expect(midSnap.error).toBe("Gateway unreachable");
    expect(midSnap.pendingApprovals.map((a) => a.session_id)).toEqual(["s2"]);

    // s2 is removed from sessions/roster -> coverage and stale item for s2 are pruned cleanly
    m.sessions = [{ id: "s1", is_live: true }];
    m.request.mockImplementation(async (method: string) => {
      if (method === "subagent.roster") return { sessions: [] };
      if (method === "delegation.status") return { paused: false, active: [] };
      if (method === "approval.pending") return { approvals: [] };
      return {};
    });
    await fleetStore.refresh(m.epoch);
    const prunedSnap = fleetStore.getSnapshot();
    expect(prunedSnap.totalEligibleCount).toBe(1);
    expect(prunedSnap.checkedCount).toBe(1);
    expect(prunedSnap.partialCoverage).toBe(false);
    expect(prunedSnap.sessionCoverage["s2"]).toBeUndefined();
    expect(prunedSnap.pendingApprovals).toEqual([]);
    expect(prunedSnap.error).toBeNull();
  });

  it("capability-gates legacy approval.pending on -32601 unsupported errors without calling again in same epoch", async () => {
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
      if (method === "approval.pending") throw unsupported;
      throw unsupported;
    });

    await fleetStore.refresh(m.epoch);
    const snap = fleetStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.approvalDiscoverySupported).toBe(false);
    expect(snap.checkedCount).toBe(0);
    expect(snap.totalEligibleCount).toBe(1);
    expect(snap.partialCoverage).toBe(true);
    expect(snap.sessionCoverage["s1"].status).toBe("unchecked");
    expect(snap.activeSubagents).toBe(2);
    expect(snap.maxConcurrent).toBe(4);
    expect(snap.roster).toEqual({});

    // Second refresh in same epoch must NOT re-call approval.pending
    m.request.mockClear();
    await fleetStore.refresh(m.epoch);
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", expect.anything());
  });

  it("fences refresh and retrySessions responses by endpoint epoch", async () => {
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

    // Fence retrySessions by epoch
    const retryGate = deferred<{ approvals: Array<{ request_id: string; command: string }> }>();
    fleetStore.reset();
    m.request.mockReset();
    const epoch3 = m.epoch;
    m.request.mockImplementation((method: string) => {
      if (method === "approval.pending") return retryGate.promise;
      return Promise.resolve({});
    });
    const retryPending = fleetStore.retrySessions(["s-live"], epoch3);
    m.epoch++;
    retryGate.resolve({ approvals: [{ request_id: "stale-retry", command: "id" }] });
    await retryPending;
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

  it("caps retrySessions to 12 chats, skips when refresh is in flight, and preserves rosterFailed", async () => {
    const many = Array.from({ length: 16 }, (_, i) => ({
      session_id: `s${String(i).padStart(2, "0")}`,
      subagents: 0,
      processes: 0,
    }));
    m.request.mockImplementation((method: string) => {
      if (method === "subagent.roster") return Promise.resolve({ sessions: many });
      if (method === "delegation.status") return Promise.resolve({ paused: false, active: [] });
      if (method === "approval.pending") return Promise.resolve({ approvals: [] });
      return Promise.resolve({});
    });
    await fleetStore.refresh(m.epoch);

    m.request.mockClear();
    await fleetStore.retrySessions(
      many.map((row) => row.session_id),
      m.epoch,
    );
    expect(m.request).toHaveBeenCalledTimes(12);

    // Preserve rosterFailed and partialCoverage across retrySessions
    m.request.mockImplementation((method: string) => {
      if (method === "subagent.roster") return Promise.reject(new Error("Roster down"));
      if (method === "delegation.status") return Promise.resolve({ paused: false, active: [] });
      if (method === "approval.pending") return Promise.resolve({ approvals: [] });
      return Promise.resolve({});
    });
    await fleetStore.refresh(m.epoch);
    expect(fleetStore.getSnapshot().rosterFailed).toBe(true);
    expect(fleetStore.getSnapshot().partialCoverage).toBe(true);

    m.request.mockImplementation((method: string) => {
      if (method === "approval.pending") return Promise.resolve({ approvals: [] });
      return Promise.resolve({});
    });
    await fleetStore.retrySessions(["s00"], m.epoch);
    expect(fleetStore.getSnapshot().rosterFailed).toBe(true);
    expect(fleetStore.getSnapshot().partialCoverage).toBe(true);
    expect(fleetStore.getSnapshot().error).toBe("Roster down");

    // Ignore retrySessions while a refresh is already in flight
    const gate = deferred<{ sessions: Array<{ session_id: string }> }>();
    m.request.mockImplementation((method: string) => {
      if (method === "subagent.roster") return gate.promise;
      if (method === "delegation.status") return Promise.resolve({ paused: false, active: [] });
      if (method === "approval.pending") return Promise.resolve({ approvals: [] });
      return Promise.resolve({});
    });
    const inFlight = fleetStore.refresh(m.epoch);
    m.request.mockClear();
    await fleetStore.retrySessions(["s01"], m.epoch);
    expect(m.request).not.toHaveBeenCalledWith("approval.pending", expect.anything());
    gate.resolve({ sessions: many });
    await inFlight;
  });
});

describe("approvals in chats without live events", () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `s${String(i).padStart(2, "0")}`, title: "Chat" }));
  const asked = () => m.request.mock.calls.map(([, params]) => params.session_id);
  beforeEach(() => m.unwatched.mockReset());

  it("asks at most twelve chats at a time and reaches every chat in turn", async () => {
    m.unwatched.mockImplementation(async () => ids(30));
    m.request.mockResolvedValue({ approvals: [] });
    const seen = new Set<string>();
    for (let check = 0; check < 3; check++) {
      m.request.mockClear();
      const found = await fleetStore.findUnwatchedApprovals(m.epoch);
      expect(found?.running).toHaveLength(30);
      expect(m.request).toHaveBeenCalledTimes(12);
      for (const id of asked()) seen.add(id);
    }
    expect(seen.size).toBe(30);
  });

  it("returns what each chat waits for, and leaves out a chat that did not answer", async () => {
    m.unwatched.mockResolvedValue([
      { id: "b", title: "Backup" },
      { id: "a", title: "Audit" },
      { id: "c", title: "Cleanup" },
    ]);
    m.request.mockImplementation(async (_method: string, { session_id }: any) => {
      if (session_id === "a") throw new Error("Timed out");
      if (session_id === "c") return {};
      return { approvals: [{ request_id: "p", command: "rm -r build" }] };
    });
    const found = await fleetStore.findUnwatchedApprovals(m.epoch);
    expect(found?.running).toEqual(["a", "b", "c"]);
    expect(found?.answers).toMatchObject([
      { sessionId: "b", title: "Backup", approvals: [{ prompt_id: "p" }] },
    ]);
    expect(fleetStore.getSnapshot().approvalDiscoverySupported).not.toBe(false);
  });

  it("stops asking a gateway that cannot list approvals, until another one is used", async () => {
    m.unwatched.mockResolvedValue(ids(1));
    m.request.mockRejectedValue(Object.assign(new Error("Method not found"), { code: -32601 }));
    expect(await fleetStore.findUnwatchedApprovals(m.epoch)).toBeNull();
    expect(fleetStore.getSnapshot().approvalDiscoverySupported).toBe(false);
    expect(await fleetStore.findUnwatchedApprovals(m.epoch)).toBeNull();
    expect(m.unwatched).toHaveBeenCalledOnce();
    expect(m.request).toHaveBeenCalledOnce();
    fleetStore.reset();
    m.request.mockResolvedValue({ approvals: [] });
    expect(await fleetStore.findUnwatchedApprovals(m.epoch)).not.toBeNull();
  });

  it("drops answers that arrive after the gateway changed", async () => {
    const answer = deferred();
    m.unwatched.mockResolvedValue(ids(1));
    m.request.mockReturnValue(answer.promise);
    const check = fleetStore.findUnwatchedApprovals(m.epoch);
    await vi.waitFor(() => expect(m.request).toHaveBeenCalledOnce());
    m.epoch++;
    answer.resolve({ approvals: [{ request_id: "p" }] });
    expect(await check).toBeNull();
  });
});
