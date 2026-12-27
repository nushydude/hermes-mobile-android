import { limitedText } from "./voiceHttp";

const PAGE = 50;
/** Kept out of the normal chat list by Hermes too: they belong to workers and tools. */
const WORKERS = "kanban,tool,oneshot";

export interface ArchivedChat {
  id: string;
  title: string;
  /** In seconds, as Hermes sends it. */
  lastActive: number | null;
}
export interface ArchivedPage {
  chats: ArchivedChat[];
  /** Where the next page starts; null at the end. */
  next: number | null;
}

const NO_LIST = "This version of Hermes cannot list archived chats.";

function parse(body: string, offset: number): ArchivedPage {
  let result: any;
  try {
    result = JSON.parse(body);
  } catch {
    throw new Error(NO_LIST); // an older dashboard answers unknown addresses with its own page
  }
  if (!Array.isArray(result?.sessions)) throw new Error(NO_LIST);
  if (Object.keys(result.storage ?? {}).length)
    throw new Error("Hermes cannot read its chats. Check it on the PC.");
  const chats = new Map<string, ArchivedChat>();
  for (const row of result.sessions) {
    if (typeof row?.id !== "string" || !row.id || row.archived !== true) continue;
    const text = [row.title, row.preview].find(
      (value) => typeof value === "string" && value.trim(),
    );
    chats.set(row.id, {
      id: row.id,
      title: text ? text.trim().split("\n")[0] : "Untitled session",
      lastActive: [row.last_active, row.started_at].find(Number.isFinite) ?? null,
    });
  }
  const next = offset + PAGE;
  return { chats: [...chats.values()], next: result.total > next ? next : null };
}

/** The archived chats, last used first. The RPC list of chats leaves them out. */
export async function readArchivedChats(
  { origin, token }: { origin: string; token: string },
  offset: number,
): Promise<ArchivedPage> {
  const query = `archived=only&order=recent&limit=${PAGE}&offset=${offset}&exclude_sources=${WORKERS}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${origin}/api/sessions?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: controller.signal,
    }).catch(() => {
      throw new Error("Could not reach the gateway. Check Tailscale and the PC.");
    });
    if (response.status === 404) throw new Error(NO_LIST);
    if (response.status === 401) throw new Error("The gateway rejected this token.");
    if (!response.ok) throw new Error("Hermes could not list the archived chats.");
    return parse(await limitedText(response, 2 * 1024 * 1024), offset);
  } finally {
    clearTimeout(timeout);
  }
}
