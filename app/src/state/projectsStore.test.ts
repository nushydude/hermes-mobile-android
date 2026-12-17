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

function makeStateResponse(
  roomId: string,
  name: string,
  members: Array<{ member_id: string; display_name?: string }>,
  pendingActions: Array<Record<string, unknown>>,
  extraDriver: Record<string, unknown> = {},
) {
  return {
    room: {
      room_id: roomId,
      name,
      members,
    },
    driver_status: {
      running: true,
      working: pendingActions.length === 0,
      blocked: pendingActions.length > 0,
      counts: { blocked: pendingActions.length },
      pending_actions: pendingActions,
      peer_routes: [],
      ...extraDriver,
    },
  };
}

beforeEach(() => {
  m.epoch++;
  m.request.mockReset();
  projectsStore.reset();
});

describe("projectsStore", () => {
  it("parses projects, project sessions, and multi-agent groups with full pending approval context", async () => {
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
          return makeStateResponse(
            "room-1",
            "Release War Room",
            [
              { member_id: "m-1", display_name: "Lead" },
              { member_id: "m-2", display_name: "QA" },
              { member_id: "m-3", display_name: "Ops" },
            ],
            [
              {
                kind: "approval",
                member_id: "m-2",
                task_id: "task-99",
                execution_generation: 3,
                request_id: "req-42",
                command: "npm run release:check",
                scope: "/workspace/hermes-mobile",
              },
            ],
          );
        }
        if (params?.room_id === "room-2") {
          return makeStateResponse("room-2", "Research Squad", [{ member_id: "m-4" }], [], {
            working: true,
          });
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
        pendingDetailsMissing: false,
        pendingActions: [
          {
            actionId: "req-42",
            requestId: "req-42",
            memberId: "m-2",
            memberLabel: "QA",
            taskId: "task-99",
            executionGeneration: 3,
            commandPreview: "npm run release:check",
            scope: "/workspace/hermes-mobile",
            hasActionDetails: true,
          },
        ],
      },
      {
        id: "room-2",
        name: "Research Squad",
        status: "running",
        pendingApprovals: 0,
        memberCount: 1,
        pendingDetailsMissing: false,
        pendingActions: [],
      },
    ]);
    expect(listener).toHaveBeenCalled();
  });

  it("degrades gracefully on -32601 unsupported RPC errors and surfaces real failures", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });

    m.request.mockRejectedValue(unsupported);
    await projectsStore.refresh(m.epoch);

    let snap = projectsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.projects).toEqual([]);
    expect(snap.groups).toEqual([]);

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
      {
        id: "r-1",
        name: "Alpha Room",
        status: "idle",
        pendingApprovals: 0,
        memberCount: 2,
        pendingActions: [],
        pendingDetailsMissing: false,
      },
    ]);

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

    m.epoch++;
    primaryGate.resolve({
      projects: [{ id: "stale-proj", slug: "stale", name: "Stale", created_at: 1 }],
    });
    await pending;

    expect(projectsStore.getSnapshot().projects).toEqual([]);
    expect(projectsStore.getSnapshot().refreshing).toBe(false);

    m.request.mockClear();
    await projectsStore.refresh(m.epoch - 1);
    expect(m.request).not.toHaveBeenCalled();
  });

  it("binds room approval to exact target among two requests and handles reordered arrivals", async () => {
    const actionA = {
      kind: "approval",
      member_id: "m-alpha",
      task_id: "task-a",
      execution_generation: 2,
      request_id: "req-a",
      command: "echo alpha",
      scope: "/repo/a",
    };
    const actionB = {
      kind: "approval",
      member_id: "m-beta",
      task_id: "task-b",
      execution_generation: 5,
      request_id: "req-b",
      command: "rm -rf /tmp/b",
      scope: "/repo/b",
    };

    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return {
          rooms: [
            {
              room_id: "room-2req",
              name: "Dual Room",
              members: [{ member_id: "m-alpha" }, { member_id: "m-beta" }],
            },
          ],
        };
      }
      if (method === "groups.state") {
        return makeStateResponse(
          "room-2req",
          "Dual Room",
          [{ member_id: "m-alpha" }, { member_id: "m-beta" }],
          [actionA, actionB],
        );
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);
    const initialActions = projectsStore.getSnapshot().groups[0].pendingActions;
    expect(initialActions).toHaveLength(2);

    // Submit decision for B (at index 1), while revalidation returns reordered [B, A]
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce(
        makeStateResponse(
          "room-2req",
          "Dual Room",
          [{ member_id: "m-alpha" }, { member_id: "m-beta" }],
          [actionB, actionA],
        ),
      )
      .mockResolvedValueOnce({ approved: true, result: { accepted: true } });

    const outcomeB = await projectsStore.submitGroupApproval(
      {
        roomId: "room-2req",
        actionId: initialActions[1].actionId,
        memberId: "m-beta",
        taskId: "task-b",
        executionGeneration: 5,
        choice: "once",
      },
      m.epoch,
    );

    expect(outcomeB).toMatchObject({ status: "approved", approved: true, stillPending: false });
    expect(m.request).toHaveBeenNthCalledWith(2, "groups.approve", {
      room_id: "room-2req",
      member_id: "m-beta",
      task_id: "task-b",
      execution_generation: 5,
      choice: "once",
      request_id: "req-b",
    });

    // Only B was consumed; A remains intact
    expect(projectsStore.getSnapshot().groups[0].pendingApprovals).toBe(1);
    expect(projectsStore.getSnapshot().groups[0].pendingActions.map((a) => a.actionId)).toEqual([
      "req-a",
    ]);

    // Now test reordered arrival for A when B reappears at index 0
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce(
        makeStateResponse(
          "room-2req",
          "Dual Room",
          [{ member_id: "m-alpha" }, { member_id: "m-beta" }],
          [actionB, actionA],
        ),
      )
      .mockResolvedValueOnce({ approved: true, result: {} });

    const outcomeA = await projectsStore.submitGroupApproval(
      {
        roomId: "room-2req",
        actionId: initialActions[0].actionId,
        memberId: "m-alpha",
        taskId: "task-a",
        executionGeneration: 2,
        choice: "once",
      },
      m.epoch,
    );

    expect(outcomeA.approved).toBe(true);
    expect(m.request).toHaveBeenNthCalledWith(2, "groups.approve", {
      room_id: "room-2req",
      member_id: "m-alpha",
      task_id: "task-a",
      execution_generation: 2,
      choice: "once",
      request_id: "req-a",
    });
    // B must NOT be substituted or dropped when A was approved
    expect(projectsStore.getSnapshot().groups[0].pendingActions.map((a) => a.actionId)).toEqual([
      "req-b",
    ]);
  });

  it("refuses substitution when action A was resolved on Desktop while B remains", async () => {
    const actionA = {
      kind: "approval",
      member_id: "m-1",
      task_id: "t-1",
      execution_generation: 1,
      request_id: "req-a",
      command: "echo a",
    };
    const actionB = {
      kind: "approval",
      member_id: "m-2",
      task_id: "t-2",
      execution_generation: 1,
      request_id: "req-b",
      command: "echo b",
    };

    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return { rooms: [{ room_id: "room-desk", name: "Desktop Room", members: [] }] };
      }
      if (method === "groups.state") {
        return makeStateResponse("room-desk", "Desktop Room", [], [actionA, actionB]);
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);
    m.request.mockReset();

    // Desktop resolved A before mobile tapped Allow once on A; only B remains
    m.request.mockResolvedValueOnce(makeStateResponse("room-desk", "Desktop Room", [], [actionB]));

    const outcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-desk",
        actionId: "req-a",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 1,
        choice: "once",
      },
      m.epoch,
    );

    expect(outcome).toMatchObject({
      status: "already_resolved",
      approved: false,
      reconciled: true,
      stillPending: false,
    });
    // Must NEVER call groups.approve (and must NOT substitute B!)
    expect(m.request).toHaveBeenCalledTimes(1);
    expect(m.request).toHaveBeenCalledWith("groups.state", { room_id: "room-desk" });
    expect(projectsStore.getSnapshot().groups[0].pendingApprovals).toBe(1);
    expect(projectsStore.getSnapshot().groups[0].pendingActions.map((a) => a.actionId)).toEqual([
      "req-b",
    ]);
  });

  it("rejects stale execution_generation on revalidation without calling groups.approve", async () => {
    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return { rooms: [{ room_id: "room-gen", name: "Gen Room", members: [] }] };
      }
      if (method === "groups.state") {
        return makeStateResponse(
          "room-gen",
          "Gen Room",
          [],
          [
            {
              kind: "approval",
              member_id: "m-1",
              task_id: "t-1",
              execution_generation: 4,
              request_id: "req-1",
              command: "git status",
            },
          ],
        );
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);
    m.request.mockReset();

    // Server moved to execution_generation: 5
    m.request.mockResolvedValueOnce(
      makeStateResponse(
        "room-gen",
        "Gen Room",
        [],
        [
          {
            kind: "approval",
            member_id: "m-1",
            task_id: "t-1",
            execution_generation: 5,
            request_id: "req-1",
            command: "git status",
          },
        ],
      ),
    );

    const outcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-gen",
        actionId: "req-1",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 4,
        choice: "once",
      },
      m.epoch,
    );

    expect(outcome).toMatchObject({
      status: "stale_generation",
      approved: false,
      reconciled: true,
      stillPending: true,
    });
    expect(m.request).toHaveBeenCalledTimes(1);
    expect(projectsStore.getSnapshot().groups[0].pendingActions[0].executionGeneration).toBe(5);
  });

  it("handles explicit denial and reconciles { approved: false, result: {} } negative receipt via groups.state", async () => {
    const actionA = {
      kind: "approval",
      member_id: "m-1",
      task_id: "t-1",
      execution_generation: 2,
      request_id: "req-a",
      command: "curl https://example.com",
    };
    const actionB = {
      kind: "approval",
      member_id: "m-2",
      task_id: "t-2",
      execution_generation: 2,
      request_id: "req-b",
      command: "ls -la",
    };

    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return { rooms: [{ room_id: "room-neg", name: "Neg Room", members: [] }] };
      }
      if (method === "groups.state") {
        return makeStateResponse("room-neg", "Neg Room", [], [actionA, actionB]);
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);

    // 1. Negative receipt { approved: false, result: {} } must NOT optimistically decrement pendingApprovals!
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce(makeStateResponse("room-neg", "Neg Room", [], [actionA, actionB]))
      .mockResolvedValueOnce({ approved: false, result: {} })
      .mockResolvedValueOnce(makeStateResponse("room-neg", "Neg Room", [], [actionA, actionB]));

    const negOutcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-neg",
        actionId: "req-a",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 2,
        choice: "once",
      },
      m.epoch,
    );

    expect(negOutcome).toMatchObject({
      status: "rejected",
      approved: false,
      reconciled: true,
      stillPending: true,
    });
    expect(projectsStore.getSnapshot().groups[0].pendingApprovals).toBe(2);
    expect(projectsStore.getSnapshot().groups[0].pendingActions).toHaveLength(2);

    // 2. Explicit denial sends choice: "deny" and reconciles via groups.state
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce(makeStateResponse("room-neg", "Neg Room", [], [actionA, actionB]))
      .mockResolvedValueOnce({ approved: false, result: { decision: "denied" } })
      .mockResolvedValueOnce(makeStateResponse("room-neg", "Neg Room", [], [actionB]));

    const denyOutcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-neg",
        actionId: "req-a",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 2,
        choice: "deny",
      },
      m.epoch,
    );

    expect(denyOutcome).toMatchObject({
      status: "denied",
      approved: false,
      reconciled: true,
      stillPending: false,
    });
    expect(m.request).toHaveBeenNthCalledWith(2, "groups.approve", {
      room_id: "room-neg",
      member_id: "m-1",
      task_id: "t-1",
      execution_generation: 2,
      choice: "deny",
      request_id: "req-a",
    });
    expect(projectsStore.getSnapshot().groups[0].pendingApprovals).toBe(1);
    expect(projectsStore.getSnapshot().groups[0].pendingActions.map((a) => a.actionId)).toEqual([
      "req-b",
    ]);
  });

  it("reconciles lost acknowledgments via groups.state and prevents duplicate in-flight submits", async () => {
    const pendingAction = {
      kind: "approval",
      member_id: "m-1",
      task_id: "t-1",
      execution_generation: 3,
      request_id: "req-lost",
      command: "deploy.sh",
    };

    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return { rooms: [{ room_id: "room-ack", name: "Ack Room", members: [] }] };
      }
      if (method === "groups.state") {
        return makeStateResponse("room-ack", "Ack Room", [], [pendingAction]);
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);

    // Lost ack while first submission is in-flight: second tap is rejected immediately
    const approveGate = deferred<unknown>();
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce(makeStateResponse("room-ack", "Ack Room", [], [pendingAction]))
      .mockReturnValueOnce(approveGate.promise)
      .mockResolvedValueOnce(makeStateResponse("room-ack", "Ack Room", [], [pendingAction]));

    const first = projectsStore.submitGroupApproval(
      {
        roomId: "room-ack",
        actionId: "req-lost",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 3,
        choice: "once",
      },
      m.epoch,
    );

    const duplicate = await projectsStore.submitGroupApproval(
      {
        roomId: "room-ack",
        actionId: "req-lost",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 3,
        choice: "once",
      },
      m.epoch,
    );
    expect(duplicate).toMatchObject({ status: "in_flight", approved: false });
    expect(projectsStore.getSnapshot().inFlightApprovalKeys).toContain("room-ack::req-lost");

    approveGate.reject(new Error("Request timed out"));
    const lostOutcome = await first;

    expect(lostOutcome).toMatchObject({
      status: "lost_ack",
      approved: false,
      reconciled: true,
      stillPending: true,
    });
    expect(projectsStore.getSnapshot().inFlightApprovalKeys).toEqual([]);
    expect(projectsStore.getSnapshot().groups[0].pendingApprovals).toBe(1);
  });

  it("stops groups with epoch fencing and refuses incomplete or unsupported approvals", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });

    // Incomplete pending action (missing command preview & member/task) sets hasActionDetails: false
    m.request.mockImplementation(async (method: string) => {
      if (method === "projects.list") return { projects: [] };
      if (method === "groups.list") {
        return {
          rooms: [{ room_id: "room-bad", name: "Bad Room", members: [{ member_id: "m1" }] }],
        };
      }
      if (method === "groups.state") {
        return makeStateResponse(
          "room-bad",
          "Bad Room",
          [{ member_id: "m1" }],
          [{ kind: "approval", member_id: "", task_id: "" }],
        );
      }
      return {};
    });

    await projectsStore.refresh(m.epoch);
    expect(projectsStore.getSnapshot().groups[0].pendingDetailsMissing).toBe(true);
    expect(projectsStore.getSnapshot().groups[0].pendingActions[0].hasActionDetails).toBe(false);

    // Invalid input does not issue any RPC
    m.request.mockReset();
    const invalidOutcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-bad",
        actionId: "x",
        memberId: "",
        taskId: "",
        executionGeneration: 0,
        choice: "once",
      },
      m.epoch,
    );
    expect(invalidOutcome.status).toBe("invalid_request");
    expect(m.request).not.toHaveBeenCalled();

    // Unsupported RPCs
    m.request.mockRejectedValue(unsupported);
    const unsupOutcome = await projectsStore.submitGroupApproval(
      {
        roomId: "room-unsup",
        actionId: "a-1",
        memberId: "m-1",
        taskId: "t-1",
        executionGeneration: 1,
        choice: "once",
      },
      m.epoch,
    );
    expect(unsupOutcome.status).toBe("unsupported");
    expect(await projectsStore.stopGroup("room-unsup", m.epoch)).toBe(false);

    // Stop group with epoch fencing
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
            },
          ],
        };
      }
      if (method === "groups.state") throw unsupported;
      if (method === "groups.stop") return stopGate.promise;
      return {};
    });

    await projectsStore.refresh(currentEpoch);
    expect(projectsStore.getSnapshot().groups[0].status).toBe("running");

    // Stale epoch before stopGroup
    expect(await projectsStore.stopGroup("room-fenced", currentEpoch - 1)).toBe(false);

    const pendingStop = projectsStore.stopGroup("room-fenced", currentEpoch);
    m.epoch++;
    stopGate.resolve({ cancelled: 1 });
    expect(await pendingStop).toBe(false);
    expect(projectsStore.getSnapshot().groups[0].status).toBe("running");
  });
});
