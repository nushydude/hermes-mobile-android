import { expect, it } from "vitest";
import type { ChatState } from "../types";
import { chatRowOrigin, chatRowRange, joinChats, splitChats } from "./chatRows";
import { emptyChat } from "./reducer";

const origin = "https://pc.test";
const chat: ChatState = {
  ...emptyChat(),
  messages: [{ row_id: 1, role: "user", text: "Hello" }],
  snapshot: { session_id: "s", execution_generation: 2 } as any,
  localMessages: [{ submission_id: "a", text: "Waits", status: "pending", enqueue_order: 1 }],
};
const read = (rows: Map<string, unknown>) =>
  [...rows].map(([key, value]) => ({ key, value: JSON.stringify(value) }));

it("takes the large parts out of a chat and puts them back", () => {
  const { chats, rows } = splitChats(origin, { s: chat, "20/a:b": emptyChat() });
  expect([...rows.values()]).toEqual([chat.messages, chat.snapshot]);
  expect(chats.s).not.toHaveProperty("messages");
  expect(chats.s.localMessages).toBe(chat.localMessages);
  // A chat without history needs no rows.
  expect(chats["20/a:b"].messages).toEqual([]);

  const back = joinChats(origin, JSON.parse(JSON.stringify(chats)), read(rows));
  expect(back.chats).toEqual(JSON.parse(JSON.stringify({ s: chat, "20/a:b": emptyChat() })));
  expect(back.stored).toEqual(rows);
  expect([...back.stored.values()]).toContain(back.chats.s.messages);
});

it("prefers what is in the chat itself, and knows which rows are not in use", () => {
  const { rows } = splitChats(origin, { s: chat, gone: chat });
  const { chats, stored } = joinChats(origin, { s: { ...chat, messages: [] } }, read(rows));
  expect(chats.s.messages).toEqual([]);
  expect(Object.keys(chats)).toEqual(["s"]);
  expect([...stored.keys()]).toEqual([...rows.keys()]);
  expect([...stored.values()].filter(Boolean)).toEqual([]);
});

it("opens a chat without its history when a row is damaged or missing", () => {
  const { chats, rows } = splitChats(origin, { s: chat });
  const [messages] = read(rows);
  const damaged = joinChats(origin, chats, [{ ...messages, value: "not JSON" }]);
  expect(damaged.chats.s).toMatchObject({ messages: [], blocks: [], snapshot: null });
  expect(damaged.chats.s.localMessages).toEqual(chat.localMessages);
  expect([...damaged.stored]).toEqual([[messages.key, undefined]]);
});

it("finds the rows of one gateway only", () => {
  const keys = [origin, `${origin}:9120`, `${origin}.net`, "https://pc.tes"].map(
    (host) => [...splitChats(host, { "a/b": chat }).rows.keys()][0],
  );
  const [from, to] = chatRowRange(origin);
  expect(keys.filter((key) => key >= from && key < to)).toEqual([keys[0]]);
  expect(keys.map(chatRowOrigin)).toEqual([
    origin,
    `${origin}:9120`,
    `${origin}.net`,
    "https://pc.tes",
  ]);
  expect(chatRowOrigin("state:https://pc.test")).toBeUndefined();
});
