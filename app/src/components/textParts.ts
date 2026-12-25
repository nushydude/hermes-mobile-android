/** Text is drawn in parts: one text of thousands of lines takes seconds to lay out on a phone. */
const FIRST = { lines: 60, characters: 4000 };
const MORE = { lines: 400, characters: 20000 };
/** A rest that is not worth a button. */
const REST = { lines: 20, characters: 1000 };

/** Splits text after a line, or inside one that is too long by itself. */
export function textParts(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  do {
    const limit = start === 0 ? FIRST : MORE;
    let end = Math.min(text.length, start + limit.characters);
    let line = start;
    for (let count = 0; count < limit.lines; count++) {
      const next = text.indexOf("\n", line);
      if (next < 0 || next >= end) break;
      line = next + 1;
      if (count === limit.lines - 1) end = line;
    }
    if (end < text.length) {
      if (line > start) end = line;
      // Not between the two halves of an emoji.
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    if (text.length - end <= REST.characters && text.slice(end).split("\n").length <= REST.lines)
      end = text.length;
    parts.push(text.slice(start, end));
    start = end;
  } while (start < text.length);
  return parts;
}

const number = (value: number) => value.toLocaleString("en-US");
/** What is not drawn yet, in the unit that says more. */
export function notShown(parts: string[]): string {
  const lines = parts.reduce((sum, part) => sum + part.split("\n").length - 1, 0);
  if (lines > 1) return `${number(lines + (parts.at(-1)?.endsWith("\n") ? 0 : 1))} lines`;
  const characters = parts.reduce((sum, part) => sum + part.length, 0);
  return `${number(characters)} ${characters === 1 ? "character" : "characters"}`;
}

/** The label of a button that draws the next part of a list. */
export const showMore = (left: number, step: number, things: string) =>
  left > step
    ? `Show ${step} more ${things} (${number(left)} not shown)`
    : `Show the last ${left === 1 ? things.slice(0, -1) : `${left} ${things}`}`;
