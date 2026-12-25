import { expect, it } from "vitest";
import { withCommandResult } from "../components/commandResult";
import { emptyChat } from "./reducer";
import { savedChats } from "./savedChats";

const url = "data:image/jpeg;base64," + "A".repeat(700_000);
const photo = (row_id: number) => ({
  row_id,
  role: "user",
  content: [
    { type: "text", text: "Look" },
    { type: "image_url", image_url: { url } },
  ],
});

it("saves chats without image bytes and leaves the chats in memory alone", () => {
  const text = { row_id: 3, role: "assistant", text: "Nice" };
  const chat = {
    ...emptyChat(),
    messages: [photo(1), photo(2), text],
    blocks: [{ type: "tool.complete", payload: { id: "t", result: `Screenshot: ${url}` } }] as any,
    liveText: `![crop](${url})`,
    draftAttachments: [{ uri: "file:///draft.jpg", status: "ready" }] as any,
  };
  const saved = savedChats({ s: chat }).s;
  expect(JSON.stringify(saved).length).toBeLessThan(2_000);
  expect((chat.messages[0] as any).content[1].image_url.url).toBe(url);
  expect((saved.messages[0] as any).content[0]).toBe((chat.messages[0] as any).content[0]);
  expect(saved.messages[2]).toBe(text);
  expect(saved.draftAttachments).toBe(chat.draftAttachments);
});

it("does not save the result of a slash command", () => {
  const answer = { id: "a", text: "Paris", ok: true, kind: "btw" as const };
  const chat = withCommandResult({ ...emptyChat(), btwReplies: [answer] }, "/status", "Fine");
  expect(savedChats({ s: chat }).s.btwReplies).toEqual([answer]);
  expect(chat.btwReplies).toHaveLength(2);
  expect("btwReplies" in savedChats({ s: emptyChat() }).s).toBe(false);
});

it("searches a message once, however often the chat is saved", () => {
  let reads = 0;
  const row = {
    row_id: 1,
    get text() {
      reads++;
      return "hello";
    },
  };
  const chat = { ...emptyChat(), messages: [row] };
  savedChats({ s: chat });
  savedChats({ s: { ...chat, messages: [...chat.messages, { row_id: 2, text: "more" }] } });
  expect(reads).toBe(1);
});
