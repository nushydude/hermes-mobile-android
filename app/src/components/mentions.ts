/** The `@` word that is being typed. */
export interface Mention {
  start: number;
  word: string;
}
export interface MentionItem {
  /** What takes the place of the word. */
  insert: string;
  /** Whether more follows, such as the files of a folder. */
  more: boolean;
  label: string;
  about: string;
}
/** Hermes gives up to 30 files for a word. */
const MOST = 30;

/** Where the cursor is after an edit. Android tells it only later. */
export function cursorAfter(before: string, after: string): number {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  const longest = Math.min(before.length, after.length) - start;
  while (end < longest && before.at(-1 - end) === after.at(-1 - end)) end++;
  return after.length - end;
}

/** Hermes reads an `@` as a file only at the start of a word, so not in a mail address. */
export function mentionAt(text: string, cursor: number): Mention | null {
  // No path is longer, and a long draft is searched at every key.
  const word = /(?<![\p{L}\p{N}_/])@\S*$/u.exec(text.slice(Math.max(0, cursor - 500), cursor))?.[0];
  // Hermes completes neither of these two.
  if (!word || /^@(?:url|git):/.test(word)) return null;
  return { start: cursor - word.length, word };
}

/** The `@` word that an edit changed. */
export const mentionTyped = (before: string, after: string) =>
  after.includes("@") ? mentionAt(after, cursorAfter(before, after)) : null;

/** As Hermes reads it: a path with spaces, brackets or quotes needs quotes around it. */
function quoted(path: string): string {
  if (!/[\s()[\]{}<>"'`]/.test(path)) return path;
  const quote = ["`", '"', "'"].find((mark) => !path.includes(mark)) ?? "";
  return `${quote}${path}${quote}`;
}

/** What to ask Hermes for. For a word with `@folder:` it lists no files. */
export const wordToAsk = (word: string) => word.replace(/^@folder:(?=.*\/)/, "@");

/** The answer to `complete.path` for `word`. */
export function mentionItems(answer: unknown, word: string): MentionItem[] {
  const items = (answer as { items?: unknown } | null | undefined)?.items;
  const found = (Array.isArray(items) ? items : []).flatMap((item): MentionItem[] => {
    const text: unknown = item?.text;
    if (typeof text !== "string" || !/^@\S/.test(text)) return [];
    const [, kind, path] = /^@(file|folder):(.*)$/s.exec(text) ?? [];
    // The files themselves are listed, and the name of an agent profile does nothing from a phone.
    if (kind ? !path : !/^@(?:diff|staged)$|:/.test(text)) return [];
    const label = typeof item.display === "string" && item.display ? item.display : text;
    const about = typeof item.meta === "string" ? item.meta : "";
    if (!path) return [{ insert: text, more: text.endsWith(":"), label, about }];
    const safe = quoted(path);
    // A folder opens, unless its name needs quotes: then only the folder itself can be added.
    return [{ insert: `@${kind}:${safe}`, more: kind === "folder" && safe === path, label, about }];
  });
  const [, opened, folder] = /^@(?!file:)(folder:)?(?!folder:)(.+\/)$/.exec(word) ?? [];
  // An opened folder exists, also when it is empty.
  if (folder && (opened || found.length))
    found.unshift({
      insert: `@folder:${folder}`,
      more: false,
      label: "This folder",
      about: folder,
    });
  return found.slice(0, MOST);
}

/** The draft with the item in place of the word, or null when the draft has changed meanwhile. */
export function withMention(draft: string, { start, word }: Mention, item: MentionItem) {
  if (draft.slice(start, start + word.length) !== word) return null;
  const rest = draft.slice(start + word.length);
  const end = start + item.insert.length;
  const text = draft.slice(0, start) + item.insert;
  if (item.more)
    return { text: text + rest, cursor: end, next: { start, word: item.insert } as Mention };
  return { text: `${text}${/^\s/.test(rest) ? "" : " "}${rest}`, cursor: end + 1, next: null };
}
