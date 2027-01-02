import { describe, expect, it } from "vitest";
import { emptyChat } from "./reducer";
import { unsentWork } from "./unsentWork";

const message = (
  submission_id: string,
  status: "pending" | "accepted" | "completed" | "failed",
) => ({
  submission_id,
  text: submission_id,
  status,
  enqueue_order: 1,
});

describe("unsentWork", () => {
  it("lists only what the gateway does not have, once each, under its chat", () => {
    const outbox = [
      { submission_id: "waiting", session_id: "a", text: "waiting", enqueue_order: 1 },
      { submission_id: "photo", session_id: "b", text: "", enqueue_order: 2 },
    ] as any;
    expect(
      unsentWork({
        sessions: [
          { id: "a", title: "Garden" },
          { id: "b", preview: "Hello" },
        ],
        drafts: { a: " Water the roses ", b: "  ", gone: "Left over" },
        chats: {
          a: {
            ...emptyChat(),
            draftAttachments: [
              { uri: "1", path: "1", mime: "image/png" },
              { uri: "2", path: "2", mime: "image/png" },
            ],
            localMessages: [
              message("waiting", "pending"),
              message("lost", "failed"),
              message("accepted", "accepted"),
              message("done", "completed"),
            ],
          },
        },
        outbox,
        queuedEdits: [
          { session_id: "a", admission_id: "x", submission_id: "y", text: "New", enqueue_order: 3 },
        ],
        queuedDrafts: {
          a: { admission_id: "z", original: "Same", text: "Same" },
          b: { admission_id: "z", original: "Old", text: "Newer" },
        },
      }),
    ).toEqual([
      {
        sessionId: "a",
        title: "Garden",
        items: [
          "Draft: Water the roses",
          "2 draft images",
          "Message: lost",
          "Message: waiting",
          "Edited message: New",
        ],
      },
      { sessionId: "gone", title: "Untitled chat", items: ["Draft: Left over"] },
      { sessionId: "b", title: "Hello", items: ["Message: images only", "Unfinished edit: Newer"] },
    ]);
  });

  it("accepts damaged or missing parts", () => {
    expect(unsentWork({})).toEqual([]);
  });
});
