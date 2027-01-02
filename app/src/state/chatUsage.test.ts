import { describe, expect, it } from "vitest";
import { describeUsage, parseChatUsage } from "./chatUsage";

const chat = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  title: `Chat ${id}`,
  input_tokens: 0,
  output_tokens: 0,
  actual_cost_usd: null,
  estimated_cost_usd: null,
  ...more,
});

describe("parseChatUsage", () => {
  it("puts the chats and projects that used the most first", () => {
    const usage = parseChatUsage({
      projects: [
        {
          id: "p1",
          label: "App",
          previewSessions: [
            chat("a", { input_tokens: 900, output_tokens: 100, estimated_cost_usd: 0.5 }),
            chat("b", { input_tokens: 10, actual_cost_usd: 0.25, estimated_cost_usd: 9 }),
            chat("unused"),
          ],
        },
        {
          id: "__no_project__",
          label: "Home",
          isNoProject: true,
          previewSessions: [chat("c", { output_tokens: 5000, model: "gpt-6.1-sol" })],
        },
        { id: "p2", label: "Nothing here", previewSessions: [] },
      ],
    })!;
    expect(usage.chats).toEqual([
      {
        id: "c",
        title: "Chat c",
        model: "gpt-6.1-sol",
        tokens: 5000,
        cost: null,
        estimated: false,
      },
      { id: "a", title: "Chat a", tokens: 1000, cost: 0.5, estimated: true },
      { id: "b", title: "Chat b", tokens: 10, cost: 0.25, estimated: false },
    ]);
    expect(usage.projects).toEqual([
      {
        id: "__no_project__",
        name: "No project",
        chats: 1,
        tokens: 5000,
        cost: null,
        estimated: false,
      },
      { id: "p1", name: "App", chats: 3, tokens: 1010, cost: 0.75, estimated: true },
    ]);
    expect(usage.total).toEqual({ tokens: 6010, cost: 0.75, estimated: true });
    expect(usage.counted).toBe(4);
  });

  it("counts a chat once and names one that has no title", () => {
    const again = chat("a", { title: null, preview: "Plan the trip\nto Oslo", input_tokens: 5 });
    const usage = parseChatUsage({
      projects: [
        { id: "p1", label: "", previewSessions: [again, again] },
        { id: "p2", label: "Second", previewSessions: [again] },
        { id: "p3", previewSessions: [chat("b", { title: " ", output_tokens: 3 })] },
      ],
    })!;
    expect(usage.chats.map((row) => row.title)).toEqual(["Plan the trip", "Untitled chat"]);
    expect(usage.projects.map((row) => [row.name, row.chats])).toEqual([
      ["Unnamed project", 1],
      ["Unnamed project", 1],
    ]);
    expect(usage.total.tokens).toBe(8);
  });

  it("says when Hermes reports only the first part of a chat", () => {
    const long = chat("tip", { input_tokens: 900, actual_cost_usd: 2, _lineage_ids: ["a", "tip"] });
    const whole = chat("b", { input_tokens: 100, _lineage_ids: ["b"] });
    const usage = parseChatUsage({
      projects: [
        { id: "p1", label: "App", previewSessions: [long] },
        { id: "p2", label: "Trip", previewSessions: [whole] },
      ],
    })!;
    expect(usage.chats.map((row) => row.partial)).toEqual([true, undefined]);
    expect(usage.projects.map((row) => row.partial)).toEqual([true, undefined]);
    expect(usage.total).toMatchObject({ tokens: 1000, partial: true });
  });

  it("ignores what it cannot read", () => {
    expect(parseChatUsage(null)).toBeNull();
    expect(parseChatUsage({ projects: "none" })).toBeNull();
    const usage = parseChatUsage({
      projects: [
        null,
        { previewSessions: "x" },
        {
          previewSessions: [
            null,
            { title: "no id", input_tokens: 5 },
            chat("a", { input_tokens: -4, output_tokens: "9", estimated_cost_usd: Number.NaN }),
          ],
        },
      ],
    })!;
    expect(usage).toEqual({
      chats: [],
      projects: [],
      total: { tokens: 0, cost: null, estimated: false },
      counted: 1,
    });
  });
});

it("writes tokens and cost for people", () => {
  const say = (tokens: number, cost: number | null = null, estimated = false) =>
    describeUsage({ tokens, cost, estimated });
  expect(say(1)).toBe("1 token");
  expect(say(999)).toBe("999 tokens");
  expect(say(1000)).toBe("1K tokens");
  expect(say(12_345)).toBe("12.3K tokens");
  expect(say(999_949)).toBe("999.9K tokens");
  expect(say(999_950)).toBe("1M tokens");
  expect(say(3_450_000, 3.4)).toBe("3.5M tokens · $3.40");
  expect(say(20, 12.345, true)).toBe("20 tokens · about $12.35");
  expect(say(20, 0.001, true)).toBe("20 tokens · less than $0.01");
  const partial = { tokens: 1200, cost: 3.4, estimated: true, partial: true } as const;
  expect(describeUsage(partial, " and ")).toBe("at least 1.2K tokens and at least $3.40");
  expect(describeUsage({ ...partial, cost: 0.001 })).toBe("at least 1.2K tokens");
});
