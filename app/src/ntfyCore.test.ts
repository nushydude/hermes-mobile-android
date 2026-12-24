import { describe, expect, it } from "vitest";
import { ntfyBackoffMs, parseNtfyFrame, parseNtfySubscriptionUrl } from "./ntfyCore";

describe("parseNtfySubscriptionUrl", () => {
  it("parses ntfy:// and https:// tailnet subscription URLs and normalizes host/port", () => {
    expect(
      parseNtfySubscriptionUrl("  ntfy://Desktop.Tailnet.TS.NET:9121/hermes_abc-123  "),
    ).toEqual({
      normalizedUrl: "https://desktop.tailnet.ts.net:9121/hermes_abc-123",
      hostLabel: "desktop.tailnet.ts.net:9121",
      wsUrl: "wss://desktop.tailnet.ts.net:9121/hermes_abc-123/ws",
      topic: "hermes_abc-123",
    });

    expect(parseNtfySubscriptionUrl("https://pc.tailnet.ts.net:443/topic_1")).toEqual({
      normalizedUrl: "https://pc.tailnet.ts.net/topic_1",
      hostLabel: "pc.tailnet.ts.net",
      wsUrl: "wss://pc.tailnet.ts.net/topic_1/ws",
      topic: "topic_1",
    });

    expect(parseNtfySubscriptionUrl("ntfy://host.ts.net/A")).toEqual({
      normalizedUrl: "https://host.ts.net/A",
      hostLabel: "host.ts.net",
      wsUrl: "wss://host.ts.net/A/ws",
      topic: "A",
    });
  });

  it("rejects invalid hosts, schemes, credentials, queries, fragments, backslashes, and paths without leaking input", () => {
    const secretTopic = "super_secret_topic_98765";
    const invalidCases = [
      "",
      "   ",
      `http://pc.tailnet.ts.net/${secretTopic}`,
      `wss://pc.tailnet.ts.net/${secretTopic}`,
      `https://ntfy.sh/${secretTopic}`,
      `https://ts.net/${secretTopic}`,
      `https://.ts.net/${secretTopic}`,
      `https://pc.ts.net.evil.com/${secretTopic}`,
      `https://user:pass@pc.tailnet.ts.net/${secretTopic}`,
      `https://user@pc.tailnet.ts.net/${secretTopic}`,
      `https://pc.tailnet.ts.net/${secretTopic}?since=all`,
      `https://pc.tailnet.ts.net/${secretTopic}?`,
      `https://pc.tailnet.ts.net/${secretTopic}#frag`,
      `https://pc.tailnet.ts.net/${secretTopic}#`,
      `https://pc.tailnet.ts.net/${secretTopic}/nested`,
      `https://pc.tailnet.ts.net/${secretTopic}/`,
      `https://pc.tailnet.ts.net/`,
      `https://pc.tailnet.ts.net:0/${secretTopic}`,
      `https://pc.tailnet.ts.net:70000/${secretTopic}`,
      `https://pc.tailnet.ts.net\\${secretTopic}`,
      `https://pc.tailnet.ts.net/${"a".repeat(65)}`,
      `https://pc.tailnet.ts.net/bad.topic`,
    ];

    for (const input of invalidCases) {
      let caught: Error | null = null;
      try {
        parseNtfySubscriptionUrl(input);
      } catch (err) {
        caught = err as Error;
      }
      expect(caught, `Expected invalid URL to throw: ${input}`).toBeInstanceOf(Error);
      expect(caught?.message).not.toContain(secretTopic);
      if (input.trim()) {
        expect(caught?.message).not.toContain(input.trim());
      }
    }
  });
});

describe("parseNtfyFrame", () => {
  it("parses open and keepalive frames", () => {
    expect(parseNtfyFrame(JSON.stringify({ event: "open", topic: "t" }))).toEqual({
      event: "open",
    });
    expect(parseNtfyFrame(JSON.stringify({ event: "open", time: 1_766_500_000 }))).toEqual({
      event: "open",
      time: 1_766_500_000,
    });
    for (const time of [0, -1, 1.5, "1766500000", null])
      expect(parseNtfyFrame(JSON.stringify({ event: "open", time }))).toEqual({ event: "open" });
    expect(parseNtfyFrame(JSON.stringify({ event: "keepalive" }))).toEqual({
      event: "keepalive",
    });
  });

  it("parses message frames, validates click URL, and defaults priority", () => {
    const valid = parseNtfyFrame(
      JSON.stringify({
        event: "message",
        id: "msg-1",
        title: "Hermes approval",
        message: "Needs attention",
        priority: 5,
        click: "hermesmobile://session/sess-42",
        sequence_id: "seq-9",
      }),
    );
    expect(valid).toEqual({
      event: "message",
      id: "msg-1",
      title: "Hermes approval",
      message: "Needs attention",
      priority: 5,
      click: "hermesmobile://session/sess-42",
      sequence_id: "seq-9",
    });

    const sanitized = parseNtfyFrame(
      JSON.stringify({
        event: "message",
        id: "msg-2",
        priority: 99,
        click: "https://evil.example/phish",
        sequence_id: "   ",
      }),
    );
    expect(sanitized).toEqual({
      event: "message",
      id: "msg-2",
      priority: 3,
    });
  });

  it("parses message_clear frames and rejects invalid frames", () => {
    expect(
      parseNtfyFrame(JSON.stringify({ event: "message_clear", sequence_id: "seq-9", id: "c1" })),
    ).toEqual({
      event: "message_clear",
      sequence_id: "seq-9",
      id: "c1",
    });

    expect(parseNtfyFrame(JSON.stringify({ event: "message_clear" }))).toBeNull();
    expect(parseNtfyFrame(JSON.stringify({ event: "message" }))).toBeNull();
    expect(parseNtfyFrame(JSON.stringify({ event: "unknown" }))).toBeNull();
    expect(parseNtfyFrame("not-json")).toBeNull();
    expect(parseNtfyFrame("[]")).toBeNull();
  });
});

describe("ntfyBackoffMs", () => {
  it("computes bounded exponential backoff with ±20% jitter", () => {
    expect(ntfyBackoffMs(0, 0.5)).toBe(2000);
    expect(ntfyBackoffMs(1, 0.5)).toBe(4000);
    expect(ntfyBackoffMs(2, 0.5)).toBe(8000);
    expect(ntfyBackoffMs(3, 0.5)).toBe(16000);
    expect(ntfyBackoffMs(4, 0.5)).toBe(30000);
    expect(ntfyBackoffMs(10, 0.5)).toBe(30000);

    // ±20% jitter bounds
    expect(ntfyBackoffMs(0, 0)).toBe(1600);
    expect(ntfyBackoffMs(0, 1)).toBe(2400);
    expect(ntfyBackoffMs(5, 0)).toBe(24000);
    expect(ntfyBackoffMs(5, 1)).toBe(36000);
  });
});
