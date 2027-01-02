import type { SessionFlags } from "./sessionFilters";

/** The most chats that one search asks Hermes for. */
export const SEARCH_LIMIT = 50;

/** How long ago a chat was used: `shown` in its row, `said` by a screen reader. */
export function age(value: unknown, now = Date.now()): { shown: string; said: string } {
  const time = new Date(
    typeof value === "number" && value < 1e12 ? value * 1000 : (value as string | number),
  ).getTime();
  const minutes = Math.floor((now - time) / 60000);
  if (!value || !Number.isFinite(minutes)) return { shown: "", said: "" };
  if (minutes < 1) return { shown: "now", said: "just now" };
  const [count, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 1440
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 1440), "day"];
  return { shown: `${count}${unit[0]}`, said: `${counted(count, unit)} ago` };
}

/** The start of a longer text, on one line. A screen reader reads all that it gets. */
export function shortened(text: string, most = 100): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most).trimEnd()}…` : line;
}

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** What a chat's row shows, for a screen reader: first what asks for attention. */
export function chatRowLabel(row: {
  title: string;
  /** Set until Hermes has started the chat. */
  starting?: "" | "Starting" | "Not started";
  savedOnPhone?: boolean;
  savingTitle?: boolean;
  /** Hermes refused to open the chat again, so its state here can be old. */
  withoutUpdates?: boolean;
  flags?: SessionFlags;
  pinned?: boolean;
  subagents?: number;
  processes?: number;
  lastActive?: unknown;
  preview?: string | null;
  place?: string;
}): string {
  const { flags, subagents = 0, processes = 0 } = row;
  return [
    `Open ${row.title}`,
    row.starting?.toLowerCase(),
    flags?.attention ? "needs you" : flags?.running && "working",
    row.withoutUpdates && "no live updates",
    flags?.unread && "unread",
    row.savingTitle && "saving title",
    age(row.lastActive).said,
    flags?.draft ? `draft: ${shortened(flags.draft)}` : shortened(row.preview ?? ""),
    row.pinned && "pinned",
    subagents > 0 && counted(subagents, "subagent"),
    processes > 0 && counted(processes, "background process", "background processes"),
    row.savedOnPhone && row.starting !== "Starting" && "saved on this phone",
    row.place,
  ]
    .filter(Boolean)
    .join(", ");
}
