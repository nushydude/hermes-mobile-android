import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  epoch: 1,
  request: vi.fn(),
  activeSessionId: null as string | null,
  sessions: [] as Array<{ id: string; is_live?: boolean; running?: boolean }>,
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

describe("opsStore", () => {
  it("aggregates cron jobs, processes, usage bars, and MCP servers with exact contract params", async () => {
    const listener = vi.fn();
    const unsub = opsStore.subscribe(listener);

    m.activeSessionId = "s-active";
    m.sessions = [
      { id: "s-active", is_live: true },
      { id: "s-live", running: true },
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

    // Richer process.list entry wins over agents.list duplicate for proc-1
    expect(snap.processes).toEqual([
      {
        id: "proc-1",
        sessionId: "s-active",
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
      planBar: {
        kind: "plan",
        remainingDisplay: "$17.50",
        totalDisplay: "$25.00",
        spentDisplay: "$7.50",
        pctUsed: 30,
        fillFraction: 0.7,
      },
      topupBar: {
        kind: "topup",
        remainingDisplay: "$25.00",
        totalDisplay: "$25.00",
        spentDisplay: "$0.00",
        pctUsed: null,
        fillFraction: 1,
      },
    });

    expect(snap.mcpServers).toEqual([
      {
        name: "filesystem",
        transport: "stdio",
        tools: 8,
        connected: true,
        disabled: false,
        status: "connected",
        source: "config",
        needsAuth: false,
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
        needsAuth: true,
      },
    ]);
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
    expect(snap.usage?.orgName).toBe("Hermes Labs");
    expect(snap.usage?.planBar?.fillFraction).toBe(0.9);
    expect(snap.mcpServers).toHaveLength(1);
    expect(snap.mcpServers[0]).toMatchObject({
      name: "sqlite",
      disabled: false,
      status: "configured",
    });

    // When all calls fail with non-unsupported errors, error is surfaced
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

  it("toggles and runs cron jobs with exact contract params and epoch fencing", async () => {
    m.request.mockImplementation(async (method: string) => {
      if (method === "cron.manage") {
        return {
          jobs: [
            {
              job_id: "cid-100",
              name: "daily-sync",
              schedule: "0 8 * * *",
              enabled: true,
              state: "active",
            },
          ],
        };
      }
      return {};
    });

    await opsStore.refresh(m.epoch);
    m.request.mockReset();

    // Pause job
    m.request.mockResolvedValueOnce({ success: true });
    await opsStore.toggleCronJob("daily-sync", false, m.epoch);
    expect(m.request).toHaveBeenCalledWith("cron.manage", {
      action: "pause",
      name: "daily-sync",
    });
    expect(opsStore.getSnapshot().cronJobs[0].enabled).toBe(false);

    // Resume job
    m.request.mockResolvedValueOnce({ success: true });
    await opsStore.toggleCronJob("daily-sync", true, m.epoch);
    expect(m.request).toHaveBeenCalledWith("cron.manage", {
      action: "resume",
      name: "daily-sync",
    });
    expect(opsStore.getSnapshot().cronJobs[0].enabled).toBe(true);

    // Stale epoch before toggle does not send RPC
    await opsStore.toggleCronJob("daily-sync", false, m.epoch - 1);
    expect(m.request).toHaveBeenCalledTimes(2);

    // Run job via cron.submit resolves job_id from store and passes exact CronRunParams
    m.request.mockResolvedValueOnce({ session_id: "run-s1", admission_id: "adm-1" });
    const runRes = await opsStore.runCronJob("daily-sync", m.epoch);
    expect(runRes).toEqual({ sessionId: "run-s1", admissionId: "adm-1" });
    expect(m.request).toHaveBeenLastCalledWith("cron.submit", {
      job_id: "cid-100",
      request_id: expect.stringMatching(/^ops-cron-/),
      extra_prompt: null,
    });

    // Stale epoch on runCronJob does not send RPC
    const staleRun = await opsStore.runCronJob("daily-sync", m.epoch - 1);
    expect(staleRun).toBeNull();
    expect(m.request).toHaveBeenCalledTimes(3);
  });

  it("stops and force-kills processes using exact process.stop and process.kill params with epoch fencing", async () => {
    m.activeSessionId = "s1";
    m.request.mockImplementation(async (method: string) => {
      if (method === "process.list") {
        return {
          processes: [
            { session_id: "p1", command: "node a.js", pid: 101, status: "running" },
            { session_id: "p2", command: "node b.js", pid: 102, status: "running" },
          ],
        };
      }
      return {};
    });

    await opsStore.refresh(m.epoch);
    expect(opsStore.getSnapshot().processes).toHaveLength(2);
    m.request.mockReset();

    // Force kill p1 -> process.kill returning error status throws and preserves process
    m.request.mockResolvedValueOnce({ status: "error", error: "denied" });
    await expect(opsStore.stopProcess("p1", true, m.epoch)).rejects.toThrow("denied");
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p1", "p2"]);

    // Force kill p1 -> process.kill with { session_id, process_id }
    m.request.mockResolvedValueOnce({ status: "killed" });
    await opsStore.stopProcess("p1", true, m.epoch);
    expect(m.request).toHaveBeenCalledWith("process.kill", {
      session_id: "s1",
      process_id: "p1",
    });
    expect(opsStore.getSnapshot().processes.map((p) => p.id)).toEqual(["p2"]);

    // Graceful stop p2 -> process.stop with { session_id }
    m.request.mockResolvedValueOnce({ killed: 1 });
    await opsStore.stopProcess("p2", false, m.epoch);
    expect(m.request).toHaveBeenCalledWith("process.stop", {
      session_id: "s1",
    });
    expect(opsStore.getSnapshot().processes).toEqual([]);

    // Stale epoch before call is ignored
    await opsStore.stopProcess("p2", true, m.epoch - 1);
    expect(m.request).toHaveBeenCalledTimes(3);
  });

  it("tests MCP servers and reloads MCP with status refresh and epoch fencing", async () => {
    // Successful test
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

    // Failed test with oauth_needed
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

    // Unsupported -32601 test error handled gracefully
    m.request.mockRejectedValueOnce(Object.assign(new Error("Method not found"), { code: -32601 }));
    const unsupRes = await opsStore.testMcpServer("legacy", m.epoch);
    expect(unsupRes).toEqual({
      ok: false,
      message: "MCP test not supported by this gateway",
    });

    // Reload MCP sends { confirm: true } and refreshes mcp.servers.status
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

    // Epoch fence during in-flight testMcpServer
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
