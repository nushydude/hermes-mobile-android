import { describe, expect, it } from "vitest";
import type { ChatState } from "../types";
import { commandText, withCommandResult } from "./commandResult";

const reply = (id: string) => ({ id, text: "Answer", ok: true, kind: "btw" as const });

describe("commandText", () => {
  it.each([
    [{ output: "Model: x\n" }, "Model: x"],
    [{ output: "Set.", warning: "Costs more." }, "Set.\n\nCosts more."],
    [{ output: "", notice: "Restart needed" }, "Restart needed"],
    [{ lines: ["Before: 90%", "After: 20%"] }, "Before: 90%\nAfter: 20%"],
    [{ lines: "One line" }, "One line"],
    [
      { summary: { headline: "Compressed: 9 → 2 messages", token_line: "~10 tokens", note: null } },
      "Compressed: 9 → 2 messages\n~10 tokens",
    ],
    [
      { compressed: false, message: "Another compress is running." },
      "Another compress is running.",
    ],
    [{ compressed: false }, "Nothing was compressed"],
    [{ output: " " }, "Done"],
    [{}, "Done"],
    [null, "Done"],
  ])("reads %j", (result, text) => {
    expect(commandText(result)).toBe(text);
  });
  it("limits a very long answer", () => {
    expect(commandText({ output: "x".repeat(100_000) })).toHaveLength(20_001);
  });
});

describe("withCommandResult", () => {
  const chat = { btwReplies: [reply("a"), reply("b")] } as ChatState;
  it("replaces the last result, at the end, and keeps side answers", () => {
    const first = withCommandResult(chat, "/status", "Fine");
    const second = withCommandResult(
      { ...first, btwReplies: [...first.btwReplies!, reply("c")] },
      "/usage",
      "10 tokens",
    );
    expect(second.btwReplies!.map((item) => item.id)).toEqual(["a", "b", "c", "command-2"]);
    expect(second.btwReplies!.at(-1)).toMatchObject({ command: "/usage", text: "10 tokens" });
    expect(chat.btwReplies).toHaveLength(2);
  });
  it("keeps ten at most", () => {
    const full = { btwReplies: Array.from({ length: 10 }, (_, i) => reply(`r${i}`)) } as ChatState;
    expect(withCommandResult(full, "/status", "Fine").btwReplies).toHaveLength(10);
  });
});
