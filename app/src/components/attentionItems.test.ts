import { describe, expect, it } from "vitest";
import { emptyChat } from "../state/reducer";
import type { ChatState } from "../types";
import { attentionItemKey, attentionItems, keepOrder, type AttentionItem } from "./attentionItems";

const chat = (prompts: unknown[], execution_generation: number | null = 1) =>
  ({
    ...emptyChat(),
    prompts,
    snapshot: execution_generation === null ? null : { execution_generation },
  }) as unknown as ChatState;
const list = (input: Partial<Parameters<typeof attentionItems>[0]>) =>
  attentionItems({ chats: {}, sessions: [], pendingTitles: {}, approvals: [], ...input });

describe("attentionItems", () => {
  it("puts the request with the least time first", () => {
    const items = list({
      chats: {
        a: chat([{ prompt_id: "none" }, { prompt_id: "late", expiresAt: 900 }]),
        b: chat([{ prompt_id: "soon", expiresAt: 100 }, { prompt_id: "none" }]),
      },
      sessions: [{ id: "a", title: "First" }, { id: "b" }],
      pendingTitles: { b: "Renamed" },
      approvals: [{ session_id: "c", prompt_id: "found", kind: "approval", command: "ls" }],
    });
    expect(items.map(attentionItemKey)).toEqual([
      "b:soon",
      "a:late",
      "a:none",
      "b:none",
      "c:found",
    ]);
    expect(items.map((item) => item.sessionTitle)).toEqual([
      "Renamed",
      "First",
      "First",
      "Renamed",
      "Untitled chat",
    ]);
  });

  it("keeps what the chat holds and takes only the gaps from the check", () => {
    const [item, ...others] = list({
      chats: { a: chat([{ prompt_id: "p", command: "ls", expiresAt: 100 }], 4) },
      approvals: [
        {
          session_id: "a",
          prompt_id: "p",
          kind: "approval",
          command: "old",
          description: "Why",
          execution_generation: 3,
          stale: true,
        },
      ],
      origin: "https://pc.invalid",
    });
    expect(others).toEqual([]);
    expect(item).toMatchObject({
      command: "ls",
      description: "Why",
      executionGeneration: 4,
      expiresAt: 100,
      origin: "https://pc.invalid",
      source: "canonical",
      verified: true,
      stale: false,
    });
  });

  it("trusts a request only with a snapshot and a run number", () => {
    const verified = (value: ChatState) => list({ chats: { a: value } })[0].verified;
    expect(verified(chat([{ prompt_id: "p" }]))).toBe(true);
    expect(verified(chat([{ prompt_id: "p", execution_generation: 2 }], null))).toBe(false);
    expect(verified(chat([{ prompt_id: "p" }], -1))).toBe(false);
    expect(list({ chats: { a: chat([null, "text", {}, { prompt_id: " " }]) } })).toEqual([]);
  });
});

it("an open list keeps its order and puts new requests last", () => {
  const item = (promptId: string) => ({ sessionId: "s", promptId }) as AttentionItem;
  const order = (shown: string[], ids: string[]) =>
    keepOrder(
      shown.map((id) => `s:${id}`),
      ids.map(item),
    ).map(({ promptId }) => promptId);
  expect(order(["b", "gone", "a"], ["new", "a", "newer", "b"])).toEqual(["b", "a", "new", "newer"]);
  expect(order([], ["b", "a"])).toEqual(["b", "a"]);
});
