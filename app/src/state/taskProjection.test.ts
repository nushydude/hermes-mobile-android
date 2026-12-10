import { describe, expect, it } from "vitest";
import {
  MAX_TASKS_PER_SESSION,
  projectTaskEvent,
  projectTaskInterrupt,
  projectTaskRoster,
} from "./taskProjection";

describe("observed child task projection", () => {
  const running = () =>
    projectTaskRoster([], [{ subagent_id: "child", goal: "Investigate", status: "running" }]);
  it("does not infer completion from an absent roster entry or an invalid response", () => {
    expect(projectTaskRoster(running(), [])[0].status).toBe("unknown");
    expect(projectTaskRoster(running(), null)[0].status).toBe("running");
  });
  it("keeps explicit completion across a delayed roster and does not invent success", () => {
    const done = projectTaskEvent(running(), "subagent.complete", {
      subagent_id: "child",
      status: "completed",
      summary: "Done",
    });
    expect(projectTaskRoster(done, [{ subagent_id: "child", status: "running" }])[0]).toMatchObject(
      { status: "complete", summary: "Done" },
    );
    expect(
      projectTaskEvent(running(), "subagent.complete", { subagent_id: "child" })[0].status,
    ).toBe("unknown");
    expect(
      projectTaskEvent(running(), "subagent.complete", {
        subagent_id: "child",
        status: "failed",
      })[0].status,
    ).toBe("failed");
    expect(
      projectTaskEvent(running(), "subagent.complete", {
        subagent_id: "child",
        status: "interrupted",
      })[0].status,
    ).toBe("interrupted");
    expect(
      projectTaskEvent(done, "subagent.complete", { subagent_id: "child", status: "failed" })[0]
        .status,
    ).toBe("complete");
  });
  it("records an acknowledged stop as a request and preserves it while live", () => {
    const requested = projectTaskInterrupt(running(), "child", true);
    expect(requested[0].status).toBe("cancel_requested");
    expect(
      projectTaskRoster(requested, [{ subagent_id: "child", status: "running" }])[0].status,
    ).toBe("cancel_requested");
    expect(projectTaskRoster(requested, [])[0].status).toBe("unknown");
    expect(projectTaskInterrupt(running(), "child", false)[0].status).toBe("running");
    expect(
      projectTaskEvent(requested, "subagent.complete", {
        subagent_id: "child",
        status: "completed",
      })[0].status,
    ).toBe("complete");
  });
  it("ignores handles that cannot be addressed safely and bounds records", () => {
    expect(projectTaskEvent([], "subagent.start", { goal: "no identity" })).toEqual([]);
    expect(projectTaskEvent([], "subagent.start", { subagent_id: "x".repeat(513) })).toEqual([]);
    const rows = Array.from({ length: MAX_TASKS_PER_SESSION + 5 }, (_, i) => ({
      subagent_id: String(i),
      status: "running",
    }));
    const projected = projectTaskRoster([], rows);
    expect(projected).toHaveLength(MAX_TASKS_PER_SESSION);
    expect(projected[0].id).toBe("5");
  });
  it("projects spawn_requested, tool, and thinking events while preserving terminal immutability", () => {
    const spawned = projectTaskEvent([], "subagent.spawn_requested", {
      subagent_id: "child",
      goal: "Audit tests",
    });
    expect(spawned[0]).toMatchObject({
      id: "child",
      goal: "Audit tests",
      status: "running",
    });

    const withTool = projectTaskEvent(spawned, "subagent.tool", {
      subagent_id: "child",
      tool_name: "terminal",
      tool_preview: "npm test",
    });
    expect(withTool[0]).toMatchObject({
      status: "running",
      lastTool: "terminal: npm test",
    });

    const withThinking = projectTaskEvent(withTool, "subagent.thinking", {
      subagent_id: "child",
      text: "Checking edge cases",
    });
    expect(withThinking[0]).toMatchObject({
      status: "running",
      lastTool: "terminal: npm test",
      lastThinking: "Checking edge cases",
    });

    const done = projectTaskEvent(withThinking, "subagent.complete", {
      subagent_id: "child",
      status: "completed",
      summary: "All green",
    });
    expect(done[0]).toMatchObject({
      status: "complete",
      summary: "All green",
      lastTool: "terminal: npm test",
      lastThinking: "Checking edge cases",
    });

    const afterLateTool = projectTaskEvent(done, "subagent.tool", {
      subagent_id: "child",
      tool_name: "late_tool",
    });
    expect(afterLateTool[0]).toMatchObject({
      status: "complete",
      lastTool: "terminal: npm test",
    });

    const afterLateThinking = projectTaskEvent(done, "subagent.thinking", {
      subagent_id: "child",
      text: "Late thought",
    });
    expect(afterLateThinking[0]).toMatchObject({
      status: "complete",
      lastThinking: "Checking edge cases",
    });

    const afterLateSpawn = projectTaskEvent(done, "subagent.spawn_requested", {
      subagent_id: "child",
      goal: "Audit tests",
    });
    expect(afterLateSpawn[0].status).toBe("complete");
  });
});
