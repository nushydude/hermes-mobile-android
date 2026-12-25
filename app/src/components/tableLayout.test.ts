import { describe, expect, it } from "vitest";
import { sizeColumns } from "./tableLayout";

const text = (content: string) => ({ type: "text", content, attributes: {}, children: [] });
const cell = (content: string) => ({
  type: "td",
  content: "",
  attributes: { style: "text-align:right" },
  children: [{ type: "strong", content: "", attributes: {}, children: [text(content)] }],
});
const table = (...rows: string[][]) => ({
  type: "table",
  content: "",
  attributes: {},
  children: [
    {
      type: "tbody",
      content: "",
      attributes: {},
      children: rows.map((row) => ({
        type: "tr",
        content: "",
        attributes: {},
        children: row.map(cell),
      })),
    },
  ],
});
const widths = (node: any): number[][] =>
  node.children.flatMap((section: any) =>
    section.children.map((row: any) =>
      row.children.map((cell: any) => cell.attributes.columnWidth),
    ),
  );

describe("sizeColumns", () => {
  it("gives a column one width, wide enough for its longest word", () => {
    const node = table(["id", "Region"], ["1", "ok"], ["2"]);
    sizeColumns([{ type: "list", content: "", attributes: {}, children: [node] }] as any);
    const [first, second, third] = widths(node);
    expect(first).toEqual(second);
    expect(third).toEqual([first[0]]);
    expect(first[0]).toBe(48);
    expect(first[1]).toBeCloseTo(6 * 11.5 + 16);
    expect((node.children[0].children[0].children[0] as any).attributes.style).toBe(
      "text-align:right",
    );
  });

  it("gives square characters their full width", () => {
    const node = table(["東京リージョン"], ["서울 A"]);
    sizeColumns([node] as any);
    expect(widths(node)[0][0]).toBe(7 * 16 + 16);
  });

  it("wraps a long cell instead of widening its column without end", () => {
    const node = table(["word ".repeat(200)], ["x".repeat(500)]);
    sizeColumns([node] as any);
    expect(widths(node)).toEqual([[260], [260]]);
  });
});
