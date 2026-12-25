import { describe, expect, it } from "vitest";
import { age, chatRowLabel, shortened } from "./chatRow";

const now = Date.UTC(2026, 11, 26, 12);
const ago = (minutes: number) => age(now - minutes * 60_000, now);

describe("age", () => {
  it("is short in the row and in words for a screen reader", () => {
    expect(ago(0)).toEqual({ shown: "now", said: "just now" });
    expect(ago(1)).toEqual({ shown: "1m", said: "1 minute ago" });
    expect(ago(59)).toEqual({ shown: "59m", said: "59 minutes ago" });
    expect(ago(60)).toEqual({ shown: "1h", said: "1 hour ago" });
    expect(ago(1439)).toEqual({ shown: "23h", said: "23 hours ago" });
    expect(ago(2880)).toEqual({ shown: "2d", said: "2 days ago" });
  });

  it("reads seconds and dates, and says nothing about a time it does not know", () => {
    expect(age((now - 120_000) / 1000, now).shown).toBe("2m");
    expect(age(new Date(now - 120_000).toISOString(), now).shown).toBe("2m");
    for (const unknown of [undefined, null, "", 0, "soon"])
      expect(age(unknown, now)).toEqual({ shown: "", said: "" });
  });
});

describe("chatRowLabel", () => {
  const flags = { attention: false, running: false, unread: false, draft: "" };
  it("names only what the row shows", () => {
    expect(chatRowLabel({ title: "Trip" })).toBe("Open Trip");
    expect(chatRowLabel({ title: "Trip", flags, starting: "", preview: "Booked." })).toBe(
      "Open Trip, Booked.",
    );
  });

  it("says the state, counts, age, preview and place", () => {
    expect(
      chatRowLabel({
        title: "Trip",
        flags: { ...flags, running: true, unread: true },
        pinned: true,
        subagents: 1,
        processes: 2,
        lastActive: Date.now() - 5 * 60_000 - 1000,
        preview: "Booked.",
        place: "travel · fast-model",
      }),
    ).toBe(
      "Open Trip, working, unread, 5 minutes ago, Booked., pinned, 1 subagent, 2 background processes, travel · fast-model",
    );
  });

  it("shows a draft in place of the preview, and that the owner is needed in place of working", () => {
    const label = chatRowLabel({
      title: "Trip",
      flags: { attention: true, running: true, unread: false, draft: "Ask\nabout  it" },
      preview: "Booked.",
    });
    expect(label).toBe("Open Trip, needs you, draft: Ask about it");
  });

  it("says that a chat is only on this phone", () => {
    const row = { title: "New chat", savedOnPhone: true };
    expect(chatRowLabel({ ...row, starting: "Starting" })).toBe("Open New chat, starting");
    expect(chatRowLabel({ ...row, starting: "Not started" })).toBe(
      "Open New chat, not started, saved on this phone",
    );
    expect(chatRowLabel(row)).toBe("Open New chat, saved on this phone");
    expect(chatRowLabel({ title: "Trip", savingTitle: true })).toBe("Open Trip, saving title");
    expect(chatRowLabel({ title: "Trip", withoutUpdates: true })).toBe(
      "Open Trip, no live updates",
    );
  });

  it("reads only the start of a long draft or preview", () => {
    expect(shortened(" one\n two ")).toBe("one two");
    const long = "word ".repeat(100);
    expect(shortened(long)).toBe(`${"word ".repeat(20).trim()}…`);
    for (const row of [{ flags: { ...flags, draft: long } }, { preview: long }])
      expect(chatRowLabel({ title: "Trip", ...row }).length).toBeLessThan(125);
  });
});
