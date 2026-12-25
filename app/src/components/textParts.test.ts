import { describe, expect, it } from "vitest";
import { notShown, showMore, textParts } from "./textParts";

describe("textParts", () => {
  it("keeps short text whole", () => {
    for (const text of ["", "one line", "two\nlines\n"]) expect(textParts(text)).toEqual([text]);
  });

  it("splits long text at line ends and loses nothing", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    const parts = textParts(text);
    expect(parts.join("")).toBe(text);
    expect(parts[0].split("\n")).toHaveLength(61);
    expect(parts).toHaveLength(1 + Math.ceil(4940 / 400));
    expect(notShown(parts.slice(1))).toBe("4,940 lines");
    expect(notShown(textParts(`${text}\n`).slice(1))).toBe("4,940 lines");
  });

  it("does not leave a few lines behind a button", () => {
    const lines = (count: number) => "x\n".repeat(count).slice(0, -1);
    expect(textParts(lines(80))).toEqual([lines(80)]);
    expect(textParts(lines(81))).toHaveLength(2);
    expect(textParts("x".repeat(5000))).toHaveLength(1);
    expect(textParts("x".repeat(5001))).toHaveLength(2);
    expect(textParts(lines(480))).toHaveLength(2);
    expect(notShown(["\n"])).toBe("1 character");
  });

  it("splits a line that is too long by itself, but not an emoji", () => {
    const text = `a${"😀".repeat(30000)}`;
    const parts = textParts(text);
    expect(parts.join("")).toBe(text);
    expect(parts.length).toBeGreaterThan(3);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(20000);
      expect(part).not.toMatch(/[\uD800-\uDBFF]$/);
    }
    expect(notShown(parts.slice(1))).toBe(
      `${(text.length - parts[0].length).toLocaleString("en-US")} characters`,
    );
  });

  it("ends a part before a long line that would not fit", () => {
    const text = `short\n${"x".repeat(3999)}\nend${"y".repeat(1000)}`;
    expect(textParts(text)[0]).toBe("short\n");
  });
});

describe("showMore", () => {
  it("says how much is left", () => {
    expect(showMore(701, 500, "lines")).toBe("Show 500 more lines (701 not shown)");
    expect(showMore(201, 500, "lines")).toBe("Show the last 201 lines");
    expect(showMore(1, 50, "files")).toBe("Show the last file");
  });
});
