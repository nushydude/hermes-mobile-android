import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_DIFF_LINES, parseUnifiedDiff, TRUNCATION_NOTICE } from "./diffParser";

describe("parseUnifiedDiff", () => {
  it("returns an empty array for empty or whitespace-only input", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \n\t\n")).toEqual([]);
  });

  it("parses a multi-file git unified diff with accurate line numbers and counts", () => {
    const raw = [
      "diff --git a/src/alpha.ts b/src/alpha.ts",
      "index 1111111..2222222 100644",
      "--- a/src/alpha.ts",
      "+++ b/src/alpha.ts",
      "@@ -10,4 +10,5 @@ export function alpha() {",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 20;",
      "+const c = 30;",
      " return a + b;",
      "diff --git a/src/beta.ts b/src/beta.ts",
      "deleted file mode 100644",
      "--- a/src/beta.ts",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      "-export const old = true;",
      "-export const unused = false;",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);

    expect(files[0].path).toBe("src/alpha.ts");
    expect(files[0].additions).toBe(2);
    expect(files[0].deletions).toBe(1);
    expect(files[0].lines).toEqual([
      { kind: "hunk", text: "@@ -10,4 +10,5 @@ export function alpha() {" },
      { kind: "context", text: "const a = 1;", oldLine: 10, newLine: 10 },
      { kind: "del", text: "const b = 2;", oldLine: 11 },
      { kind: "add", text: "const b = 20;", newLine: 11 },
      { kind: "add", text: "const c = 30;", newLine: 12 },
      { kind: "context", text: "return a + b;", oldLine: 12, newLine: 13 },
    ]);

    expect(files[1].path).toBe("src/beta.ts");
    expect(files[1].additions).toBe(0);
    expect(files[1].deletions).toBe(2);
    expect(files[1].lines).toEqual([
      { kind: "hunk", text: "@@ -1,2 +0,0 @@" },
      { kind: "del", text: "export const old = true;", oldLine: 1 },
      { kind: "del", text: "export const unused = false;", oldLine: 2 },
    ]);
  });

  it("parses multi-file diffs without diff --git headers", () => {
    const raw = [
      "--- a/one.txt\t2026-01-01",
      "+++ b/one.txt\t2026-01-02",
      "@@ -1,1 +1,1 @@",
      "-hello",
      "+world",
      "--- a/two.txt",
      "+++ b/two.txt",
      "@@ -1,1 +1,2 @@",
      " keep",
      "+added",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("one.txt");
    expect(files[0].additions).toBe(1);
    expect(files[0].deletions).toBe(1);
    expect(files[1].path).toBe("two.txt");
    expect(files[1].additions).toBe(1);
    expect(files[1].deletions).toBe(0);
  });

  it("handles hunk-only diffs using the default 'Changes' path", () => {
    const raw = ["@@ -4,3 +4,3 @@", " line4", "-line5", "+line5-edited", " line6"].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("Changes");
    expect(files[0].additions).toBe(1);
    expect(files[0].deletions).toBe(1);
    expect(files[0].lines[1]).toEqual({ kind: "context", text: "line4", oldLine: 4, newLine: 4 });
    expect(files[0].lines[2]).toEqual({ kind: "del", text: "line5", oldLine: 5 });
    expect(files[0].lines[3]).toEqual({ kind: "add", text: "line5-edited", newLine: 5 });
    expect(files[0].lines[4]).toEqual({ kind: "context", text: "line6", oldLine: 6, newLine: 6 });
  });

  it("handles raw +/- lines without hunk or file headers", () => {
    const raw = "-old line\n+new line\n unchanged";
    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("Changes");
    expect(files[0].additions).toBe(1);
    expect(files[0].deletions).toBe(1);
    expect(files[0].lines).toEqual([
      { kind: "del", text: "old line" },
      { kind: "add", text: "new line" },
      { kind: "context", text: "unchanged" },
    ]);
  });

  it("preserves meta lines like no-newline markers and binary notices without shifting line numbers", () => {
    const raw = [
      "diff --git a/file.txt b/file.txt",
      "--- a/file.txt",
      "+++ b/file.txt",
      "@@ -1,1 +1,1 @@",
      "-foo",
      "\\ No newline at end of file",
      "+bar",
      "diff --git a/img.png b/img.png",
      "Binary files a/img.png and b/img.png differ",
    ].join("\n");

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);
    expect(files[0].lines).toEqual([
      { kind: "hunk", text: "@@ -1,1 +1,1 @@" },
      { kind: "del", text: "foo", oldLine: 1 },
      { kind: "meta", text: "\\ No newline at end of file" },
      { kind: "add", text: "bar", newLine: 1 },
    ]);
    expect(files[1].path).toBe("img.png");
    expect(files[1].lines).toEqual([
      { kind: "meta", text: "Binary files a/img.png and b/img.png differ" },
    ]);
  });

  it("normalizes CRLF line endings and ignores trailing empty line", () => {
    const raw = "@@ -1,1 +1,1 @@\r\n-a\r\n+b\r\n";
    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(1);
    expect(files[0].lines).toHaveLength(3);
    expect(files[0].lines[2]).toEqual({ kind: "add", text: "b", newLine: 1 });
  });

  it("caps huge diffs at maxLines and appends a truncation meta note", () => {
    const lines = [
      "diff --git a/huge.ts b/huge.ts",
      "--- a/huge.ts",
      "+++ b/huge.ts",
      "@@ -1,1 +1,2500 @@",
    ];
    for (let i = 0; i < DEFAULT_MAX_DIFF_LINES + 100; i++) {
      lines.push(`+const v${i} = ${i};`);
    }
    const files = parseUnifiedDiff(lines.join("\n"));
    expect(files).toHaveLength(1);
    expect(files[0].lines).toHaveLength(DEFAULT_MAX_DIFF_LINES + 1);
    expect(files[0].lines[files[0].lines.length - 1]).toEqual({
      kind: "meta",
      text: TRUNCATION_NOTICE,
    });
  });

  it("does not append a truncation note when line count is within the cap", () => {
    const raw = ["@@ -1,1 +1,2 @@", " a", "+b"].join("\n");
    const files = parseUnifiedDiff(raw, 3);
    expect(files[0].lines).toHaveLength(3);
    expect(files[0].lines.some((l) => l.text === TRUNCATION_NOTICE)).toBe(false);
  });
});
