import { speechText } from "./voiceText";

/** Fewer characters than this wait for more, because a lone "Sure." would leave a gap after it. */
const SHORTEST = 40;
const CHANGED = "Hermes has changed this reply.";
/** A sentence that ends after a whole word, so not "1. ", "e.g. " or "3.5". */
const SENTENCE_END = /(?:\p{L}{2}["'’”)\]*_`]*[.!?]+["'’”)*_]*\s|[。！？])/gu;
const FENCE = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}(?=[^`]*$)|~{3,})/;
const NEW_BLOCK = /^\s*(?:[-*+]|\d+[.)]|#{1,6})\s/;

/** Whether `full` starts with the words of `said`. Not every language has a space after them. */
const follows = (full: string, said: string) =>
  full.startsWith(said) &&
  (!said || /^(?:\s|$)/.test(full.slice(said.length)) || /[。！？]$/.test(said));

/** Emphasis, code or a link that is still open stays in the words as it was written. */
const MARK = /[`*_~[\]<|&\\]/;
/** An indented text can belong to a list above, so it is not read as code here. */
const isClosed = (text: string) =>
  !/`{3}|~{3}/.test(text) && !MARK.test(speechText(text.trimStart()));

const sentenceEnds = (text: string) =>
  Array.from(text.matchAll(SENTENCE_END), (match) => match.index + match[0].length);

/** What to say of `full` after `said`. When they differ, that starts with the changed sentence. */
function after(full: string, said: string) {
  if (follows(full, said)) return full.slice(said.length).trim();
  let same = 0;
  while (same < said.length && full[same] === said[same]) same++;
  return full.slice(sentenceEnds(`${full} `).findLast((end) => end <= same + 1)).trim();
}

/**
 * The words of one turn that can be spoken while Hermes still writes it. Nothing is said twice, and
 * only what later text cannot change any more is said early. Each method returns the next words.
 *
 * Hermes writes a turn in pieces: remarks between its steps, and then the reply. It closes a piece
 * with an empty delta, with `message.interim`, or with both.
 */
export class StreamedReply {
  /** The words of the pieces that are closed. */
  private closed: string[] = [];
  /** Whether an empty delta closed the last piece, so that its `message.interim` can still come. */
  private unnamed = false;
  private raw = "";
  private said = "";
  /** Where the part of `raw` starts that can still change, and the line up to which it was read. */
  private open = 0;
  private line = 0;
  private fence = "";
  /** Up to where `raw` is certain, and the last end of a sentence that was looked at for that. */
  private sure = 0;
  private seen = 0;

  delta(text: string | null): string {
    if (text === null) {
      const closes = !!this.raw.trim();
      const words = this.close(speechText(this.raw));
      if (closes) this.unnamed = true;
      return words;
    }
    this.raw += text;
    if (!this.advance()) return "";
    const words = speechText(this.raw.slice(0, this.sure));
    // The end of the reply can still turn "[1]" into a link.
    if (words.includes("[") || !follows(words, this.said)) return "";
    const next = words.slice(this.said.length).trim();
    if (next.length < SHORTEST) return "";
    this.said = words;
    return next;
  }

  /** Hermes closed a remark. `text` is all of it, also when it was not streamed. */
  interim(text: string): string {
    const full = speechText(text);
    if (!full) return this.delta(null);
    if (this.raw.trim()) return this.close(full, this.rest(full));
    return this.close(full, after(full, (this.unnamed && this.closed.pop()) || ""));
  }

  /** The turn ended. `text` is the reply, and `known` says that it was a remark before. */
  complete(text: string, known = false): string {
    const full = speechText(text);
    // Hermes keeps what it wrote when it sends no text at the end.
    if (!full) return this.close(speechText(this.raw));
    if (this.raw.trim()) {
      const rest = this.rest(full);
      if (rest !== undefined) return this.close(full, rest);
    }
    // A long reply can come in several pieces, or be the last remark again.
    for (let from = 0; from < this.closed.length; from++) {
      const before = [...this.closed.slice(from), this.said].filter(Boolean).join(" ");
      if (follows(full, before)) return this.close(full, full.slice(before.length).trim());
    }
    if (known && this.closed.includes(full)) return "";
    const next = after(full, this.said);
    return this.close(full, this.said ? `${CHANGED} ${next}`.trim() : next);
  }

  /** What is left to say of the open piece, or undefined when it does not belong to `full`. */
  private rest(full: string) {
    const streamed = speechText(this.raw);
    if (follows(full, this.said) && (this.said || follows(full, streamed)))
      return full.slice(this.said.length).trim();
    // A remark that Hermes did not close stands before the reply.
    const before = streamed.length - full.length;
    if (before > 0 && streamed.endsWith(full))
      return full.slice(Math.max(0, this.said.length - before)).trim();
  }

  private close(full: string, next = after(full, this.said)): string {
    if (full) this.closed.push(full);
    this.unnamed = false;
    this.raw = this.said = this.fence = "";
    this.open = this.line = this.sure = this.seen = 0;
    return next;
  }

  /** Whether nothing is open at `end`, alone and together with the text above it. */
  private settled(end: number): boolean {
    if (!isClosed(this.raw.slice(this.open, end))) return false;
    const above = speechText(this.raw.slice(0, this.open));
    const words = speechText(this.raw.slice(0, end));
    return words.startsWith(above) && !MARK.test(words.slice(above.length));
  }

  /** Whether more of `raw` is certain: whole paragraphs, list items and code, and whole sentences. */
  private advance(): boolean {
    const before = this.sure;
    for (;;) {
      const newline = this.raw.indexOf("\n", this.line);
      if (newline < 0) break;
      const line = this.raw.slice(this.line, newline);
      const mark = FENCE.exec(line)?.[1];
      if (this.fence) {
        if (mark?.startsWith(this.fence) && line.trim().endsWith(mark)) {
          this.fence = "";
          this.open = newline + 1;
        }
      } else if (mark) {
        this.fence = mark;
        this.open = this.line;
      } else if (!line.trim()) this.open = newline + 1;
      // In Markdown, a line such as "2. 5 times" can also go on with the paragraph above it.
      else if (NEW_BLOCK.test(line) && this.settled(this.line)) this.open = this.line;
      this.line = newline + 1;
    }
    this.sure = Math.max(this.sure, this.open);
    if (!this.fence && !FENCE.test(this.raw.slice(this.line))) {
      const block = this.raw.slice(this.open);
      const ends = sentenceEnds(block).filter((end) => this.open + end > this.seen);
      const end = ends.findLast((at) => this.settled(this.open + at));
      this.seen = Math.max(this.seen, this.open + (ends.at(-1) ?? 0));
      if (end) this.sure = Math.max(this.sure, this.open + end);
    }
    return this.sure > before;
  }
}
