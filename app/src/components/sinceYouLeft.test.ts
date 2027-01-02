import { describe, expect, it } from "vitest";
import type { ChatState } from "../types";
import { buildSinceYouLeft, buildSinceYouLeftKey } from "./sinceYouLeft";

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

const fixedFormatTime = (ts: number) => `T+${Math.floor((ts - 1700000000000) / 60000)}m`;

describe("sinceYouLeft", () => {
  it("builds deterministic header for First check vs Since <time> and orders all 4 sections", () => {
    const base = 1700000000000;
    const origin = "https://gw-a.example";

    const model = buildSinceYouLeft({
      origin,
      lastReviewedAt: base + 10 * 60000,
      now: base + 60 * 60000,
      connected: true,
      connectionState: "ready",
      sessions: [
        { id: "s-need", title: "Website", running: false, last_active_at: base + 30 * 60000 },
        {
          id: "s-done-new",
          title: "Trip planning",
          running: false,
          preview: "Itinerary ready",
          last_active_at: base + 20 * 60000,
        },
        {
          id: "s-done-old",
          title: "Old chat",
          running: false,
          preview: "Old reply",
          last_active_at: base + 5 * 60000,
        },
        {
          id: "s-running",
          title: "Active build",
          running: true,
          preview: "Running...",
          last_active_at: base + 40 * 60000,
        },
        { id: "s-uncertain", title: "Research", running: false, last_active_at: base + 25 * 60000 },
        { id: "s-fail", title: "Invoices", running: true, last_active_at: base + 15 * 60000 },
      ],
      chats: {
        "s-uncertain": makeChat({
          pending: [{ status: "unknown", admission_id: "adm-1" }],
        }),
      },
      attentionItems: [
        {
          sessionId: "s-need",
          sessionTitle: "Website",
          promptId: "p-1",
          kind: "approval",
          command: "npm run deploy",
          verified: true,
          stale: false,
        },
      ],
      outbox: [
        {
          submission_id: "sub-1",
          session_id: "s-uncertain",
          text: "check status",
          enqueue_order: 1,
          error: "Connection dropped after send",
        } as any,
      ],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          "s-need": { lastCheckedAt: base + 55 * 60000, status: "ok", pendingCount: 1 },
          "s-fail": {
            lastCheckedAt: base + 32 * 60000,
            status: "error",
            error: "Timeout",
            pendingCount: 0,
          },
        },
        checkedCount: 1,
        totalEligibleCount: 2,
        failedSessionIds: ["s-fail"],
        partialCoverage: true,
        lastRefreshAt: base + 55 * 60000,
        approvalDiscoverySupported: true,
        error: "Timeout",
      },
      formatTime: fixedFormatTime,
    });

    expect(model.headerText).toBe("Since T+10m · 1 of 2 chats checked");
    expect(model.hasGap).toBe(true);
    expect(model.canShowAllClear).toBe(false);
    expect(model.sections.map((s) => s.id)).toEqual([
      "needs_you",
      "finished",
      "delivery_uncertain",
      "could_not_check",
    ]);

    expect(model.sections[0].items[0]).toMatchObject({
      sessionId: "s-need",
      actionLabel: "Review",
      actionKind: "review",
    });
    // s-done-old (5m) <= lastReviewedAt (10m) is excluded; s-running is excluded
    expect(model.sections[1].items.map((i) => i.sessionId)).toEqual(["s-done-new"]);
    expect(model.sections[1].items[0]).toMatchObject({
      actionLabel: "Open answer",
      summary: "Itinerary ready",
    });
    expect(model.sections[2].items.map((i) => i.eventId)).toEqual([
      "delivery:adm-1",
      "delivery:sub-1",
    ]);
    expect(model.sections[3].items[0]).toMatchObject({
      sessionId: "s-fail",
      actionLabel: "Retry",
      actionKind: "retry_session",
    });
    expect(model.sections[3].items[0].summary).toContain("Last seen T+32m");
  });

  it("shows First check when lastReviewedAt is null and deduplicates by (origin, sessionId, eventId)", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: null,
      now: base + 60 * 60000,
      connected: true,
      sessions: [{ id: "s1", title: "Deploy", unread: true }],
      chats: {
        s1: makeChat({
          localMessages: [
            { submission_id: "sub-dup", text: "hi", status: "failed", enqueue_order: 1 },
          ],
        }),
      },
      attentionItems: [
        { sessionId: "s1", promptId: "p1", kind: "approval", command: "ls", verified: false },
        { sessionId: "s1", promptId: "p1", kind: "approval", command: "ls", verified: false },
      ],
      outbox: [
        {
          submission_id: "sub-dup",
          session_id: "s1",
          text: "hi",
          enqueue_order: 1,
          error: "Timeout",
        } as any,
      ],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: { lastCheckedAt: base + 60 * 60000, status: "ok", pendingCount: 1 },
        },
        checkedCount: 1,
        totalEligibleCount: 1,
        failedSessionIds: [],
        partialCoverage: false,
        lastRefreshAt: base + 60 * 60000,
        approvalDiscoverySupported: true,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    expect(model.headerText).toBe("First check · 1 of 1 chats checked");
    expect(model.sections.find((s) => s.id === "needs_you")?.items).toHaveLength(1);
    // Unverified fleet item routes to Open chat instead of blind Review
    expect(model.sections.find((s) => s.id === "needs_you")?.items[0].actionKind).toBe("open_chat");
    // Duplicate submission_id across outbox and localMessages is deduplicated
    expect(model.sections.find((s) => s.id === "delivery_uncertain")?.items).toHaveLength(1);
    expect(model.sections.find((s) => s.id === "delivery_uncertain")?.items[0].key).toBe(
      buildSinceYouLeftKey("https://gw-a.example", "s1", "delivery:sub-dup"),
    );
  });

  it("never sets canShowAllClear when partialCoverage or replay/transcript gap exists", () => {
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: null,
      now: 1700000000000,
      connected: true,
      historyTruncated: true,
      sessions: [],
      chats: {
        s1: makeChat({ partialUnavailable: true }),
      },
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {},
        checkedCount: 0,
        totalEligibleCount: 0,
        failedSessionIds: [],
        partialCoverage: false,
        lastRefreshAt: 1700000000000,
        approvalDiscoverySupported: false,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    expect(model.hasGap).toBe(true);
    expect(model.canShowAllClear).toBe(false);
    expect(model.coverageGaps.length).toBeGreaterThanOrEqual(2);
    for (const gap of model.coverageGaps) {
      expect(gap).not.toMatch(/replay gap|transcript replay/i);
    }
  });

  it("does not treat historyTruncated alone as a coverage gap", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: true,
      historyTruncated: true,
      sessions: [],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: { lastCheckedAt: base + 1000, status: "ok", pendingCount: 0 },
        },
        checkedCount: 1,
        totalEligibleCount: 1,
        failedSessionIds: [],
        partialCoverage: false,
        lastRefreshAt: base + 1000,
        approvalDiscoverySupported: true,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    expect(model.hasGap).toBe(false);
    expect(model.coverageGaps).toEqual([]);
    expect(model.canShowAllClear).toBe(true);
  });

  it("uses plain-English gap messages without replay jargon", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: false,
      connectionState: "offline",
      sessions: [],
      chats: {
        s1: makeChat({ partialUnavailable: true }),
      },
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: { lastCheckedAt: base, status: "error", error: "Timeout", pendingCount: 0 },
          s2: { lastCheckedAt: null, status: "unchecked", pendingCount: 0 },
        },
        checkedCount: 0,
        totalEligibleCount: 2,
        failedSessionIds: ["s1"],
        partialCoverage: true,
        lastRefreshAt: base,
        approvalDiscoverySupported: true,
        error: "Timeout",
      },
      formatTime: fixedFormatTime,
    });

    expect(model.coverageGaps).toEqual([
      "Gateway is offline. Showing last saved status until it reconnects.",
      "Couldn't check 1 chat (Timeout).",
      "1 chat hasn't been checked yet.",
      "Some messages missed live sync — open the chat to reload them.",
    ]);
    for (const gap of model.coverageGaps) {
      expect(gap).not.toMatch(/replay gap|transcript replay/i);
    }
  });

  it("emits a plain-English gap when roster refresh failed with no failed or unchecked chats", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: true,
      sessions: [],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {},
        checkedCount: 0,
        totalEligibleCount: 0,
        failedSessionIds: [],
        partialCoverage: true,
        rosterFailed: true,
        lastRefreshAt: base + 1000,
        approvalDiscoverySupported: true,
        error: "Roster timeout",
      },
      formatTime: fixedFormatTime,
    });

    expect(model.hasGap).toBe(true);
    expect(model.canShowAllClear).toBe(false);
    expect(model.coverageGaps).toEqual([
      "Couldn't refresh the full list of active chats (Roster timeout).",
    ]);
  });

  it("routes Could not check rows to Open chat when gateway cannot list requests", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: true,
      sessions: [{ id: "s1", title: "Alpha" }],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: {
            lastCheckedAt: null,
            status: "unchecked",
            error: "This gateway cannot list the requests of all chats",
            pendingCount: 0,
          },
        },
        checkedCount: 0,
        totalEligibleCount: 1,
        failedSessionIds: [],
        partialCoverage: true,
        rosterFailed: false,
        lastRefreshAt: base + 1000,
        approvalDiscoverySupported: false,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    const row = model.sections.find((s) => s.id === "could_not_check")?.items[0];
    expect(row).toMatchObject({ actionKind: "open_chat", actionLabel: "Open chat" });
  });

  it("does not misattribute a roster error to failed chats", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: true,
      sessions: [],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: { lastCheckedAt: null, status: "error", pendingCount: 0 },
        },
        checkedCount: 0,
        totalEligibleCount: 1,
        failedSessionIds: ["s1"],
        partialCoverage: true,
        rosterFailed: true,
        lastRefreshAt: base + 1000,
        approvalDiscoverySupported: true,
        error: "Roster boom",
      },
      formatTime: fixedFormatTime,
    });

    expect(model.coverageGaps).toEqual([
      "Couldn't check 1 chat.",
      "Couldn't refresh the full list of active chats (Roster boom).",
    ]);
  });

  it("sets canShowAllClear only when connected, zero gaps, and zero items", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-a.example",
      lastReviewedAt: base,
      now: base + 1000,
      connected: true,
      sessions: [],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {
          s1: { lastCheckedAt: base + 1000, status: "ok", pendingCount: 0 },
        },
        checkedCount: 1,
        totalEligibleCount: 1,
        failedSessionIds: [],
        partialCoverage: false,
        lastRefreshAt: base + 1000,
        approvalDiscoverySupported: true,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    expect(model.hasGap).toBe(false);
    expect(model.totalCount).toBe(0);
    expect(model.canShowAllClear).toBe(true);
  });

  it("sorts finished items chronologically and isolates origin-scoped dedup keys", () => {
    const base = 1700000000000;
    const model = buildSinceYouLeft({
      origin: "https://gw-b.example",
      lastReviewedAt: base,
      now: base + 120 * 60000,
      connected: true,
      sessions: [
        { id: "s-late", title: "Later", last_active_at: base + 50 * 60000, preview: "Second" },
        { id: "s-early", title: "Earlier", last_active_at: base + 20 * 60000, preview: "First" },
      ],
      chats: {},
      attentionItems: [],
      outbox: [],
      queuedEdits: [],
      fleet: {
        sessionCoverage: {},
        checkedCount: 0,
        totalEligibleCount: 0,
        failedSessionIds: [],
        partialCoverage: false,
        lastRefreshAt: base + 60 * 60000,
        approvalDiscoverySupported: true,
        error: null,
      },
      formatTime: fixedFormatTime,
    });

    expect(model.sections[0].items.map((i) => i.sessionId)).toEqual(["s-early", "s-late"]);
    expect(model.sections[0].items[0].origin).toBe("https://gw-b.example");
  });
});
