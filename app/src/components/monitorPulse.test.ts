import { describe, expect, it } from "vitest";
import type { ChatState, SessionRow } from "../types";
import { formatMonitorPulse } from "./monitorPulse";

function makeChat(overrides: Partial<ChatState> = {}): ChatState {
  return {
    snapshot: null,
    messages: [],
    liveText: "",
    blocks: [],
    prompts: [],
    pending: [],
    usage: null,
    running: false,
    localMessages: [],
    partialUnavailable: false,
    cursor: undefined,
    ...overrides,
  };
}

describe("formatMonitorPulse", () => {
  it("reports idle connected state when ready with no active work", () => {
    expect(
      formatMonitorPulse({
        connection: "ready",
        sessions: [{ id: "s1", title: "General", running: false }],
        chats: { s1: makeChat() },
      }),
    ).toEqual({
      title: "Hermes · Connected",
      body: "Monitoring for approvals and updates",
      urgentCount: 0,
      runningCount: 0,
    });
  });

  it("formats offline, connecting, reconnecting, auth-failed, refused, and incompatible states with counts", () => {
    expect(
      formatMonitorPulse({
        connection: "offline",
        sessions: [],
        chats: {},
      }),
    ).toMatchObject({
      title: "Hermes · Offline",
      body: "Waiting for connection",
      urgentCount: 0,
      runningCount: 0,
    });

    expect(
      formatMonitorPulse({
        connection: "connecting",
        sessions: [],
        chats: {},
      }),
    ).toMatchObject({
      title: "Hermes · Connecting…",
      body: "Connecting to Hermes",
    });

    expect(
      formatMonitorPulse({
        connection: "reconnecting",
        sessions: [{ id: "s1", title: "Deploy", running: true }],
        chats: {
          s1: makeChat({
            running: true,
            prompts: [{ prompt_id: "p1", question: "Secret question?" }],
          }),
        },
      }),
    ).toEqual({
      title: "Hermes · Reconnecting…",
      body: "Reconnecting to Hermes · 1 needs you · 1 running",
      urgentCount: 1,
      runningCount: 1,
    });

    expect(
      formatMonitorPulse({
        connection: "auth-failed",
        sessions: [],
        chats: {},
      }),
    ).toMatchObject({
      title: "Hermes · Offline",
      body: "Authentication required",
    });

    expect(formatMonitorPulse({ connection: "refused", sessions: [], chats: {} })).toMatchObject({
      title: "Hermes · Offline",
      body: "Connection refused, trying again",
    });

    expect(
      formatMonitorPulse({
        connection: "incompatible",
        sessions: [],
        chats: {},
      }),
    ).toMatchObject({
      title: "Hermes · Offline",
      body: "Gateway update required",
    });
  });

  it("deduplicates running sessions across sessions list and chats map", () => {
    const sessions: SessionRow[] = [
      { id: "s1", title: "hermes-mobile", running: true },
      { id: "s2", title: "backend", running: true },
    ];
    const pulse = formatMonitorPulse({
      connection: "ready",
      sessions,
      chats: {
        s1: makeChat({ running: true }),
        s3: makeChat({ running: true }),
      },
    });
    expect(pulse.runningCount).toBe(3);
    expect(pulse.title).toBe("Hermes · 3 running");
    expect(pulse.body).toBe("hermes-mobile · Active turn in progress");
  });

  it("names the active session and latest running tool while ignoring finished tools", () => {
    const pulse = formatMonitorPulse({
      connection: "ready",
      sessions: [{ id: "s1", title: "hermes-mobile", running: true }],
      chats: {
        s1: makeChat({
          running: true,
          blocks: [
            {
              type: "tool.start",
              payload: { name: "bash", args: { command: "cat /etc/shadow" } },
            } as any,
            {
              type: "tool.complete",
              payload: { name: "read_file", result: "SECRET_TOKEN_123" },
            } as any,
          ],
        }),
      },
    });
    expect(pulse).toEqual({
      title: "Hermes · 1 running",
      body: "hermes-mobile · running bash",
      urgentCount: 0,
      runningCount: 1,
    });
    expect(pulse.body).not.toContain("shadow");
    expect(pulse.body).not.toContain("SECRET_TOKEN_123");
  });

  it("falls back cleanly when running session has no title or only completed tools", () => {
    const onlyFinishedTools = formatMonitorPulse({
      connection: "ready",
      sessions: [],
      chats: {
        s1: makeChat({
          running: true,
          liveText: "Private assistant streaming text",
          blocks: [{ type: "tool.result", payload: { name: "bash" } } as any],
        }),
      },
    });
    expect(onlyFinishedTools.title).toBe("Hermes · 1 running");
    expect(onlyFinishedTools.body).toBe("Active turn in progress");
    expect(onlyFinishedTools.body).not.toContain("Private assistant");
  });

  it("prioritizes urgent prompts over running status and includes running count when both apply", () => {
    const pulse = formatMonitorPulse({
      connection: "ready",
      sessions: [
        { id: "s1", title: "Release prep", running: true },
        { id: "s2", title: "DB migration", running: false },
      ],
      chats: {
        s1: makeChat({ running: true }),
        s2: makeChat({
          prompts: [
            { prompt_id: "p1", command: "rm -rf /secret", question: "Should I wipe prod?" },
            { prompt_id: "p2", question: "Confirm password?" },
          ],
        }),
      },
    });
    expect(pulse).toEqual({
      title: "Hermes · 2 needs you · 1 running",
      body: "DB migration · Waiting for your approval or answer.",
      urgentCount: 2,
      runningCount: 1,
    });
    expect(pulse.body).not.toContain("rm -rf");
    expect(pulse.body).not.toContain("wipe prod");
    expect(pulse.body).not.toContain("password");
  });

  it("falls back to generic waiting message when urgent session is untitled and sanitizes control/bidi chars", () => {
    const untitled = formatMonitorPulse({
      connection: "ready",
      sessions: [],
      chats: {
        s1: makeChat({ prompts: [{ prompt_id: "p1" }] }),
      },
    });
    expect(untitled.title).toBe("Hermes · 1 needs you");
    expect(untitled.body).toBe("Waiting for your approval or answer.");

    const longDirtyTitle = `a\n\u202eb ${"x".repeat(120)}`;
    const sanitized = formatMonitorPulse({
      connection: "ready",
      sessions: [{ id: "s1", title: longDirtyTitle, running: true }],
      chats: {
        s1: makeChat({
          running: true,
          blocks: [
            { type: "tool.progress", payload: { tool_name: "run\u202e_shell\n_cmd" } } as any,
          ],
        }),
      },
    });
    expect(sanitized.body).not.toMatch(/[\n\u202e]/);
    expect(sanitized.body).toContain("running run _shell _cmd");
    expect(sanitized.body.length).toBeLessThan(120);
  });

  it("omits session titles and active tool names when showTitles is false", () => {
    const pulse = formatMonitorPulse(
      {
        connection: "ready",
        sessions: [
          { id: "s1", title: "Payroll Secret Chat", running: true },
          { id: "s2", title: "Private HR", running: false },
        ],
        chats: {
          s1: makeChat({
            running: true,
            blocks: [{ type: "tool.start", payload: { name: "bash" } } as any],
          }),
          s2: makeChat({
            prompts: [{ prompt_id: "p1", command: "cat /secret" }],
          }),
        },
      },
      { showTitles: false, attentionCount: 2 },
    );

    expect(pulse.urgentCount).toBe(2);
    expect(pulse.runningCount).toBe(1);
    expect(pulse.body).toBe("2 waiting · 1 running");
    expect(pulse.body).not.toContain("Payroll");
    expect(pulse.body).not.toContain("Private HR");
    expect(pulse.body).not.toContain("bash");

    const idleAnon = formatMonitorPulse(
      {
        connection: "ready",
        sessions: [],
        chats: {},
      },
      { showTitles: false },
    );
    expect(idleAnon.body).toBe("Connected and idle");
  });

  it("counts waiting password, secret and code requests", () => {
    const pulse = formatMonitorPulse({
      connection: "ready",
      sessions: [],
      chats: { s: makeChat({ prompts: [{ prompt_id: "p1" }] }) },
      secureRequest: { id: 1, method: "sudo", params: { command: "rm -r /srv" } },
      secureWaiting: 1,
    });
    expect(pulse.title).toBe("Hermes · 3 needs you");
    expect(pulse.body).not.toContain("rm -r");
  });
});
