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

export const DEFAULT_MAX_DIFF_LINES = 2000;
export const TRUNCATION_NOTICE = "Diff truncated for mobile display";

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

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

export function parseUnifiedDiff(raw: string, maxLines = DEFAULT_MAX_DIFF_LINES): DiffFile[] {
  if (!raw || !raw.trim()) return [];

  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let inHeader = false;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  let fallbackOldPath: string | null = null;
  let emittedLines = 0;
  const limit = Math.max(1, maxLines);

  const ensureFile = (path = "Changes"): DiffFile => {
    if (!current) {
      current = { path, additions: 0, deletions: 0, lines: [] };
      files.push(current);
    }
    return current;
  };

  const pushLine = (line: DiffLine): boolean => {
    const file = ensureFile();
    if (emittedLines >= limit) {
      file.lines.push({ kind: "meta", text: TRUNCATION_NOTICE });
      return false;
    }
    file.lines.push(line);
    emittedLines += 1;
    return true;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    if (line.startsWith("diff --git ")) {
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
    if (
      line.startsWith("--- ") &&
      (inHeader || (nextIsPlusHeader && (!inHunk || afterNextIsHunk)))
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

    if (line.startsWith("+++ ") && (inHeader || !current)) {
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
        line.startsWith("copy from ") ||
        line.startsWith("copy to ") ||
        line.startsWith("rename from ") ||
        line.startsWith("rename to ")
      ) {
        continue;
      }
      if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
        if (!pushLine({ kind: "meta", text: line })) break;
        continue;
      }
    }

    const hunkMatch = HUNK_RE.exec(line);
    if (hunkMatch) {
      inHeader = false;
      inHunk = true;
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[2], 10);
      if (!pushLine({ kind: "hunk", text: line })) break;
      continue;
    }

    if (line.startsWith("\\")) {
      if (!pushLine({ kind: "meta", text: line })) break;
      continue;
    }

    if (line.startsWith("+")) {
      inHeader = false;
      const file = ensureFile();
      const addedLine: DiffLine = inHunk
        ? { kind: "add", text: line.slice(1), newLine: newLine++ }
        : { kind: "add", text: line.slice(1) };
      if (!pushLine(addedLine)) break;
      file.additions += 1;
      continue;
    }

    if (line.startsWith("-")) {
      inHeader = false;
      const file = ensureFile();
      const deletedLine: DiffLine = inHunk
        ? { kind: "del", text: line.slice(1), oldLine: oldLine++ }
        : { kind: "del", text: line.slice(1) };
      if (!pushLine(deletedLine)) break;
      file.deletions += 1;
      continue;
    }

    inHeader = false;
    const text = line.startsWith(" ") ? line.slice(1) : line;
    const contextLine: DiffLine = inHunk
      ? { kind: "context", text, oldLine: oldLine++, newLine: newLine++ }
      : { kind: "context", text };
    if (!pushLine(contextLine)) break;
  }

  return files;
}
