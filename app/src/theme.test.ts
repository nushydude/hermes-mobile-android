import { describe, expect, it } from "vitest";
import { colors } from "./theme";

const luminance = (color: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};
/** The combinations that are too weak. */
const weak = (front: (keyof typeof colors)[], back: (keyof typeof colors)[], least: number) =>
  front.flatMap((a) =>
    back
      .filter((b) => contrast(colors[a], colors[b]) < least)
      .map((b) => `${a} on ${b}: ${contrast(colors[a], colors[b]).toFixed(2)}`),
  );

// The limits of WCAG 2.2 level AA.
describe("contrast", () => {
  it("measures as WCAG does", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21);
    expect(contrast("#767676", "#FFFFFF")).toBeCloseTo(4.54, 2);
  });

  it("lets every text colour be read on the surfaces", () => {
    const surfaces = ["bg", "surface", "raised"] as const;
    const text = ["text", "muted", "accent", "peach", "lavender", "warning", "danger"] as const;
    expect(weak([...text], [...surfaces], 4.5)).toEqual([]);
    expect(weak(["ink"], ["accent", "userBubble", "warning", "peach"], 4.5)).toEqual([]);
  });

  it("lets a coloured surface carry its own colour", () => {
    for (const name of ["accent", "peach", "lavender", "warning"] as const)
      expect(weak([name, "text"], [`${name}Surface`], 4.5)).toEqual([]);
  });

  it("lets the code and line numbers of a change be read", () => {
    expect(weak(["text", "muted"], ["added", "removed", "bg"], 4.5)).toEqual([]);
    expect(weak(["accent"], ["added"], 4.5)).toEqual([]);
    expect(weak(["danger"], ["removed"], 4.5)).toEqual([]);
  });

  it("shows the edge of a field on every surface", () => {
    expect(weak(["outline"], ["bg", "surface", "raised"], 3)).toEqual([]);
  });
});
