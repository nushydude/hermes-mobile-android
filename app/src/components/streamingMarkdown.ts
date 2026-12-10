export type StreamingMarkdownSplit = {
  settled: string[];
  tail: string;
};

const OPEN_BACKTICK_FENCE_RE = /^ {0,3}(`{3,})([^`]*)$/;
const OPEN_TILDE_FENCE_RE = /^ {0,3}(~{3,})(.*)$/;
const CLOSE_BACKTICK_FENCE_RE = /^ {0,3}(`{3,})[ \t]*$/;
const CLOSE_TILDE_FENCE_RE = /^ {0,3}(~{3,})[ \t]*$/;
const BLANK_LINE_RE = /^[ \t]*$/;
const TABLE_DELIMITER_RE =
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$|^\s*\|\s*:?-{3,}:?\s*\|?\s*$/;

function isTableRowLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return trimmed.startsWith("|") || trimmed.includes("|") || TABLE_DELIMITER_RE.test(trimmed);
}

function isTableBlock(lines: string[]): boolean {
  let hasLeadingPipeRow = false;
  let hasDelimiter = false;
  let allHavePipe = true;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (TABLE_DELIMITER_RE.test(trimmed)) {
      hasDelimiter = true;
      continue;
    }
    if (trimmed.startsWith("|")) hasLeadingPipeRow = true;
    else if (!trimmed.includes("|")) allHavePipe = false;
  }
  return (hasDelimiter && allHavePipe) || (hasLeadingPipeRow && allHavePipe);
}

/**
 * Splits streaming Markdown at top-level blank-line (`\n\n`) boundaries when not
 * inside an open fenced code block (``` or ~~~) or an open table block.
 *
 * Completed blocks remain stable in `settled` so callers can memoize their
 * Markdown rendering while only `tail` re-renders on incoming deltas.
 */
export function splitStreamingMarkdown(text: string): StreamingMarkdownSplit {
  if (!text) return { settled: [], tail: "" };
  const normalized = text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text;
  const lines = normalized.split("\n");
  const settled: string[] = [];
  let current: string[] = [];
  let fence: { char: "`" | "~"; len: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (fence) {
      current.push(line);
      const closeMatch =
        fence.char === "`" ? CLOSE_BACKTICK_FENCE_RE.exec(line) : CLOSE_TILDE_FENCE_RE.exec(line);
      if (closeMatch && closeMatch[1].length >= fence.len) {
        fence = null;
      }
      continue;
    }

    // A blank line only acts as a top-level paragraph boundary when followed by
    // another newline (i.e. not a single trailing `\n` at end of input).
    if (BLANK_LINE_RE.test(line) && i < lines.length - 1) {
      if (current.length === 0) continue;

      if (isTableBlock(current)) {
        let nextNonBlank = -1;
        for (let j = i + 1; j < lines.length; j++) {
          if (!BLANK_LINE_RE.test(lines[j])) {
            nextNonBlank = j;
            break;
          }
        }
        if (nextNonBlank === -1 || isTableRowLine(lines[nextNonBlank])) {
          current.push(line);
          continue;
        }
      }

      settled.push(current.join("\n"));
      current = [];
      continue;
    }

    if (current.length === 0 && BLANK_LINE_RE.test(line)) {
      continue;
    }

    const backtickOpen = OPEN_BACKTICK_FENCE_RE.exec(line);
    if (backtickOpen) {
      fence = { char: "`", len: backtickOpen[1].length };
    } else {
      const tildeOpen = OPEN_TILDE_FENCE_RE.exec(line);
      if (tildeOpen) {
        fence = { char: "~", len: tildeOpen[1].length };
      }
    }

    current.push(line);
  }

  return { settled, tail: current.join("\n") };
}
