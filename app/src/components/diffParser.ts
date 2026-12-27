export type DiffLineKind = "add" | "del" | "context" | "hunk" | "meta";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Counts lines as the gateway does (Python's `splitlines`), to compare with the number it reports. */
export function countLines(text: string): number {
  const ends = text.match(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/g)?.length ?? 0;
  return ends + (/[^\n\r\v\f\x1c-\x1e\x85\u2028\u2029]$/.test(text) ? 1 : 0);
}

function cleanPath(raw: string): string {
  const withoutTimestamp = raw.split("\t")[0].trim();
  const unquoted = withoutTimestamp.replace(/^"|"$/g, "");
  return unquoted.replace(/^[ab]\//, "");
}

function parseGitHeaderPath(line: string): string | null {
  const quoted = /^diff --git "a\/(.+)" "b\/(.+)"$/.exec(line);
  if (quoted) return quoted[2];
  const plain = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
  if (plain) return plain[2];
  return null;
}

/**
 * Every file and line of a diff. What is drawn at once is up to the view. With `oneFile` the diff has
 * hunks only, so a line that looks like the header of another file is a change.
 */
export function parseUnifiedDiff(raw: string, oneFile = false): DiffFile[] {
  if (!raw || !raw.trim()) return [];

  // Only \n ends a line of a diff: a lone \r belongs to the text of the file.
  const rawLines = raw.replace(/\r\n/g, "\n").split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let inHeader = false;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  // Lines that the current hunk still has on each side, by its header.
  let oldLeft = 0;
  let newLeft = 0;
  let fallbackOldPath: string | null = null;

  const ensureFile = (path = "Changes"): DiffFile => {
    if (!current) {
      current = { path, additions: 0, deletions: 0, lines: [] };
      files.push(current);
    }
    return current;
  };

  const pushLine = (line: DiffLine) => void ensureFile().lines.push(line);

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    if (!oneFile && line.startsWith("diff --git ")) {
      const path = parseGitHeaderPath(line) ?? "Changes";
      current = { path, additions: 0, deletions: 0, lines: [] };
      files.push(current);
      inHeader = true;
      inHunk = false;
      fallbackOldPath = null;
      continue;
    }

    const nextIsPlusHeader = rawLines[i + 1]?.startsWith("+++ ") ?? false;
    const afterNextIsHunk = HUNK_RE.test(rawLines[i + 2] ?? "");
    // A removed "-- x" and an added "++ y" look like a file header, but they end their hunk exactly.
    const endsHunk = oldLeft === 1 && newLeft === 1;
    if (
      !oneFile &&
      line.startsWith("--- ") &&
      (inHeader || (nextIsPlusHeader && (!inHunk || (afterNextIsHunk && !endsHunk))))
    ) {
      const candidate = cleanPath(line.slice(4));
      if (!inHeader) {
        current = {
          path: candidate && candidate !== "/dev/null" ? candidate : "Changes",
          additions: 0,
          deletions: 0,
          lines: [],
        };
        files.push(current);
        inHeader = true;
        inHunk = false;
      }
      fallbackOldPath = candidate && candidate !== "/dev/null" ? candidate : null;
      continue;
    }

    if (!oneFile && line.startsWith("+++ ") && (inHeader || !current)) {
      const candidate = cleanPath(line.slice(4));
      const file = ensureFile();
      if (candidate && candidate !== "/dev/null") {
        file.path = candidate;
      } else if (fallbackOldPath) {
        file.path = fallbackOldPath;
      }
      inHeader = true;
      continue;
    }

    if (inHeader) {
      if (
        line.startsWith("index ") ||
        line.startsWith("old mode ") ||
        line.startsWith("new mode ") ||
        line.startsWith("new file mode ") ||
        line.startsWith("deleted file mode ") ||
        line.startsWith("similarity index ") ||
        line.startsWith("dissimilarity index ") ||
        line.startsWith("copy to ") ||
        line.startsWith("rename to ")
      ) {
        continue;
      }
      const [, how, from] = /^(copy|rename) from "?(.+?)"?$/.exec(line) ?? [];
      if (from) {
        pushLine({ kind: "meta", text: `${how === "copy" ? "Copied" : "Renamed"} from ${from}` });
        continue;
      }
      if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
        pushLine({ kind: "meta", text: line });
        continue;
      }
    }

    const hunkMatch = HUNK_RE.exec(line);
    if (hunkMatch) {
      inHeader = false;
      inHunk = true;
      oldLine = parseInt(hunkMatch[1], 10);
      oldLeft = parseInt(hunkMatch[2] ?? "1", 10);
      newLine = parseInt(hunkMatch[3], 10);
      newLeft = parseInt(hunkMatch[4] ?? "1", 10);
      pushLine({ kind: "hunk", text: line });
      continue;
    }

    if (line.startsWith("\\")) {
      pushLine({ kind: "meta", text: line });
      continue;
    }

    if (line.startsWith("+")) {
      inHeader = false;
      const file = ensureFile();
      const addedLine: DiffLine = inHunk
        ? { kind: "add", text: line.slice(1), newLine: newLine++ }
        : { kind: "add", text: line.slice(1) };
      pushLine(addedLine);
      newLeft -= 1;
      file.additions += 1;
      continue;
    }

    if (line.startsWith("-")) {
      inHeader = false;
      const file = ensureFile();
      const deletedLine: DiffLine = inHunk
        ? { kind: "del", text: line.slice(1), oldLine: oldLine++ }
        : { kind: "del", text: line.slice(1) };
      pushLine(deletedLine);
      oldLeft -= 1;
      file.deletions += 1;
      continue;
    }

    inHeader = false;
    const text = line.startsWith(" ") ? line.slice(1) : line;
    const contextLine: DiffLine = inHunk
      ? { kind: "context", text, oldLine: oldLine++, newLine: newLine++ }
      : { kind: "context", text };
    pushLine(contextLine);
    oldLeft -= 1;
    newLeft -= 1;
  }

  // Such as an empty new file, or one that only became executable.
  for (const file of files)
    if (!file.lines.length) file.lines.push({ kind: "meta", text: "No lines changed" });
  return files;
}
