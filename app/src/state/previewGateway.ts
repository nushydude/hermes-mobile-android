export type Fields = Record<string, any>;

const DIFF = `diff --git a/src/layout.ts b/src/layout.ts
--- a/src/layout.ts
+++ b/src/layout.ts
@@ -1 +1 @@
-export const columns = 2;
+export const columns = 3;`;

/**
 * Stands in for Hermes in the browser preview (`?scenario=gateway`): it answers from its own data,
 * and changes that data. `act` hears of each change first, and may refuse it.
 */
export function previewGateway(act: (method: string, params: Fields) => void) {
  const checkpoints = [
    { hash: "4f1c2ab9d0e1", timestamp: "2026-12-20 10:15", message: "Before the new layout" },
    { hash: "77aa01bc33de", timestamp: "2026-12-20 09:40", message: "" },
  ];
  const jobs = [
    { job_id: "job-1", name: "Morning brief", schedule: "every day at 07:30", enabled: true },
    { job_id: "job-2", name: "Weekly report", schedule: "every Monday at 09:00", enabled: false },
  ];
  let processes = [
    { chat: "design", id: "p1", command: "npm run dev", pid: 4120, uptime_seconds: 95 },
    { chat: "design", id: "p2", command: "node watch.js", pid: 4177, uptime_seconds: 80 },
    { chat: "travel", id: "p3", command: "python scrape.py", pid: 5003, uptime_seconds: 7 },
  ];
  const approval = (request_id: string, command: string, more: Fields = {}) => ({
    kind: "approval",
    request_id,
    member_id: "m1",
    task_id: "task-9",
    execution_generation: 4,
    command,
    cwd: "/workspace/hermes",
    ...more,
  });
  const room = {
    room_id: "room-1",
    name: "Release crew",
    members: [{ member_id: "m1", display_name: "Builder" }, { member_id: "m2" }],
  };
  let waiting = [
    approval("act-1", "git push origin main"),
    approval("act-2", "rm -rf dist"),
    approval("act-3", "", { task_id: undefined }), // Hermes left out what it is about
  ];
  const usedChat = (id: string, title: string, tokens: number, more: Fields = {}) => ({
    id,
    title,
    model: "gpt-6.1-sol",
    input_tokens: tokens,
    output_tokens: 0,
    ...more,
  });
  let treeAsked = 0;
  let paused = false;
  let model: Fields = { model: "gpt-6.1-sol", provider: "openai-codex" };
  let effort: string | null = "medium";

  const reads: Record<string, (params: Fields) => unknown> = {
    "model.options": () => ({
      ...model,
      providers: [
        {
          slug: "openai-codex",
          name: "OpenAI Codex",
          models: ["gpt-6.1-sol", "gpt-6-luna", "gpt-6-astra"],
          unavailable_models: ["gpt-6-astra"],
        },
        { slug: "workshop", name: "Workshop PC", is_user_defined: true, models: ["qwen-4-large"] },
        { slug: "other", name: "Someone else's sign-in", models: ["not-for-the-phone"] },
      ],
    }),
    "session.info": () => ({
      reasoning_effort: effort,
      // This provider knows nothing above "high".
      reasoning_effort_wire: effort === "max" ? "high" : effort,
    }),
    "rollback.list": () => ({ enabled: true, checkpoints }),
    "rollback.diff": ({ hash }) =>
      hash === checkpoints[0].hash
        ? { stat: "src/layout.ts | 2 +-", diff: DIFF }
        : { stat: "", diff: "" },
    "rollback.session_diff": () => ({ enabled: true, success: true, diff: DIFF, diff_lines: 6 }),
    "verification.status": () => ({
      verification: {
        status: "failed",
        evidence: { command: "npm test", output_summary: "1 failed" },
      },
    }),
    "subagent.roster": () => ({
      sessions: ["design", "travel"].map((session_id) => ({
        session_id,
        subagents: 0,
        background: processes.filter((row) => row.chat === session_id).length,
      })),
    }),
    "delegation.status": () => ({
      paused,
      max_concurrent_children: 4,
      max_spawn_depth: 2,
      active: [],
    }),
    "approval.pending": () => ({ approvals: [] }),
    "projects.list": () => ({ projects: [] }),
    "projects.tree": () => {
      // The PC is busy the first time.
      if (!treeAsked++) throw new Error("Hermes took too long");
      return {
        projects: [
          {
            id: "hermes",
            label: "Hermes",
            previewSessions: [
              usedChat("design", "Design the new layout", 1_240_000, { estimated_cost_usd: 3.4 }),
              usedChat("empty", "Nothing asked yet", 0),
            ],
          },
          {
            id: "none",
            label: "Home",
            isNoProject: true,
            previewSessions: [
              // Hermes compressed this one, and reports only what its first part used.
              usedChat("travel", "Trip to Oslo", 82_000, {
                actual_cost_usd: 0.4,
                _lineage_ids: ["travel-1", "travel"],
              }),
            ],
          },
        ],
      };
    },
    "agents.list": () => ({ processes: [] }),
    "mcp.servers.status": () => ({ servers: [] }),
    "usage.bars": () => ({ available: false }),
    "process.list": ({ session_id }) => ({
      processes: processes
        .filter((row) => row.chat === session_id)
        // Here Hermes calls the ID of the process itself its session.
        .map(({ chat: _chat, id, ...row }) => ({ ...row, session_id: id, status: "running" })),
    }),
    "groups.list": () => ({ rooms: [room] }),
    "groups.state": () => ({
      room,
      driver_status: { working: true, pending_actions: waiting },
    }),
  };
  const changes: Record<string, (params: Fields) => unknown> = {
    "shell.exec": () => ({ stdout: " M src/layout.ts", stderr: "", code: 0 }),
    "rollback.restore": ({ hash }) =>
      hash === checkpoints[0].hash
        ? { success: true, restored_to: hash, restored_files: ["src/layout.ts"] }
        : { success: false, error: "This checkpoint has no files." },
    "cron.submit": () => ({ session_id: "job-run", admission_id: "run-1" }),
    "cron.manage": ({ action, name }) => {
      const job = jobs.find((row) => row.name === name)!;
      job.enabled = action === "resume";
      return { success: true, job };
    },
    "process.kill": ({ process_id }) => {
      processes = processes.filter((row) => row.id !== process_id);
      return { status: "killed" };
    },
    "process.stop": ({ session_id }) => {
      const left = processes.filter((row) => row.chat !== session_id);
      const killed = processes.length - left.length;
      processes = left;
      return { killed };
    },
    "delegation.pause": (params) => ({ paused: (paused = params.paused) }),
    "groups.approve": ({ request_id, choice }) => {
      waiting = waiting.filter((row) => row.request_id !== request_id);
      return { approved: choice === "once", result: {} };
    },
    "groups.stop": () => {
      const cancelled = waiting.length;
      waiting = [];
      return { cancelled };
    },
  };
  return {
    /** Undefined when this stand-in does not know the method. */
    request(method: string, params: Fields = {}): unknown {
      if (method === "cron.manage" && params.action === "list") return { jobs };
      if (reads[method]) return reads[method](params);
      if (!changes[method]) return undefined;
      act(method, params);
      return changes[method](params);
    },
    mutate(operation: string, payload: Fields): unknown {
      act(operation, payload);
      if (operation === "model") {
        if (payload.model === "qwen-4-large" && payload.confirm !== "yes-1")
          return {
            status: "confirmation_required",
            confirm: "yes-1",
            confirm_message: "The Workshop PC has to start first. That takes about a minute.",
          };
        model = { model: payload.model, provider: payload.provider };
        return { status: "applied" };
      }
      if (operation === "reasoning") {
        effort = payload.effort;
        return { status: payload.effort === "max" ? "deferred" : "applied" };
      }
      return ["edit_policy", "create", "upload", "attach", "send"].includes(operation)
        ? {}
        : undefined;
    },
  };
}
