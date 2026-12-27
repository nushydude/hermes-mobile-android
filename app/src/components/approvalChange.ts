/** The change of a file that an approval is about. */
export interface ApprovalChange {
  path: string;
  /** The hunks of a unified diff. Empty when no line changes. */
  diff: string;
  /** The middle is left out, because the change is long. */
  partial: boolean;
  /** Only the ends of lines change, which a diff does not show. */
  lineEnds?: boolean;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const line = (value: unknown) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const marked = (mark: string, lines: string[]) => lines.map((text) => mark + text);
/** The last line needs no end, and one that has it does not start another. */
const linesOf = (text: string) =>
  text.split(/\r?\n/).filter((_, n, all) => n < all.length - 1 || all[n]);

const CONTEXT = 3;
/** One hunk from the first line that differs to the last. Hermes sends both texts, not a diff. */
function hunk(before: string, after: string): string {
  const [old, next] = [linesOf(before), linesOf(after)];
  const shorter = Math.min(old.length, next.length);
  let same = 0;
  while (same < shorter && old[same] === next[same]) same++;
  if (same === old.length && same === next.length) return "";
  let tail = 0;
  while (tail < shorter - same && old[old.length - 1 - tail] === next[next.length - 1 - tail])
    tail++;
  const from = Math.max(0, same - CONTEXT);
  const lead = old.slice(from, same);
  const removed = old.slice(same, old.length - tail);
  const added = next.slice(same, next.length - tail);
  const rest = old.slice(old.length - tail, old.length - Math.max(0, tail - CONTEXT));
  const size = (lines: string[]) => lead.length + lines.length + rest.length;
  const range = (lines: string[]) => `${size(lines) ? from + 1 : from},${size(lines)}`;
  return [
    `@@ -${range(removed)} +${range(added)} @@`,
    ...marked(" ", lead),
    ...marked("-", removed),
    ...marked("+", added),
    ...marked(" ", rest),
  ].join("\n");
}

/** A patch that names its own files. All of its lines are shown, so none can pass for a header. */
function patchLines(patch: string): string {
  const lines = linesOf(patch).map((text) => (/^[-+ ]/.test(text) ? text : ` ${text}`));
  return [`@@ -1,${lines.length} +1,${lines.length} @@`, ...lines].join("\n");
}

/** As much as Hermes sends of a diff that it makes itself. */
const LONGEST = 40_000;
function cut(diff: string): { diff: string; partial: boolean } {
  if (diff.length <= LONGEST) return { diff, partial: false };
  const end = diff.length - LONGEST / 2;
  // The end can start inside a line, whose own mark says what becomes of it.
  const mark = diff[diff.lastIndexOf("\n", end - 1) + 1];
  return { diff: `${diff.slice(0, LONGEST / 2)} ⋯\n${mark}⋯${diff.slice(end)}`, partial: true };
}

/**
 * What Hermes says in the command before its part of the change: what the tool does to which file, and
 * the size of a change that was cut.
 */
export function changeHead(command = ""): string {
  const [first, size = ""] = command.split("\n");
  return [first.trim(), /: \d+ bytes, sha256 [0-9a-f]{64}$/.test(size) && size]
    .filter(Boolean)
    .join("\n");
}

/** The list of requests is made anew with each change in the app, and a file can be long. */
const known = new WeakMap<object, { change?: ApprovalChange }>();

/** Undefined when the approval is not about a file, or Hermes sends no change that can be drawn. */
export function approvalChange(prompt: Record<string, unknown>): ApprovalChange | undefined {
  let entry = known.get(prompt);
  if (!entry) known.set(prompt, (entry = { change: readChange(prompt) }));
  return entry.change;
}

function readChange(prompt: Record<string, unknown>): ApprovalChange | undefined {
  const sent = record(prompt.file_diff);
  if (typeof sent.diff === "string" && sent.diff.trim())
    return { path: line(sent.path), diff: sent.diff, partial: sent.partial === true };
  // The proposal of an editor that started the chat.
  const { path, paths, old_text, new_text } = record(prompt.edit);
  if (typeof new_text !== "string") return undefined;
  const patch = Array.isArray(paths) && paths.length > 0;
  const before = typeof old_text === "string" ? old_text : "";
  const diff = patch ? patchLines(new_text) : hunk(before, new_text);
  return {
    path: line(path),
    ...cut(diff),
    ...(!diff && before !== new_text ? { lineEnds: true } : {}),
  };
}
