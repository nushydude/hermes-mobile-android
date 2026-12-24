import type { AppState } from "../types";

type Saved = Partial<
  Pick<AppState, "sessions" | "chats" | "drafts" | "outbox" | "queuedEdits" | "queuedDrafts">
>;
export type UnsentWork = { sessionId: string; title: string; items: string[] };

/** The text and images that exist only on this phone, by chat. */
export function unsentWork(saved: Saved): UnsentWork[] {
  const found = new Map<string, string[]>();
  const add = (id: string, item: string) => found.set(id, [...(found.get(id) ?? []), item]);
  for (const [id, text] of Object.entries(saved.drafts ?? {}))
    if (text.trim()) add(id, `Draft: ${text.trim()}`);
  for (const [id, chat] of Object.entries(saved.chats ?? {})) {
    const images = chat.draftAttachments?.length ?? 0;
    if (images) add(id, images === 1 ? "Draft image" : `${images} draft images`);
    const queued = new Set((saved.outbox ?? []).map((row) => row.submission_id));
    for (const row of chat.localMessages ?? [])
      if ((row.status === "pending" || row.status === "failed") && !queued.has(row.submission_id))
        add(id, `Message: ${row.text.trim() || "images only"}`);
  }
  for (const row of saved.outbox ?? [])
    add(row.session_id, `Message: ${row.text.trim() || "images only"}`);
  for (const row of saved.queuedEdits ?? [])
    add(row.session_id, `Edited message: ${row.text.trim()}`);
  for (const [id, row] of Object.entries(saved.queuedDrafts ?? {}))
    if (row.text !== row.original) add(id, `Unfinished edit: ${row.text.trim()}`);
  const titles = new Map((saved.sessions ?? []).map((row) => [row.id, row.title || row.preview]));
  return [...found].map(([sessionId, items]) => ({
    sessionId,
    title: titles.get(sessionId) || "Untitled chat",
    items,
  }));
}
