import { expect, it } from "vitest";
import { cursorAfter, mentionAt, mentionItems, withMention, type MentionItem } from "./mentions";

const item = (text: string, display = text, meta = "") => ({ text, display, meta });

it("finds the cursor from the edit, also after a doubled letter", () => {
  expect(cursorAfter("", "@")).toBe(1);
  expect(cursorAfter("@fo", "@foo")).toBe(4);
  expect(cursorAfter("@fo bar", "@foo bar")).toBe(4);
  expect(cursorAfter("see @src now", "see @sr now")).toBe(7);
  expect(cursorAfter("one two", "one")).toBe(3);
  expect(cursorAfter("same", "same")).toBe(4);
  expect(cursorAfter("teh cat", "the cat")).toBe(3);
});

it("sees an @ only at the start of a word, up to the cursor", () => {
  const at = (text: string) => {
    const cursor = text.indexOf("|");
    return mentionAt(text.replace("|", ""), cursor);
  };
  expect(at("@|")).toEqual({ start: 0, word: "@" });
  expect(at("look at @src/a| please")).toEqual({ start: 8, word: "@src/a" });
  expect(at("(@read|")).toEqual({ start: 1, word: "@read" });
  expect(at("line\n@x|")).toEqual({ start: 5, word: "@x" });
  for (const none of [
    "me@mail|",
    "a/@b|",
    "@a b|",
    "|@a",
    "plain|",
    "@url:https|",
    "@git:3|",
    "café@x|",
    "資料@x|",
  ])
    expect(at(none)).toBeNull();
});

it("makes text that Hermes reads back as the same path", () => {
  const insert = (text: string) => mentionItems({ items: [item(text)] }, "@x")[0]!.insert;
  expect(insert("@file:src/app.ts")).toBe("@file:src/app.ts");
  expect(insert("@file:My notes.md")).toBe("@file:`My notes.md`");
  expect(insert("@file:app/(tabs)/index.tsx")).toBe("@file:`app/(tabs)/index.tsx`");
  expect(insert("@file:a`b (1).md")).toBe('@file:"a`b (1).md"');
  expect(insert("@file:a`b\"c'.md")).toBe("@file:a`b\"c'.md");
  expect(insert("@folder:my photos/")).toBe("@folder:`my photos/`");
});

it("opens folders and prefixes, and offers the folder itself", () => {
  const found = mentionItems(
    { items: [item("@folder:src/ui/", "ui/", "dir"), item("@file:src/a.ts", "a.ts")] },
    "@src/",
  );
  expect(found).toEqual([
    { insert: "@folder:src/", more: false, label: "This folder", about: "src/" },
    { insert: "@src/ui/", more: true, label: "ui/", about: "dir" },
    { insert: "@file:src/a.ts", more: false, label: "a.ts", about: "" },
  ]);
  const words = ["@diff", "@staged", "@file:", "@folder:", "@git:", "@hermes", "@work"];
  const hints = mentionItems({ items: words.map((text) => item(text)) }, "@");
  // Not the two that the listed files stand for, and no agent profiles.
  expect(hints.map(({ insert, more }) => [insert, more])).toEqual([
    ["@diff", false],
    ["@staged", false],
    ["@git:", true],
  ]);
});

it("ignores what it cannot use, and does not fill the screen", () => {
  for (const answer of [null, undefined, {}, { items: "x" }, { items: [null, {}, item("x")] }])
    expect(mentionItems(answer, "@x")).toEqual([]);
  const many = Array.from({ length: 40 }, (_, i) => item(`@file:${i}`));
  expect(mentionItems({ items: many }, "@")).toHaveLength(30);
});

it("replaces only the word, and only in the draft that it was offered for", () => {
  const file: MentionItem = { insert: "@file:a.ts", more: false, label: "", about: "" };
  const mention = { start: 4, word: "@a" };
  expect(withMention("see @a", mention, file)).toEqual({
    text: "see @file:a.ts ",
    cursor: 15,
    next: null,
  });
  expect(withMention("see @a now", mention, file)).toMatchObject({
    text: "see @file:a.ts now",
    cursor: 15,
  });
  expect(withMention("see @a", mention, { ...file, insert: "@app/", more: true })).toEqual({
    text: "see @app/",
    cursor: 9,
    next: { start: 4, word: "@app/" },
  });
  expect(withMention("or @a", mention, file)).toBeNull();
});
