import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  epoch: 1,
  request: vi.fn(),
}));

vi.mock("./index", () => ({
  appManager: {
    getEndpointEpoch: () => m.epoch,
    request: m.request,
  },
}));

import { projectsStore } from "./projectsStore";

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
  projectsStore.reset();
});

describe("projectsStore", () => {
  it("parses projects, project sessions, and multi-agent groups with driver status", async () => {
    const listener = vi.fn();
    const unsub = projectsStore.subscribe(listener);

    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "projects.list") {
        expect(params).toEqual({});
        return {
          active_id: "proj-1",
          projects: [
            {
              id: "proj-1",
              slug: "hermes-mobile",
              name: "Hermes Mobile",
              primary_path: "/workspace/hermes-mobile",
              archived: false,
              created_at: 1700000000,
            },
            {
              id: "proj-2",
              slug: "gateway",
              name: "Gateway",
              folders: [
                { path: "/workspace/docs", is_primary: false },
                { path: "/workspace/gateway", is_primary: true },
              ],
              created_at: 1700000001,
            },
            {
              id: "proj-archived",
              slug: "old",
              name: "Archived Project",
              archived: true,
              created_at: 1699999999,
            },
          ],
        };
      }
      if (method === "projects.project_sessions") {
        if (params?.project_id === "proj-1") {
          return {
            project: {
              id: "proj-1",
              label: "Hermes Mobile",
              sessionIds: ["s-1", "s-2"],
              previewSessions: [{ id: "s-2" }, { id: "s-3" }],
              repos: [
                {
                  id: "r-1",
                  label: "main",
                  groups: [{ id: "g-1", label: "main", sessions: [{ id: "s-4" }] }],
                },
              ],
            },
          };
        }
        if (params?.project_id === "proj-2") {
          return { project: null };
        }
        throw new Error(`Unexpected project_sessions params: ${JSON.stringify(params)}`);
      }
      if (method === "groups.list") {
        expect(params).toEqual({});
        return {
          rooms: [
            {
              room_id: "room-1",
              name: "Release War Room",
              members: [
                { member_id: "m-1", display_name: "Lead" },
                { member_id: "m-2", display_name: "QA" },
                { member_id: "m-3", display_name: "Ops" },
              ],
              authority_gateway_id: "gw-1",
              authority_epoch: 1,
              revision: 4,
              created_at: 1700000000,
              updated_at: 1700000100,
            },
            {
              room_id: "room-2",
              name: "Research Squad",
              members: [{ member_id: "m-4" }],
              authority_gateway_id: "gw-1",
              authority_epoch: 1,
              revision: 2,
              created_at: 1700000000,
              updated_at: 1700000050,
            },
          ],
        };
      }
      if (method === "groups.state") {
        if (params?.room_id === "room-1") {
          return {
            room: {
              room_id: "room-1",
              name: "Release War Room",
              members: [{ member_id: "m-1" }, { member_id: "m-2" }, { member_id: "m-3" }],
            },
            driver_status: {
              running: true,
              working: false,
              blocked: true,
              counts: { blocked: 1 },
              pending_actions: [
                {
                  kind: "approval",
                  member_id: "m-2",
                  task_id: "task-99",
                  execution_generation: 3,
                  request_id: "req-42",
                },
              ],
              peer_routes: [],
            },
          };
        }
        if (params?.room_id === "room-2") {
          return {
            room: {
              room_id: "room-2",
              name: "Research Squad",
              members: [{ member_id: "m-4" }],
            },
            driver_status: {
              running: true,
              working: true,
              blocked: false,
              counts: { running: 1 },
              pending_actions: [],
              peer_routes: [],
            },
          };
        }
      }
      throw new Error(`Unexpected method: ${method}`);
    });

    await projectsStore.refresh(m.epoch);
    unsub();

    const snap = projectsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.lastUpdatedAt).toBeTypeOf("number");
    expect(snap.projects).toEqual([
      {
        id: "proj-1",
        name: "Hermes Mobile",
        cwd: "/workspace/hermes-mobile",
        sessionIds: ["s-1", "s-2", "s-3", "s-4"],
      },
      {
        id: "proj-2",
        name: "Gateway",
        cwd: "/workspace/gateway",
        sessionIds: [],
      },
    ]);
    expect(snap.groups).toEqual([
      {
        id: "room-1",
        name: "Release War Room",
        status: "blocked",
        pendingApprovals: 1,
        memberCount: 3,
      },
      {
        id: "room-2",
        name: "Research Squad",
        status: "running",
        pendingApprovals: 0,
        memberCount: 1,
      },
    ]);
    expect(listener).toHaveBeenCalled();
  });

  it("degrades gracefully on -32601 unsupported RPC errors and surfaces real failures", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });

    // Both projects.list and groups.list unsupported -> empty lists, no error
    m.request.mockRejectedValue(unsupported);
    await projectsStore.refresh(m.epoch);

    let snap = projectsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.projects).toEqual([]);
    expect(snap.groups).toEqual([]);

    // Primary succeeds while secondary project_sessions / groups.state return -32601
    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") {
        return {
          projects: [
            { id: "p-1", slug: "p1", name: "Solo", primary_path: "/tmp/solo", created_at: 1 },
          ],
        };
      }
      if (method === "groups.list") {
        return {
          rooms: [
            {
              room_id: "r-1",
              name: "Alpha Room",
              members: [{ member_id: "a" }, { member_id: "b" }],
              authority_gateway_id: "gw",
              authority_epoch: 1,
              revision: 1,
              created_at: 1,
              updated_at: 2,
            },
          ],
        };
      }
      throw unsupported;
    });

    await projectsStore.refresh(m.epoch);
    snap = projectsStore.getSnapshot();
    expect(snap.error).toBeNull();
    expect(snap.projects).toEqual([{ id: "p-1", name: "Solo", cwd: "/tmp/solo", sessionIds: [] }]);
    expect(snap.groups).toEqual([
      { id: "r-1", name: "Alpha Room", status: "idle", pendingApprovals: 0, memberCount: 2 },
    ]);

    // Real network failure across all primary endpoints surfaces error
    m.request.mockRejectedValue(new Error("Gateway offline"));
    await projectsStore.refresh(m.epoch);
    snap = projectsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBe("Gateway offline");
  });

  it("fences refresh responses by endpointEpoch across primary and secondary phases", async () => {
    const primaryGate = deferred<{
      projects: Array<{ id: string; slug: string; name: string; created_at: number }>;
    }>();
    const epoch = m.epoch;

    m.request.mockImplementation((method: string) => {
      if (method === "projects.list") return primaryGate.promise;
      return Promise.resolve({ rooms: [] });
    });

    const pending = projectsStore.refresh(epoch);
    expect(projectsStore.getSnapshot().refreshing).toBe(true);

    // Advance epoch before primary resolves -> stale result discarded
    m.epoch++;
    primaryGate.resolve({
      projects: [{ id: "stale-proj", slug: "stale", name: "Stale", created_at: 1 }],
    });
    await pending;

    expect(projectsStore.getSnapshot().projects).toEqual([]);
    expect(projectsStore.getSnapshot().refreshing).toBe(false);

    // Stale epoch before refresh does not issue any RPC
    m.request.mockClear();
    await projectsStore.refresh(m.epoch - 1);
    expect(m.request).not.toHaveBeenCalled();
  });

  it("approves pending group actions with exact contract params and stops groups with epoch fencing", async () => {
    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return {
          rooms: [
            {
              room_id: "room-ops",
              name: "Ops Room",
              members: [{ member_id: "m1" }, { member_id: "m2" }],
              authority_gateway_id: "gw",
              authority_epoch: 1,
              revision: 1,
              created_at: 1,
              updated_at: 2,
            },
          ],
        };
      }
      if (method === "groups.state") {
        return {
          room: {
            room_id: "room-ops",
            name: "Ops Room",
            members: [{ member_id: "m1" }, { member_id: "m2" }],
          },
          driver_status: {
            running: true,
            working: false,
            blocked: true,
            counts: { blocked: 1 },
            pending_actions: [
              {
                kind: "approval",
                member_id: "m1",
                task_id: "t-7",
                execution_generation: 2,
                request_id: "apr-123",
              },
            ],
            peer_routes: [],
          },
        };
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);
    expect(projectsStore.getSnapshot().groups[0]).toMatchObject({
      id: "room-ops",
      status: "blocked",
      pendingApprovals: 1,
    });

    m.request.mockReset();
    m.request.mockResolvedValueOnce({ approved: true, result: {} });

    const approved = await projectsStore.approveGroup("room-ops", m.epoch);
    expect(approved).toBe(true);
    expect(m.request).toHaveBeenCalledWith("groups.approve", {
      room_id: "room-ops",
      member_id: "m1",
      task_id: "t-7",
      execution_generation: 2,
      choice: "once",
      request_id: "apr-123",
    });
    expect(projectsStore.getSnapshot().groups[0]).toMatchObject({
      id: "room-ops",
      status: "running",
      pendingApprovals: 0,
    });

    // Stop group with exact contract params
    m.request.mockResolvedValueOnce({ cancelled: 2 });
    const stopped = await projectsStore.stopGroup("room-ops", m.epoch);
    expect(stopped).toBe(true);
    expect(m.request).toHaveBeenLastCalledWith("groups.stop", {
      room_id: "room-ops",
      cancel_id: expect.stringMatching(/^ops-stop-/),
    });
    expect(projectsStore.getSnapshot().groups[0]).toMatchObject({
      id: "room-ops",
      status: "stopped",
      pendingApprovals: 0,
    });

    // Stale epoch on stopGroup / approveGroup returns false and does not send RPC
    const callsBefore = m.request.mock.calls.length;
    expect(await projectsStore.stopGroup("room-ops", m.epoch - 1)).toBe(false);
    expect(await projectsStore.approveGroup("room-ops", m.epoch - 1)).toBe(false);
    expect(m.request.mock.calls.length).toBe(callsBefore);

    // In-flight epoch change fences stopGroup state mutation and returns false
    const stopGate = deferred<{ cancelled: number }>();
    const currentEpoch = m.epoch;
    m.request.mockReset();
    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return {
          rooms: [
            {
              room_id: "room-fenced",
              name: "Fenced Room",
              members: [{ member_id: "m1" }],
              status: "running",
              authority_gateway_id: "gw",
              authority_epoch: 1,
              revision: 1,
              created_at: 1,
              updated_at: 2,
            },
          ],
        };
      }
      if (method === "groups.state") {
        throw Object.assign(new Error("Method not found"), { code: -32601 });
      }
      if (method === "groups.stop") return stopGate.promise;
      return {};
    });

    await projectsStore.refresh(currentEpoch);
    expect(projectsStore.getSnapshot().groups[0].status).toBe("running");

    const pendingStop = projectsStore.stopGroup("room-fenced", currentEpoch);
    m.epoch++;
    stopGate.resolve({ cancelled: 1 });
    expect(await pendingStop).toBe(false);

    // Status remains "running" because epoch changed while stopGroup was in-flight
    expect(projectsStore.getSnapshot().groups[0].status).toBe("running");
  });

  it("returns false without calling groups.approve when no pending approval exists or RPC is unsupported", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });

    // groups.state returns empty pending_actions -> returns false, never calls groups.approve
    m.request.mockImplementation(async (method: string) => {
      if (method === "groups.state") {
        return {
          room: { room_id: "room-empty", name: "Empty Room", members: [{ member_id: "m1" }] },
          driver_status: {
            running: true,
            working: false,
            blocked: false,
            pending_actions: [],
          },
        };
      }
      throw new Error(`Unexpected RPC call: ${method}`);
    });

    expect(await projectsStore.approveGroup("room-empty", m.epoch)).toBe(false);
    expect(m.request).toHaveBeenCalledTimes(1);
    expect(m.request).toHaveBeenCalledWith("groups.state", { room_id: "room-empty" });

    // groups.state returns pending approval missing member_id/task_id -> returns false, never calls groups.approve
    m.request.mockReset();
    m.request.mockImplementation(async (method: string) => {
      if (method === "groups.state") {
        return {
          room: { room_id: "room-bad", name: "Bad Room", members: [{ member_id: "m1" }] },
          driver_status: {
            running: true,
            working: false,
            blocked: true,
            pending_actions: [{ kind: "approval", member_id: "", task_id: "" }],
          },
        };
      }
      throw new Error(`Unexpected RPC call: ${method}`);
    });

    expect(await projectsStore.approveGroup("room-bad", m.epoch)).toBe(false);
    expect(m.request).toHaveBeenCalledTimes(1);
    expect(m.request).toHaveBeenCalledWith("groups.state", { room_id: "room-bad" });

    // -32601 on groups.state and groups.stop -> returns false
    m.request.mockReset();
    m.request.mockRejectedValue(unsupported);

    expect(await projectsStore.approveGroup("room-unsup", m.epoch)).toBe(false);
    expect(await projectsStore.stopGroup("room-unsup", m.epoch)).toBe(false);
  });
});
