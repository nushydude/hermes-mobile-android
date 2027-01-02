import { expect, it } from "vitest";
import { approvalChange, changeHead } from "./approvalChange";
import { parseUnifiedDiff } from "./diffParser";

const edit = (old_text: string | null, new_text: string, paths: string[] = []) =>
  approvalChange({ edit: { path: "a.md", old_text, new_text, paths } })!.diff.split("\n");
const numbered = (count: number) => Array.from({ length: count }, (_, n) => `line ${n + 1}`);

it("reads the change that Hermes sends, and says when it is cut", () => {
  const file_diff = { path: " C:\\a.md\n", diff: "@@ -1 +1 @@\n-a\n+b" };
  expect(approvalChange({ file_diff })).toEqual({ ...file_diff, path: "C:\\a.md", partial: false });
  expect(approvalChange({ file_diff: { ...file_diff, partial: true } })?.partial).toBe(true);
});

it("knows an approval that is not about a file", () => {
  for (const prompt of [
    {},
    { file_diff: null },
    { file_diff: { path: "a" } },
    { edit: { path: "a" } },
  ])
    expect(approvalChange(prompt)).toBeUndefined();
});

it("draws the lines between two texts that differ, with some around them", () => {
  const old = numbered(20);
  const next = old.with(9, "changed").toSpliced(11, 0, "new");
  expect(edit(`${old.join("\n")}\n`, next.join("\r\n"))).toEqual([
    "@@ -7,8 +7,9 @@",
    ...[" line 7", " line 8", " line 9", "-line 10", "-line 11", "+changed", "+line 11", "+new"],
    ...[" line 12", " line 13", " line 14"],
  ]);
});

it("draws a new, an emptied and an unchanged file", () => {
  expect(edit(null, "one\ntwo\n")).toEqual(["@@ -0,0 +1,2 @@", "+one", "+two"]);
  expect(edit("one\n", "")).toEqual(["@@ -1,1 +0,0 @@", "-one"]);
  expect(edit("same\n", "same")).toEqual([""]);
  // The same line several times: it may not count both as the start and as the end.
  expect(edit("a\na\n", "a\na\na\n")).toEqual(["@@ -1,2 +1,3 @@", " a", " a", "+a"]);
});

it("says when only the ends of lines change", () => {
  const change = (old_text: string, new_text: string) =>
    approvalChange({ edit: { old_text, new_text } });
  expect(change("a\nb", "a\r\nb\r\n")).toEqual({
    path: "",
    diff: "",
    partial: false,
    lineEnds: true,
  });
  expect(change("a", "a")).toEqual({ path: "", diff: "", partial: false });
});

it("keeps both ends of a long change, and reads it once", () => {
  const prompt = { edit: { path: "a", new_text: `first\n${"x".repeat(50_000)}\nlast` } };
  const change = approvalChange(prompt)!;
  expect(change.partial).toBe(true);
  expect(change.diff.length).toBeLessThan(40_010);
  const lines = parseUnifiedDiff(change.diff, true)[0].lines;
  expect(lines[1]).toMatchObject({ kind: "add", text: "first" });
  expect(lines[3].kind).toBe("add");
  expect(lines[3].text).toMatch(/^⋯x+$/);
  expect(lines.at(-1)).toMatchObject({ kind: "add", text: "last" });
  expect(approvalChange(prompt)).toBe(change);
});

it("keeps what Hermes says about the change besides its lines", () => {
  const size = `full new content: 51234 bytes, sha256 ${"0a".repeat(32)}`;
  expect(changeHead(`write_file (new file) a.md\n${size}\n+x`)).toBe(
    `write_file (new file) a.md\n${size}`,
  );
  expect(changeHead("patch a.md\n@@ -1 +1 @@")).toBe("patch a.md");
  expect(changeHead()).toBe("");
});

it("shows every line of a patch as it is, so that none can pass for a header", () => {
  const patch = "*** Begin Patch\n*** Update File: a.md\n@@ -1 +1 @@\n-old\n+new\n*** End Patch";
  const diff = edit("the whole file", patch, ["a.md"]).join("\n");
  const files = parseUnifiedDiff(diff);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ additions: 1, deletions: 1 });
  expect(files[0].lines.filter(({ kind }) => kind === "hunk")).toHaveLength(1);
  expect(files[0].lines.map(({ text }) => text)).toContain("*** Update File: a.md");
});
