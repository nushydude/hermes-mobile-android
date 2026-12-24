import { expect, it } from "vitest";
import { emptyChat, reduceEvent } from "./reducer";

it("changes only the live text when the assistant's text grows", () => {
  // Chat draws only its last row for such a change. A field that changes too draws the whole screen.
  const chat = { ...emptyChat(), running: true, liveText: "The" };
  const next = reduceEvent(chat, { type: "message.delta", payload: { text: " design" } } as any);
  expect(next.liveText).toBe("The design");
  const changed = (Object.keys({ ...chat, ...next }) as (keyof typeof chat)[]).filter(
    (field) => !Object.is(chat[field], next[field]),
  );
  expect(changed).toEqual(["liveText"]);
});
