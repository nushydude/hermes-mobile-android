import { describe, expect, it } from "vitest";
import {
  chatAttentionKey,
  chatDraftKey,
  chatDraftAliases,
  draftsWithOpenEdits,
  emptyListText,
  filterSessions,
  projectLocalWork,
  sessionFlags,
} from "./sessionFilters";

it("says that the list is empty only when the gateway has answered", () => {
  expect(emptyListText(undefined, true, "all", false)).toBe("Loading your chats…");
  expect(emptyListText("failed", true, "all", false)).toMatch(/^Could not load your chats/);
  expect(emptyListText(undefined, false, "all", false)).toMatch(/once Hermes is connected/);
  expect(emptyListText("failed", false, "unread", false)).toMatch(/once Hermes is connected/);
  expect(emptyListText(undefined, false, "running", false)).toMatch(/^Connect to see which/);
  expect(emptyListText("loaded", false, "all", false)).toMatch(/^No sessions yet/);
  expect(emptyListText("loaded", true, "all", true)).toMatch(/^No chats match/);
  expect(emptyListText("loaded", true, "drafts", false)).toMatch(/^No chats match/);
});

describe("session filters", () => {
  it("counts a changed queued message as a draft, unless the chat has its own", () => {
    const drafts = { a: "Draft", b: "  " };
    const changed = { text: "New", original: "Old" };
    expect(
      draftsWithOpenEdits(drafts, {
        a: changed,
        b: changed,
        c: { text: "Same", original: "Same" },
      }),
    ).toEqual({ a: "Draft", b: "New" });
    expect(draftsWithOpenEdits(drafts, {})).toBe(drafts);
  });

  it("projects orphaned local work beside a capped inventory without duplicating aliases", () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ id: `server-${i}`, title: `Chat ${i}` }));
    const chats: Record<
      string,
      {
        draftAttachments?: object[];
        localMessages?: { status: string }[];
        draftAlternatives?: string[];
      }
    > = {
      image: { draftAttachments: [{}] },
      failed: { localMessages: [{ status: "failed" }] },
      canonical: { draftAlternatives: ["alias"] },
    };
    const drafts = { caption: "Saved text", alias: "Preserved alternate", empty: "   " };
    const attention = chatAttentionKey(chats),
      images = chatDraftKey(chats);
    const projected = projectLocalWork(
      rows,
      drafts,
      attention,
      [{ session_id: "outbox", error: "failed" }],
      [{ session_id: "edit", error: "failed" }],
      images,
      chatDraftAliases(chats),
    );
    const flags = sessionFlags(
      projected,
      drafts,
      attention,
      [{ session_id: "outbox", error: "failed" }],
      [{ session_id: "edit", error: "failed" }],
      false,
      images,
    );
    expect(projected.slice(200).map((row) => row.id)).toEqual([
      "caption",
      "edit",
      "failed",
      "image",
      "outbox",
    ]);
    expect(flags.counts.drafts).toBe(2);
    expect(flags.counts.attention).toBe(3);
    expect(filterSessions(projected, flags.flags, "drafts", "").map((row) => row.id)).toEqual([
      "caption",
      "image",
    ]);
    expect(
      projected
        .slice(200)
        .every(
          (row) =>
            "local_recovery" in row && row.local_recovery === true && row.title === "Local work",
        ),
    ).toBe(true);
    expect(
      projectLocalWork(
        [...rows, { id: "caption", title: "Returned" }],
        drafts,
        attention,
        [],
        [],
        images,
        chatDraftAliases(chats),
      ).filter((row) => row.id === "caption"),
    ).toHaveLength(1);
  });
  it("lists chats that did not start first", () => {
    const projected = projectLocalWork(
      [{ id: "a", title: "Known" }],
      { "creating:one": "My prompt", lost: "Saved text" },
      '["creating:one"]',
      [{ session_id: "creating:queued-by-0.4.3" }],
      [],
      "[]",
      "[]",
    );
    expect(projected).toEqual([
      { id: "creating:one", title: "New chat", local_recovery: true, unstarted: true },
      { id: "a", title: "Known" },
      { id: "creating:queued-by-0.4.3", title: "Local work", local_recovery: true },
      { id: "lost", title: "Local work", local_recovery: true },
    ]);
  });
  it("includes image-only drafts and updates a stable draft subscription when removed", () => {
    const rows = [
      { id: "photo", title: "Photo" },
      { id: "caption", title: "Caption" },
    ];
    const key = chatDraftKey({
      photo: { draftAttachments: [{}] },
      caption: { draftAttachments: [{}, {}] },
    });
    const inventory = sessionFlags(rows, { caption: "My note" }, "[]", [], [], true, key);
    expect(inventory.counts.drafts).toBe(2);
    expect(inventory.flags.photo.draft).toBe("1 image");
    expect(inventory.flags.caption.draft).toBe("My note");
    expect(filterSessions(rows, inventory.flags, "drafts", "")).toEqual(rows);
    const removed = chatDraftKey({
      photo: { draftAttachments: [] },
      caption: { draftAttachments: [{}, {}] },
    });
    expect(removed).not.toBe(key);
    expect(
      sessionFlags(rows, { caption: "My note" }, "[]", [], [], true, removed).counts.drafts,
    ).toBe(1);
    expect(chatDraftKey({ photo: { pending: [{ status: "queued" }] } })).toBe("[]");
  });
  const rows = [
    { id: "a", title: "Project A", running: true, unread: true },
    { id: "b", title: "Project B" },
    { id: "c", title: "Ideas" },
    { id: "d", title: "Errors" },
  ];
  it("counts loaded sessions, meaningful drafts and genuine attention without treating waiting work as failed", () => {
    const chats = {
      a: { pending: [{ status: "queued" }, { status: "started" }] },
      b: { pending: [{ status: "unknown" }] },
      c: { prompts: [{ kind: "clarify" }] },
    };
    const drafts = { a: "  unfinished\nthought  ", b: "  \n  " };
    const outbox = [{ session_id: "d", error: "rejected" }, { session_id: "a" }];
    const result = sessionFlags(rows, drafts, chatAttentionKey(chats), outbox, [], true);
    expect(result.counts).toEqual({ all: 4, running: 1, attention: 3, unread: 1, drafts: 1 });
    expect(result.flags.a).toMatchObject({ attention: false, draft: "unfinished\nthought" });
    expect(filterSessions(rows, result.flags, "attention", "")).toEqual([
      rows[1],
      rows[2],
      rows[3],
    ]);
    expect(filterSessions(rows, result.flags, "drafts", "thought")).toEqual([rows[0]]);
    expect(filterSessions(rows, result.flags, "drafts", "project b")).toEqual([]);
  });
  it("includes failed queued edits and failed local messages, but not ordinary queue entries", () => {
    const key = chatAttentionKey({
      a: { localMessages: [{ status: "failed" }] },
      b: { pending: [{ status: "queued" }] },
    });
    const { flags } = sessionFlags(
      rows,
      {},
      key,
      [],
      [{ session_id: "c", error: "failed" }, { session_id: "b" }],
      true,
    );
    expect(flags.a.attention).toBe(true);
    expect(flags.b.attention).toBe(false);
    expect(flags.c.attention).toBe(true);
  });
  it("does not claim cached sessions are running while disconnected", () => {
    const { counts, flags } = sessionFlags(rows, {}, "[]", [], [], false);
    expect(counts.running).toBe(0);
    expect(filterSessions(rows, flags, "running", "")).toEqual([]);
    expect(filterSessions(rows, flags, "unread", "")).toEqual([rows[0]]);
  });
  it("does not change the attention snapshot for non-actionable streaming changes", () => {
    expect(chatAttentionKey({ "creating:a": { createError: "Gateway busy" } })).toBe(
      '["creating:a"]',
    );
    expect(chatAttentionKey({ a: { pending: [{ status: "started" }] } })).toBe(
      chatAttentionKey({ a: { pending: [{ status: "queued" }] } }),
    );
    expect(
      chatAttentionKey({ b: { prompts: [{}] }, a: { pending: [{ status: "unknown" }] } }),
    ).toBe('["a","b"]');
  });
  it("treats opaque session IDs as data, including keys inherited by ordinary objects", () => {
    const unusual = [
      { id: "__proto__", title: "A" },
      { id: "constructor", title: "B" },
    ];
    const { flags, counts } = sessionFlags(unusual, {}, "[]", [], [], true);
    expect(counts.drafts).toBe(0);
    expect(filterSessions(unusual, flags, "all", "")).toEqual(unusual);
  });
});
