const MIN_CHUNK_CHARS = 48;
const MAX_CHUNK_CHARS = 320;

const COMPLETE_FENCE_RE = /```[\s\S]*?```/g;

function findSentenceBoundary(text: string, minLength: number, maxLength: number): number | null {
  const limit = Math.min(text.length, maxLength);
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    if (ch === "\n" && text[i + 1] === "\n") {
      if (i >= minLength) return i;
      continue;
    }
    if (ch === "." || ch === "!" || ch === "?") {
      const next = text[i + 1];
      if (next === " " || next === "\n" || next === "\t" || next === "\r") {
        const end = i + 1;
        if (end >= minLength && end <= maxLength) return end;
      }
    }
  }
  return null;
}

function findWordBoundary(text: string, maxLength: number): number {
  const limit = Math.min(text.length, maxLength);
  // Prefer a clause boundary (, ; : or newline) after MIN_CHUNK_CHARS when available.
  for (let i = limit; i >= MIN_CHUNK_CHARS; i--) {
    const prev = text[i - 1];
    const curr = text[i];
    if ((prev === "," || prev === ";" || prev === ":") && (curr === " " || curr === "\n")) {
      return i;
    }
    if (curr === "\n") return i;
  }
  // Otherwise break on the last whitespace at or before maxLength so we never cut mid-word.
  for (let i = limit; i >= 1; i--) {
    if (/\s/.test(text[i] ?? "")) return i;
  }
  return limit;
}

/**
 * Pure incremental sentence-boundary extractor for streaming TTS.
 * Strips complete fenced code blocks, holds back incomplete fenced code blocks,
 * and emits clean sentence-bounded chunks once at least 48 chars accumulate (up to 320 chars).
 */
export function extractSpeakableChunk(
  buffer: string,
  flush = false,
): { spoken: string | null; remainder: string } {
  if (!buffer) return { spoken: null, remainder: "" };

  // Strip any complete fenced code blocks so raw code is never spoken.
  const withoutCompleteFences = buffer.replace(COMPLETE_FENCE_RE, "\n\n");

  // Hold back any incomplete (unclosed) fenced code block.
  const openFenceIndex = withoutCompleteFences.indexOf("```");
  const rawProse =
    openFenceIndex >= 0 ? withoutCompleteFences.slice(0, openFenceIndex) : withoutCompleteFences;
  const trailingFence =
    openFenceIndex >= 0 && !flush ? withoutCompleteFences.slice(openFenceIndex) : "";

  const prose = rawProse.trimStart();
  if (!prose) {
    return { spoken: null, remainder: trailingFence };
  }

  if (flush) {
    const trimmed = prose.trimEnd();
    if (!trimmed) return { spoken: null, remainder: "" };
    if (trimmed.length <= MAX_CHUNK_CHARS) {
      return { spoken: trimmed, remainder: "" };
    }
    const boundary =
      findSentenceBoundary(trimmed, MIN_CHUNK_CHARS, MAX_CHUNK_CHARS) ??
      findSentenceBoundary(trimmed, 1, MAX_CHUNK_CHARS) ??
      findWordBoundary(trimmed, MAX_CHUNK_CHARS);
    const spoken = trimmed.slice(0, boundary).trim();
    const remainder = trimmed.slice(boundary).trimStart();
    return { spoken: spoken || null, remainder };
  }

  if (prose.length < MIN_CHUNK_CHARS) {
    return { spoken: null, remainder: prose + trailingFence };
  }

  const boundary = findSentenceBoundary(prose, MIN_CHUNK_CHARS, MAX_CHUNK_CHARS);
  if (boundary !== null) {
    const spoken = prose.slice(0, boundary).trim();
    const remainder = prose.slice(boundary).trimStart() + trailingFence;
    return { spoken: spoken || null, remainder };
  }

  // If an incomplete fence follows completed prose (>= 48 chars ending in sentence/paragraph break), emit prose now.
  if (trailingFence && prose.length <= MAX_CHUNK_CHARS) {
    const trimmed = prose.trimEnd();
    if (trimmed.length >= MIN_CHUNK_CHARS && (/[.!?]$/.test(trimmed) || prose.endsWith("\n\n"))) {
      return { spoken: trimmed, remainder: trailingFence };
    }
  }

  // Wait for a sentence ending while under the max chunk cap.
  if (prose.length < MAX_CHUNK_CHARS) {
    return { spoken: null, remainder: prose + trailingFence };
  }

  // Over the max chunk cap without a sentence boundary: split cleanly at a clause/word boundary.
  const wordBoundary = findWordBoundary(prose, MAX_CHUNK_CHARS);
  const spoken = prose.slice(0, wordBoundary).trim();
  const remainder = prose.slice(wordBoundary).trimStart() + trailingFence;
  return { spoken: spoken || null, remainder };
}
