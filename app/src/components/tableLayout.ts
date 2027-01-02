import type { ASTNode } from "react-native-markdown-display";

/** The text as it is shown. A line break counts, because it can hide the end of an address. */
export const nodeText = (node: ASTNode): string =>
  /break$/.test(node.type) ? "\n" : (node.content ?? "") + node.children.map(nodeText).join("");

const NARROWEST = 48;
const WIDEST = 260;
const PADDING = 16;
// Widths of the 16 point message font. A line can wrap, so it counts by the average character. A word
// cannot, so it counts by a wide one: it would break inside.
const AVERAGE = 8.5;
const WIDE = 11.5;
// Chinese, Japanese and Korean characters are square.
const SQUARE = 16;
const squares =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6]/g;
const widest = (parts: string[], character: number) =>
  Math.max(
    ...parts.map((part) => {
      const square = part.match(squares)?.length ?? 0;
      return (part.length - square) * character + square * SQUARE;
    }),
  );

/** Each row of a table is laid out alone, so the cells need the width of their column to line up. */
export function sizeColumns(nodes: ASTNode[]): ASTNode[] {
  for (const node of nodes) {
    if (node.type !== "table") {
      sizeColumns(node.children);
      continue;
    }
    const rows = node.children.flatMap((section) => section.children);
    const widths: number[] = [];
    for (const row of rows)
      row.children.forEach((cell, index) => {
        const text = nodeText(cell);
        const width =
          PADDING + Math.max(widest(text.split("\n"), AVERAGE), widest(text.split(/[\s/-]/), WIDE));
        widths[index] = Math.min(WIDEST, Math.max(NARROWEST, widths[index] ?? 0, width));
      });
    for (const row of rows)
      row.children.forEach((cell, index) => {
        cell.attributes = { ...cell.attributes, columnWidth: widths[index] };
      });
  }
  return nodes;
}
