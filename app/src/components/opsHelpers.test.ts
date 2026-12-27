import { describe, expect, it } from "vitest";
import {
  buildSessionStopConfirmation,
  canApproveRoomAction,
  formatCronToggleError,
  formatRoomActionPreview,
  formatRoomMemberDisplay,
  formatSessionLabel,
} from "./opsHelpers";
import type { OpsProcess } from "../state/opsStore";
import type { PendingGroupApproval } from "../state/projectsStore";

describe("opsHelpers", () => {
  it("builds explicit session-scoped stop confirmations listing all known commands in S and excluding T", () => {
    const p1: OpsProcess = {
      id: "p1",
      sessionId: "sess-S",
      sessionTitle: "Build Worker",
      command: "npm run dev",
      pid: 101,
      status: "running",
      uptimeSeconds: 30,
      exitCode: null,
    };
    const p2: OpsProcess = {
      id: "p2",
      sessionId: "sess-S",
      sessionTitle: "Build Worker",
      command: "tail -f logs/app.log",
      pid: 102,
      status: "running",
      uptimeSeconds: 20,
      exitCode: null,
    };
    const p3: OpsProcess = {
      id: "p3",
      sessionId: "sess-T",
      sessionTitle: "Other Session",
      command: "python serve.py",
      pid: 201,
      status: "running",
      uptimeSeconds: 50,
      exitCode: null,
    };

    const full = buildSessionStopConfirmation(p1, [p1, p2, p3]);
    expect(full.confirmLabel).toBe("Stop chat processes");
    expect(full.sessionDisplay).toBe("Build Worker (sess-S)");
    expect(full.commands).toEqual(["npm run dev (PID 101)", "tail -f logs/app.log (PID 102)"]);
    expect(full.message).toContain("Build Worker (sess-S)");
    expect(full.message).toContain("npm run dev (PID 101)");
    expect(full.message).toContain("tail -f logs/app.log (PID 102)");
    expect(full.message).not.toContain("python serve.py");
    expect(full.message.toLowerCase()).not.toContain("force kill");
    expect(full.message).not.toContain("may be incomplete");

    const partial = buildSessionStopConfirmation(p1, [p1, p2, p3], { inventoryPartial: true });
    expect(partial.message).toContain("may be incomplete");
  });

  it("gates room approval actions on complete details and formats member/preview info", () => {
    const valid: PendingGroupApproval = {
      actionId: "req-1",
      requestId: "req-1",
      memberId: "m-1",
      memberLabel: "Reviewer",
      taskId: "t-1",
      executionGeneration: 2,
      commandPreview: "git push --dry-run",
      scope: "/repo",
      hasActionDetails: true,
    };
    expect(canApproveRoomAction(valid)).toBe(true);
    expect(formatRoomMemberDisplay(valid)).toBe("Reviewer (m-1)");
    expect(formatRoomActionPreview(valid)).toBe("git push --dry-run");

    const missingDetails: PendingGroupApproval = {
      actionId: "req-2",
      memberId: "m-2",
      taskId: "t-2",
      executionGeneration: 1,
      hasActionDetails: false,
    };
    expect(canApproveRoomAction(missingDetails)).toBe(false);
    expect(formatRoomActionPreview(missingDetails)).toBeNull();
    expect(formatRoomMemberDisplay(missingDetails)).toBe("m-2");

    const missingGeneration: PendingGroupApproval = {
      ...valid,
      executionGeneration: null,
    };
    expect(canApproveRoomAction(missingGeneration)).toBe(false);
  });

  it("formats session labels and honest cron toggle errors", () => {
    expect(formatSessionLabel("s-1", "Main Chat")).toBe("Main Chat (s-1)");
    expect(formatSessionLabel("s-1", "s-1")).toBe("Untitled chat (s-1)");
    expect(formatSessionLabel("s-1")).toBe("Untitled chat (s-1)");

    expect(formatCronToggleError(new Error("unavailable"), false)).toBe(
      "Could not pause: unavailable",
    );
    expect(formatCronToggleError(new Error("timeout"), true)).toBe("Could not resume: timeout");
  });
});
