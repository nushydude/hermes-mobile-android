import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  epoch: 1,
  request: vi.fn(),
  activeSessionId: null as string | null,
  sessions: [] as Array<{
    id: string;
    title?: string | null;
    is_live?: boolean;
    running?: boolean;
  }>,
}));

vi.mock("./index", () => ({
  appManager: {
    getEndpointEpoch: () => m.epoch,
    getState: () => ({
      activeSessionId: m.activeSessionId,
      sessions: m.sessions,
    }),
    request: m.request,
  },
}));

import { opsStore } from "./opsStore";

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
  m.activeSessionId = null;
  m.sessions = [];
  opsStore.reset();
});

describe("usage by chat", () => {
  const tree = (title: string) => ({
    projects: [{ id: "p", label: "P", previewSessions: [{ id: "a", title, input_tokens: 7 }] }],
  });

  it("asks once at a time and keeps what it read when a later try fails", async () => {
    const answer = deferred();
    m.request.mockReturnValueOnce(answer.promise);
    const first = opsStore.refreshChatUsage(m.epoch);
    await opsStore.refreshChatUsage(m.epoch);
    expect(m.request.mock.calls).toEqual([
      ["projects.tree", { session_limit: 200, preview_limit: 200 }],
    ]);
    expect(opsStore.getSnapshot().chatUsageLoading).toBe(true);
    answer.resolve(tree("First"));
    await first;
    const loaded = { chatUsageLoading: false, chatUsageError: null, chatUsageUnsupported: false };
    expect(opsStore.getSnapshot()).toMatchObject(loaded);
    expect(opsStore.getSnapshot().chatUsage?.chats[0].title).toBe("First");

    m.request.mockRejectedValueOnce(new Error("Too slow"));
    await opsStore.refreshChatUsage(m.epoch);
    expect(opsStore.getSnapshot()).toMatchObject({ chatUsageError: "Too slow" });
    expect(opsStore.getSnapshot().chatUsage?.chats[0].title).toBe("First");

    m.request.mockResolvedValueOnce({ unexpected: true });
    await opsStore.refreshChatUsage(m.epoch);
    expect(opsStore.getSnapshot().chatUsageError).toMatch(/cannot read/);

    m.request.mockResolvedValueOnce(tree("Second"));
    await opsStore.refreshChatUsage(m.epoch);
    expect(opsStore.getSnapshot()).toMatchObject(loaded);
    expect(opsStore.getSnapshot().chatUsage?.chats[0].title).toBe("Second");
  });

  it("notices a gateway that cannot tell", async () => {
    m.request.mockRejectedValueOnce({ code: -32601, message: "Method not found" });
    await opsStore.refreshChatUsage(m.epoch);
    expect(opsStore.getSnapshot()).toMatchObject({
      chatUsage: null,
      chatUsageError: null,
      chatUsageUnsupported: true,
      chatUsageLoading: false,
    });
  });

  it("drops the answer of a gateway that was left", async () => {
    const [old, current] = [deferred(), deferred()];
    m.request.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const first = opsStore.refreshChatUsage(m.epoch);
    m.epoch++;
    opsStore.reset();
    const second = opsStore.refreshChatUsage(m.epoch);
    expect(m.request).toHaveBeenCalledTimes(2);
    old.resolve(tree("Old"));
    await first;
    expect(opsStore.getSnapshot()).toMatchObject({ chatUsage: null, chatUsageLoading: true });
    current.resolve(tree("Current"));
    await second;
    expect(opsStore.getSnapshot().chatUsage?.chats[0].title).toBe("Current");

    // The gateway changes a moment before this store is cleared.
    const late = deferred();
    m.request.mockReturnValueOnce(late.promise);
    const third = opsStore.refreshChatUsage(m.epoch);
    m.epoch++;
    late.resolve(tree("Late"));
    await third;
    expect(opsStore.getSnapshot().chatUsage?.chats[0].title).toBe("Current");
    expect(opsStore.getSnapshot().chatUsageLoading).toBe(false);
  });
});

describe("opsStore", () => {
  it("aggregates cron jobs, processes, usage bars, and MCP servers with exact contract params", async () => {
    const listener = vi.fn();
    const unsub = opsStore.subscribe(listener);

    m.activeSessionId = "s-active";
    m.sessions = [
      { id: "s-active", title: "Active Workspace", is_live: true },
      { id: "s-live", title: "Background Worker", running: true },
      { id: "s-idle", is_live: false, running: false },
      { id: "creating:tmp", running: true },
    ];

    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "cron.manage") {
        expect(params).toEqual({ action: "list", include_disabled: true });
        return {
          success: true,
          jobs: [
            {
              job_id: "job-1",
              name: "nightly-backup",
              schedule: "0 2 * * *",
              enabled: true,
              state: "active",
              last_status: "ok",
              last_run_at: "2026-12-10T02:00:00Z",
              next_run_at: "2026-12-11T02:00:00Z",
              prompt_preview: "Run nightly DB backup",
            },
            {
              job_id: "job-2",
              name: "weekly-digest",
              schedule: "0 9 * * 1",
              enabled: false,
              state: "paused",
              last_status: "error",
              last_error: "SMTP timeout",
            },
          ],
        };
      }
      if (method === "agents.list") {
        expect(params).toEqual({});
        return {
          processes: [
            {
              session_id: "proc-agent-1",
              command: "python worker.py",
              status: "running",
              uptime: 45,
            },
            {
              session_id: "proc-1",
              command: "duplicate-fallback",
              status: "running",
              uptime: 10,
            },
          ],
        };
      }
      if (method === "process.list") {
        if (params?.session_id === "s-active") {
          return {
            processes: [
              {
                session_id: "proc-1",
                command: "npm run dev",
                pid: 4210,
                status: "running",
                cwd: "/workspace",
                uptime_seconds: 120,
                output_preview: "Listening on :3000",
              },
            ],
          };
        }
        if (params?.session_id === "s-live") {
          return { processes: [] };
        }
        throw new Error(`Unexpected process.list params: ${JSON.stringify(params)}`);
      }
      if (method === "usage.bars") {
        expect(params).toEqual({});
        return {
          ok: true,
          available: true,
          plan_name: "Pro",
          renews_display: "Renews Jan 1",
          total_spendable_display: "$42.50",
          has_topup: true,
          plan_bar: {
            kind: "plan",
            remaining_display: "$17.50",
            total_display: "$25.00",
            spent_display: "$7.50",
            pct_used: 30,
            fill_fraction: 0.7,
          },
          topup_bar: {
            kind: "topup",
            remaining_display: "$25.00",
            total_display: "$25.00",
            spent_display: "$0.00",
            fill_fraction: 1,
          },
        };
      }
      if (method === "mcp.servers.status") {
        expect(params).toEqual({});
        return {
          checked_at: 1700000000,
          servers: [
            {
              name: "filesystem",
              transport: "stdio",
              tools: 8,
              connected: true,
              disabled: false,
              status: "connected",
              source: "config",
            },
            {
              name: "github",
              transport: "http",
              tools: 0,
              connected: false,
              disabled: false,
              status: "failed",
              source: "plugin",
              plugin: "gh-plugin",
              needs_auth: true,
            },
          ],
        };
      }
      throw new Error(`Unexpected method: ${method}`);
    });

    await opsStore.refresh(m.epoch);
    unsub();

    expect(m.request).toHaveBeenCalledWith("process.list", { session_id: "s-active" });
    expect(m.request).toHaveBeenCalledWith("process.list", { session_id: "s-live" });
    expect(m.request).not.toHaveBeenCalledWith("process.list", { session_id: "s-idle" });
    expect(m.request).not.toHaveBeenCalledWith("process.list", { session_id: "creating:tmp" });

    const snap = opsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.cronError).toBeNull();
    expect(snap.processesStale).toBe(false);
    expect(snap.lastUpdatedAt).toBeTypeOf("number");
    expect(snap.cronJobs).toHaveLength(2);
    expect(snap.cronJobs[0]).toMatchObject({
      jobId: "job-1",
      name: "nightly-backup",
      enabled: true,
      lastStatus: "ok",
    });
    expect(snap.cronJobs[1]).toMatchObject({
      jobId: "job-2",
      name: "weekly-digest",
      enabled: false,
      lastError: "SMTP timeout",
    });

    expect(snap.processes).toEqual([
      {
        id: "proc-1",
        sessionId: "s-active",
        sessionTitle: "Active Workspace",
        command: "npm run dev",
        pid: 4210,
        status: "running",
        cwd: "/workspace",
        uptimeSeconds: 120,
        outputPreview: "Listening on :3000",
        exitCode: null,
      },
      {
        id: "proc-agent-1",
        sessionId: "proc-agent-1",
        command: "python worker.py",
        pid: null,
        status: "running",
        uptimeSeconds: 45,
        exitCode: null,
      },
    ]);

    expect(snap.usage).toMatchObject({
      available: true,
      planName: "Pro",
      renewsDisplay: "Renews Jan 1",
      totalSpendableDisplay: "$42.50",
      hasTopup: true,
    });
    expect(snap.mcpServers).toHaveLength(2);
    expect(listener).toHaveBeenCalled();
  });

  it("falls back to billing.state and mcp.servers.list on -32601 unsupported RPCs and tolerates partial failures", async () => {
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });

    m.request.mockImplementation(async (method: string) => {
      if (method === "cron.manage") throw unsupported;
      if (method === "agents.list") throw new Error("Temporary agent timeout");
      if (method === "usage.bars") throw unsupported;
      if (method === "billing.state") {
        return {
          ok: true,
          logged_in: true,
          org_name: "Hermes Labs",
          balance_display: "$18.00",
          usage: {
            available: true,
            plan_name: "Team",
            plan_bar: {
              kind: "plan",
              remaining_display: "$18.00",
              total_display: "$20.00",
              spent_display: "$2.00",
              pct_used: 10,
              fill_fraction: 0.9,
            },
          },
        };
      }
      if (method === "mcp.servers.status") throw unsupported;
      if (method === "mcp.servers.list") {
        return {
          servers: [
            {
              name: "sqlite",
              transport: "stdio",
              args: [],
              env: [],
              enabled: true,
              source: "config",
            },
          ],
        };
      }
      throw unsupported;
    });

    await opsStore.refresh(m.epoch);
    const snap = opsStore.getSnapshot();
    expect(snap.refreshing).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.usage?.planName).toBe("Team");
    expect(snap.mcpServers).toHaveLength(1);

    m.request.mockRejectedValue(new Error("Gateway unreachable"));
    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().error).toBe("Gateway unreachable");
    expect(opsStore.getSnapshot().refreshing).toBe(false);
  });

  it("fences refresh responses by endpoint epoch across primary and fallback phases", async () => {
    const gate = deferred<{ jobs: Array<{ job_id: string; name: string }> }>();
    const epoch = m.epoch;

    m.request.mockImplementation((method: string) => {
      if (method === "cron.manage") return gate.promise;
      return Promise.resolve({});
    });

    const pending = opsStore.refresh(epoch);
    expect(opsStore.getSnapshot().refreshing).toBe(true);

    m.epoch++;
    gate.resolve({ jobs: [{ job_id: "stale-job", name: "stale" }] });
    await pending;

    expect(opsStore.getSnapshot().cronJobs).toEqual([]);
    expect(opsStore.getSnapshot().refreshing).toBe(false);
  });

  it("AUD-623: parses Cron RPC envelopes honestly on error-only, false-only, missing job, unsupported, duplicate names, success, and stale epoch", async () => {
    // 1. cron.manage list returning { error: "unavailable" } surfaces error instead of empty success
    m.request.mockImplementation(async (method: string) => {
      if (method === "cron.manage") return { error: "unavailable" };
      if (method === "usage.bars") return { available: true };
      return {};
    });

    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().cronError).toBe("unavailable");
    expect(opsStore.getSnapshot().cronJobs).toEqual([]);

    // Load two jobs with duplicate names plus one unique job
    m.request.mockImplementation(async (method: string) => {
      if (method === "cron.manage") {
        return {
          success: true,
          jobs: [
            {
              job_id: "cid-100",
              name: "daily-sync",
              schedule: "0 8 * * *",
              enabled: true,
              state: "active",
            },
            {
              job_id: "dup-1",
              name: "backup",
              schedule: "0 1 * * *",
              enabled: true,
              state: "active",
            },
            {
              job_id: "dup-2",
              name: "backup",
              schedule: "0 2 * * *",
              enabled: true,
              state: "active",
            },
          ],
        };
      }
      return {};
    });

    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().cronError).toBeNull();
    expect(opsStore.getSnapshot().cronJobs).toHaveLength(3);

    // 2. Refresh error envelope preserves existing jobs instead of wiping them
    m.request.mockImplementation(async (method: string) => {
      if (method === "cron.manage") return { success: false };
      return {};
    });
    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().cronError).toBe("Unable to load scheduled jobs.");
    expect(opsStore.getSnapshot().cronJobs).toHaveLength(3);

    // 3. Error-only { error: "unavailable" } on pause throws and keeps enabled: true
    m.request.mockReset();
    m.request.mockResolvedValueOnce({ error: "unavailable" });
    await expect(opsStore.toggleCronJob("cid-100", false, m.epoch)).rejects.toThrow("unavailable");
    expect(opsStore.getSnapshot().cronJobs[0].enabled).toBe(true);

    // 4. False-only { success: false } on pause throws and keeps enabled: true
    m.request.mockResolvedValueOnce({ success: false });
    await expect(opsStore.toggleCronJob("cid-100", false, m.epoch)).rejects.toThrow(
      "Could not pause scheduled job.",
    );
    expect(opsStore.getSnapshot().cronJobs[0].enabled).toBe(true);

    // 5. Unsupported method (-32601) throws instead of swallowing and keeps enabled: true
    const unsupported = Object.assign(new Error("Method not found"), { code: -32601 });
    m.request.mockRejectedValueOnce(unsupported);
    await expect(opsStore.toggleCronJob("cid-100", false, m.epoch)).rejects.toThrow(
      "not supported",
    );
    expect(opsStore.getSnapshot().cronJobs[0].enabled).toBe(true);

    // 6. Missing job (not in local store) throws without sending RPC
    const callsBeforeMissing = m.request.mock.calls.length;
    await expect(opsStore.toggleCronJob("missing-job", false, m.epoch)).rejects.toThrow(
      "not found",
    );
    expect(m.request).toHaveBeenCalledTimes(callsBeforeMissing);

    // 7. Colliding duplicate name passed without job_id throws without mutating either row
    await expect(opsStore.toggleCronJob("backup", false, m.epoch)).rejects.toThrow(
      "Multiple scheduled jobs",
    );
    expect(opsStore.getSnapshot().cronJobs[1].enabled).toBe(true);
    expect(opsStore.getSnapshot().cronJobs[2].enabled).toBe(true);

    // 8. Matching by stable job_id mutates ONLY dup-1 when names collide (definitive job row)
    m.request.mockResolvedValueOnce({
      success: true,
      job: {
        job_id: "dup-1",
        name: "backup",
        schedule: "0 1 * * *",
        enabled: false,
        state: "paused",
      },
    });
    await opsStore.toggleCronJob("dup-1", false, m.epoch);
    expect(opsStore.getSnapshot().cronJobs.find((j) => j.jobId === "dup-1")?.enabled).toBe(false);
    expect(opsStore.getSnapshot().cronJobs.find((j) => j.jobId === "dup-2")?.enabled).toBe(true);

    // 9. Success omitting definitive job row reconciles via cron.manage list
    m.request.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({
      success: true,
      jobs: [
        {
          job_id: "cid-100",
          name: "daily-sync",
          schedule: "0 8 * * *",
          enabled: false,
          state: "paused",
        },
        { job_id: "dup-1", name: "backup", schedule: "0 1 * * *", enabled: false, state: "paused" },
        { job_id: "dup-2", name: "backup", schedule: "0 2 * * *", enabled: true, state: "active" },
      ],
    });
    await opsStore.toggleCronJob("cid-100", false, m.epoch);
    expect(m.request).toHaveBeenLastCalledWith("cron.manage", {
      action: "list",
      include_disabled: true,
    });
    expect(opsStore.getSnapshot().cronJobs.find((j) => j.jobId === "cid-100")?.enabled).toBe(false);

    // 10. Missing job on server during list reconciliation throws honestly
    m.request.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({
      success: true,
      jobs: [
        { job_id: "dup-1", name: "backup", schedule: "0 1 * * *", enabled: false, state: "paused" },
        { job_id: "dup-2", name: "backup", schedule: "0 2 * * *", enabled: true, state: "active" },
      ],
    });
    await expect(opsStore.toggleCronJob("cid-100", true, m.epoch)).rejects.toThrow(
      "no longer present",
    );

    // 11. Stale epoch (pre-call and in-flight) does not send RPC or mutate state
    const callsBeforeStale = m.request.mock.calls.length;
    await opsStore.toggleCronJob("dup-1", true, m.epoch - 1);
    expect(m.request).toHaveBeenCalledTimes(callsBeforeStale);

    const inflightGate = deferred<unknown>();
    const liveEpoch = m.epoch;
    m.request.mockReturnValueOnce(inflightGate.promise);
    const pendingToggle = opsStore.toggleCronJob("dup-1", true, liveEpoch);
    m.epoch++;
    inflightGate.resolve({
      success: true,
      job: {
        job_id: "dup-1",
        name: "backup",
        schedule: "0 1 * * *",
        enabled: true,
        state: "active",
      },
    });
    await pendingToggle;
    expect(opsStore.getSnapshot().cronJobs.find((j) => j.jobId === "dup-1")?.enabled).toBe(false);

    // 12. Run job via cron.submit resolves job_id from store
    m.request.mockResolvedValueOnce({ session_id: "run-s1", admission_id: "adm-1" });
    const runRes = await opsStore.runCronJob("dup-2", m.epoch);
    expect(runRes).toEqual({ sessionId: "run-s1", admissionId: "adm-1" });
    expect(m.request).toHaveBeenLastCalledWith("cron.submit", {
      job_id: "dup-2",
      request_id: expect.stringMatching(/^ops-cron-/),
      extra_prompt: null,
    });
  });

  it("AUD-621: scopes session stop across S and T, reconciles { killed: 0 } and partial counts, rejects missing/changed targets, and marks stale on refresh failure", async () => {
    m.activeSessionId = "S";
    m.sessions = [
      { id: "S", title: "Session S", is_live: true },
      { id: "T", title: "Session T", running: true },
    ];
    m.request.mockImplementation(async (method: string, params?: Record<string, unknown>) => {
      if (method === "process.list") {
        if (params?.session_id === "S") {
          return {
            processes: [
              { session_id: "p1", command: "node a.js", pid: 101, status: "running" },
              { session_id: "p2", command: "node b.js", pid: 102, status: "running" },
            ],
          };
        }
        if (params?.session_id === "T") {
          return {
            processes: [{ session_id: "p3", command: "python c.py", pid: 201, status: "running" }],
          };
        }
      }
      return {};
    });

    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().processes.map((p) => `${p.sessionId}:${p.id}`)).toEqual([
      "S:p1",
      "S:p2",
      "T:p3",
    ]);

    // 1. { killed: 0 } on p1 -> must NOT remove p1, p2, or p3; reconciles via process.list(S)
    m.request.mockReset();
    m.request.mockResolvedValueOnce({ killed: 0 }).mockResolvedValueOnce({
      processes: [
        { session_id: "p1", command: "node a.js", pid: 101, status: "running" },
        { session_id: "p2", command: "node b.js", pid: 102, status: "running" },
      ],
    });

    const zeroOutcome = await opsStore.stopProcess("p1", false, m.epoch, {
      expectedSessionId: "S",
      expectedCommand: "node a.js",
    });
    expect(zeroOutcome).toMatchObject({
      action: "stop_session",
      sessionId: "S",
      killed: 0,
      verified: true,
      stale: false,
      remainingInSession: 2,
      message: "Hermes stopped no process in Session S. 2 still run in Session S.",
    });
    expect(m.request).toHaveBeenNthCalledWith(1, "process.stop", { session_id: "S" });
    expect(m.request).toHaveBeenNthCalledWith(2, "process.list", { session_id: "S" });
    // Never silently substitutes process.kill
    expect(m.request).not.toHaveBeenCalledWith("process.kill", expect.anything());
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);

    // 2. Refresh failure after { killed: 0 } -> marks processesStale: true and keeps ALL rows intact
    m.request.mockReset();
    m.request
      .mockResolvedValueOnce({ killed: 0 })
      .mockRejectedValueOnce(new Error("process.list timeout"));

    const staleOutcome = await opsStore.stopProcess("p1", false, m.epoch);
    expect(staleOutcome).toMatchObject({
      verified: false,
      stale: true,
      remainingInSession: 2,
    });
    expect(opsStore.getSnapshot().processesStale).toBe(true);
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);

    // 3. Partial kill count { killed: 1 } for 2 processes in S -> reconciles via process.list(S); only verified missing row removed, T untouched
    m.request.mockReset();
    m.request.mockResolvedValueOnce({ killed: 1 }).mockResolvedValueOnce({
      processes: [{ session_id: "p2", command: "node b.js", pid: 102, status: "running" }],
    });

    const partialOutcome = await opsStore.stopProcess("p1", false, m.epoch);
    expect(partialOutcome).toMatchObject({
      verified: true,
      stale: false,
      killed: 1,
      remainingInSession: 1,
      message: "Hermes stopped 1 of 2 processes. 1 still runs in Session S.",
    });
    expect(opsStore.getSnapshot().processesStale).toBe(false);
    expect(opsStore.getSnapshot().processes.map((p) => `${p.sessionId}:${p.id}`)).toEqual([
      "S:p2",
      "T:p3",
    ]);

    // 4. Disappearing target before confirmation -> rejects WITHOUT falling back to activeSessionId or processId
    m.request.mockReset();
    await expect(opsStore.stopProcess("p1", false, m.epoch)).rejects.toThrow(
      "no longer in the process list",
    );
    expect(m.request).not.toHaveBeenCalled();

    // Changed session/command expectation rejects without issuing RPC
    await expect(
      opsStore.stopProcess("p2", false, m.epoch, { expectedSessionId: "T" }),
    ).rejects.toThrow("belongs to another chat");
    expect(m.request).not.toHaveBeenCalled();

    // 5. Force kill on p2 uses process.kill and preserves T:p3
    m.request.mockResolvedValueOnce({ status: "error", error: "denied" });
    await expect(opsStore.stopProcess("p2", true, m.epoch)).rejects.toThrow("denied");
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p2", "p3"]);

    m.request.mockResolvedValueOnce({ status: "killed" });
    await opsStore.stopProcess("p2", true, m.epoch);
    expect(m.request).toHaveBeenLastCalledWith("process.kill", {
      session_id: "S",
      process_id: "p2",
    });
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p3"]);

    // 6. Stale epoch before call is ignored
    const callsBefore = m.request.mock.calls.length;
    expect(await opsStore.stopProcess("p3", false, m.epoch - 1)).toBeNull();
    expect(m.request).toHaveBeenCalledTimes(callsBefore);
  });

  it("tests MCP servers and reloads MCP with status refresh and epoch fencing", async () => {
    m.request.mockResolvedValueOnce({
      ok: true,
      tools: [
        { name: "read_file", description: "Read" },
        { name: "write_file", description: "Write" },
      ],
      oauth_needed: false,
    });
    const okRes = await opsStore.testMcpServer("filesystem", m.epoch);
    expect(m.request).toHaveBeenCalledWith("mcp.servers.test", { name: "filesystem" });
    expect(okRes).toEqual({
      ok: true,
      message: "Connected (2 tools)",
      toolCount: 2,
    });
    expect(opsStore.getSnapshot().mcpTestResults.filesystem).toEqual(okRes);

    m.request.mockResolvedValueOnce({
      ok: false,
      tools: [],
      oauth_needed: true,
    });
    const failRes = await opsStore.testMcpServer("github", m.epoch);
    expect(failRes).toEqual({
      ok: false,
      message: "Authentication required",
      toolCount: 0,
    });

    m.request.mockRejectedValueOnce(Object.assign(new Error("Method not found"), { code: -32601 }));
    const unsupRes = await opsStore.testMcpServer("legacy", m.epoch);
    expect(unsupRes).toEqual({
      ok: false,
      message: "MCP test not supported by this gateway",
    });

    m.request.mockReset();
    m.request.mockImplementation(async (method: string) => {
      if (method === "reload.mcp") {
        return { status: "reloaded", message: "Reloaded 1 server" };
      }
      if (method === "mcp.servers.status") {
        return {
          checked_at: 1700000100,
          servers: [
            {
              name: "filesystem",
              transport: "stdio",
              tools: 9,
              connected: true,
              disabled: false,
              status: "connected",
              source: "config",
            },
          ],
        };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    const reloadRes = await opsStore.reloadMcp(m.epoch);
    expect(m.request).toHaveBeenCalledWith("reload.mcp", { confirm: true });
    expect(reloadRes).toEqual({ status: "reloaded", message: "Reloaded 1 server" });
    expect(opsStore.getSnapshot().mcpServers[0]).toMatchObject({
      name: "filesystem",
      tools: 9,
      connected: true,
    });

    const gate = deferred<{ ok: boolean; tools: unknown[]; oauth_needed: boolean }>();
    const epoch = m.epoch;
    m.request.mockReturnValueOnce(gate.promise);
    const pendingTest = opsStore.testMcpServer("fenced-srv", epoch);
    m.epoch++;
    gate.resolve({ ok: true, tools: [], oauth_needed: false });
    const fencedResult = await pendingTest;
    expect(fencedResult).toBeNull();
    expect(opsStore.getSnapshot().mcpTestResults["fenced-srv"]).toBeUndefined();
  });
});
