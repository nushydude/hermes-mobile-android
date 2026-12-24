export type SessionFilter = "all" | "running" | "attention" | "unread" | "drafts";
export type SessionFlags = { running: boolean; attention: boolean; unread: boolean; draft: string };
type FilterRow = {
  [key: string]: unknown;
  id: string;
  title?: string | null;
  preview?: string | null;
  cwd?: string | null;
  running?: boolean;
  needs_attention?: unknown;
  unread?: unknown;
};
type FilterChat = {
  draftAttachments?: readonly unknown[];
  prompts?: readonly unknown[];
  pending?: readonly unknown[];
  localMessages?: readonly { status?: string }[];
  createError?: string | null;
};
type RecoveryItem = { session_id: string; error?: unknown };

/** Drafts plus the changed text of an open queued message, for chats that have no draft. */
export function draftsWithOpenEdits(
  drafts: Readonly<Record<string, string>>,
  edits: Readonly<Record<string, { text: string; original: string }>>,
): Readonly<Record<string, string>> {
  const changed = Object.entries(edits).filter(
    ([id, edit]) => edit.text !== edit.original && !drafts[id]?.trim(),
  );
  return changed.length
    ? { ...drafts, ...Object.fromEntries(changed.map(([id, edit]) => [id, edit.text])) }
    : drafts;
}

/** Alias drafts remain reachable from their canonical chat, not as fabricated sessions. */
export function chatDraftAliases(
  chats: Readonly<Record<string, { draftAlternatives?: readonly string[] } | undefined>>,
) {
  return JSON.stringify(
    [...new Set(Object.values(chats).flatMap((chat) => chat?.draftAlternatives ?? []))].sort(),
  );
}

/** Include only local work missing from the bounded inventory. Absence is not deletion. */
export function projectLocalWork<T extends FilterRow>(
  rows: readonly T[],
  drafts: Readonly<Record<string, string>>,
  attentionKey: string,
  outbox: readonly RecoveryItem[],
  edits: readonly RecoveryItem[],
  imageDraftKey: string,
  aliasKey: string,
): Array<T | (FilterRow & { local_recovery: true; unstarted?: true })> {
  const present = new Set(rows.map((row) => row.id));
  const aliases = new Set<string>(JSON.parse(aliasKey));
  const ids = new Set<string>([
    ...Object.keys(drafts).filter((id) => !!drafts[id]?.trim()),
    ...(JSON.parse(attentionKey) as string[]),
    ...(JSON.parse(imageDraftKey) as [string, number][]).map(([id]) => id),
    ...outbox.map((item) => item.session_id),
    ...edits.map((item) => item.session_id),
  ]);
  const missing = [...ids].filter((id) => !present.has(id) && !aliases.has(id)).sort();
  // A chat that the gateway has not created is recent work, so it goes first. Older versions could
  // queue a message under a temporary ID, which only the recovery view can show.
  const queued = new Set([...outbox, ...edits].map((item) => item.session_id));
  const unstarted = missing.filter((id) => id.startsWith("creating:") && !queued.has(id));
  return [
    ...unstarted.map((id) => ({
      id,
      title: "New chat",
      local_recovery: true as const,
      unstarted: true as const,
    })),
    ...rows,
    ...missing
      .filter((id) => !unstarted.includes(id))
      .map((id) => ({ id, title: "Local work", local_recovery: true as const })),
  ];
}

/** A primitive snapshot avoids rerendering the session list for every streamed token. */
export function chatAttentionKey(chats: Readonly<Record<string, FilterChat | undefined>>): string {
  return JSON.stringify(
    Object.keys(chats)
      .filter((id) => {
        const chat = chats[id];
        return (
          !!chat?.prompts?.length ||
          !!chat?.pending?.some(
            (value) =>
              !!value &&
              typeof value === "object" &&
              (value as { status?: unknown }).status === "unknown",
          ) ||
          !!chat?.localMessages?.some((message) => message.status === "failed") ||
          !!chat?.createError
        );
      })
      .sort(),
  );
}

/** Image-only drafts need their own stable primitive subscription. */
export function chatDraftKey(chats: Readonly<Record<string, FilterChat | undefined>>): string {
  return JSON.stringify(
    Object.entries(chats)
      .filter(([, chat]) => !!chat?.draftAttachments?.length)
      .map(([id, chat]) => [id, chat!.draftAttachments!.length])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
}

export function sessionFlags<T extends FilterRow>(
  rows: readonly T[],
  drafts: Readonly<Record<string, string>>,
  attentionKey: string,
  outbox: readonly RecoveryItem[],
  edits: readonly RecoveryItem[],
  connected: boolean,
  imageDraftKey = "[]",
) {
  const images = new Map<string, number>(JSON.parse(imageDraftKey));
  const attention = new Set<string>(JSON.parse(attentionKey) as string[]);
  for (const item of [...outbox, ...edits]) if (item.error) attention.add(item.session_id);
  const flags: Record<string, SessionFlags> = Object.create(null);
  const counts: Record<SessionFilter, number> = {
    all: rows.length,
    running: 0,
    attention: 0,
    unread: 0,
    drafts: 0,
  };
  for (const row of rows) {
    const storedDraft = Object.prototype.hasOwnProperty.call(drafts, row.id) ? drafts[row.id] : "";
    const caption = typeof storedDraft === "string" ? storedDraft.trim() : "";
    const count = images.get(row.id) ?? 0;
    const draft = caption || (count > 0 ? `${count} ${count === 1 ? "image" : "images"}` : "");
    const value = {
      running: connected && !!row.running,
      attention: !!row.needs_attention || attention.has(row.id),
      unread: !!row.unread,
      draft,
    };
    flags[row.id] = value;
    if (value.running) counts.running++;
    if (value.attention) counts.attention++;
    if (value.unread) counts.unread++;
    if (draft) counts.drafts++;
  }
  return { flags, counts };
}

/** What the chat list says while it is empty. */
/** `list` is what is known about the chats: "loaded" also when saved ones are shown. */
export function emptyListText(
  list: "loaded" | "failed" | undefined,
  connected: boolean,
  filter: SessionFilter,
  narrowed: boolean,
) {
  if (filter === "running" && !connected) return "Connect to see which sessions are running.";
  if (list !== "loaded") {
    if (!connected) return "Your chats appear here once Hermes is connected.";
    return list === "failed"
      ? "Could not load your chats. Pull down to try again."
      : "Loading your chats…";
  }
  return narrowed || filter !== "all"
    ? "No chats match this filter."
    : "No sessions yet. Start a new chat.";
}

export function filterSessions<T extends FilterRow>(
  rows: readonly T[],
  flags: Readonly<Record<string, SessionFlags>>,
  filter: SessionFilter,
  query: string,
): T[] {
  const search = query.trim().toLocaleLowerCase();
  return rows.filter((row) => {
    const flag = flags[row.id];
    if (!flag) return false;
    const included = filter === "all" || (filter === "drafts" ? !!flag.draft : flag[filter]);
    return (
      included &&
      (!search ||
        `${row.title ?? ""} ${row.preview ?? ""} ${row.cwd ?? ""} ${flag.draft}`
          .toLocaleLowerCase()
          .includes(search))
    );
  });
}
