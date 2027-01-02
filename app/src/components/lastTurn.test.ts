import { describe, expect, it, vi } from "vitest";
import type { ChatState } from "../types";

vi.mock("@hermes-mobile/protocol", () => ({
  jsonRpcErrorReason: (error: { data?: { reason?: unknown } }) => error.data?.reason,
}));
import { lastOwnTurn, sameTurn, turnOf, typedText, undoRefusal, withoutTurn } from "./lastTurn";

const user = (row_id: number, text: string, more = {}) => ({ role: "user", row_id, text, ...more });
const hermes = (row_id: number, text = "Answer") => ({ role: "assistant", row_id, text });
const image = "data:image/png;base64,AAAA";

describe("lastOwnTurn", () => {
  it("is the newest message of the owner, with what it says", () => {
    const rows = [user(1, "First"), hermes(2), user(3, "Second"), hermes(4), { role: "tool" }];
    expect(lastOwnTurn(rows)).toEqual({ rowId: 3, newest: 3, text: "Second", sendable: true });
    expect(lastOwnTurn([])).toBeNull();
    expect(lastOwnTurn([hermes(2), null, "odd"])).toBeNull();
  });
  it("passes over what Hermes wrote in the owner's place, and rows that are not saved yet", () => {
    const rows = [
      user(1, "Mine"),
      user(2, "Done", { display_kind: "async_delegation_complete" }),
      user(3, "[IMPORTANT: Background process 7 ended]"),
      { role: "user", text: "Not saved" },
    ];
    expect(lastOwnTurn(rows)).toMatchObject({ rowId: 1, newest: 3 });
  });
  it("keeps the words of a correction and the name of a skill", () => {
    expect(lastOwnTurn([user(1, "Use blue", { display_kind: "steer" })])?.kind).toBe("steer");
    expect(lastOwnTurn([user(1, "/plan", { display_kind: "skill_invocation" })])).toEqual({
      rowId: 1,
      newest: 1,
      text: "/plan",
      sendable: true,
      kind: "skill_invocation",
    });
  });
  it("does not reach behind a summary", () => {
    const summary = { row_kind: "compaction", role: "system", row_id: 5, text: "Summary" };
    expect(lastOwnTurn([user(1, "Old"), summary, hermes(6)])).toBeNull();
    expect(lastOwnTurn([summary, user(6, "New")])?.rowId).toBe(6);
    // Hermes can also keep the newest messages only in its summary.
    expect(lastOwnTurn([user(1, "Old"), user(6, "New", { archived: true }), hermes(7)])).toBeNull();
    expect(lastOwnTurn([user(1, "Old", { archived: true }), user(6, "New")])?.rowId).toBe(6);
    expect(lastOwnTurn([user(6, "New"), { ...hermes(7), archived: true }])?.rowId).toBe(6);
  });
});

it("counts the messages after it as part of the turn", () => {
  const turn = { rowId: 3, newest: 3, text: "Second", sendable: true };
  expect([3, 4].map((id) => turnOf(turn, id))).toEqual([turn, turn]);
  expect([2, undefined, "4"].map((id) => turnOf(turn, id))).toEqual([null, null, null]);
  expect(turnOf(null, 3)).toBeNull();
});

it("sees a turn that Hermes started after it", () => {
  const seen = { rowId: 3, newest: 3 };
  expect(sameTurn(seen, { rowId: 3, newest: 3 })).toBe(true);
  for (const now of [null, { rowId: 3, newest: 5 }, { rowId: 5, newest: 5 }])
    expect(sameTurn(seen, now)).toBe(false);
});

describe("typedText", () => {
  it.each([
    ["Plain  text\n", "Plain  text\n", true],
    [
      [
        { type: "text", text: "One " },
        { type: "input_text", text: "two" },
      ],
      "One two",
      true,
    ],
    [
      [
        { type: "text", text: "Look" },
        { type: "image_url", image_url: { url: image } },
      ],
      "Look",
      false,
    ],
    [`Look\n${image}`, "Look", false],
    [
      [
        { type: "text", text: "Listen" },
        { type: "input_audio", data: "x" },
      ],
      "Listen",
      false,
    ],
    ["  ", "  ", false],
    [undefined, "", false],
  ])("reads %j", (content, text, sendable) => {
    expect(typedText(content)).toEqual({ text, sendable });
  });
});

it("cuts the chat at the turn, with what was on its way for it", () => {
  const chat = {
    messages: [user(1, "First"), hermes(2), user(3, "Second"), hermes(4), { role: "assistant" }],
    localMessages: [{ submission_id: "a", row_ids: [3] }, { submission_id: "b" }],
    liveText: "Ans",
    blocks: [{}],
  } as unknown as ChatState;
  const kept = withoutTurn(chat, 3);
  expect(kept.messages).toEqual(chat.messages.slice(0, 2));
  expect(kept.localMessages.map((item) => item.submission_id)).toEqual(["b"]);
  expect(kept).toMatchObject({ liveText: "", blocks: [] });
  expect(withoutTurn(chat, 9)).toBe(chat);
  expect(withoutTurn(chat, undefined)).toBe(chat);
});

it.each([
  [{ reason: "session_busy" }, "still working"],
  [{ reason: "invalid_params", detail: "compacted: was summarized" }, "only a summary"],
  [{ reason: "invalid_params", detail: "no longer in session history" }, "has just changed"],
  [{ reason: "stale_generation" }, "has just changed"],
  [{ reason: "permission_denied" }, "does not allow"],
])("says why Hermes refused: %j", (data, text) => {
  expect(undoRefusal({ message: String(data.reason), data } as never)).toContain(text);
});
