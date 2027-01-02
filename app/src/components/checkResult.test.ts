import { describe, expect, it } from "vitest";
import { checkSummary } from "./checkResult";

const now = Date.parse("2026-12-27T10:00:00Z");
const evidence = {
  command: "npm  test",
  created_at: "2026-12-27T09:54:59.123456+00:00",
  kind: "test",
  scope: "full",
  status: "passed",
  exit_code: 0,
};
const label = (result: Parameters<typeof checkSummary>[0]) => checkSummary(result, now).label;

describe("the last check of a project", () => {
  it("is clean only when all of it passed after the last change", () => {
    expect(checkSummary({ status: "passed", evidence }, now)).toEqual({
      tone: "good",
      label: "Passed",
      detail: "npm test · 5 minutes ago",
    });
    for (const result of [
      { status: "passed", evidence: { ...evidence, scope: "targeted" } },
      { status: "passed", evidence: { ...evidence, scope: null } },
      { status: "passed", evidence: null },
      { status: "passed", evidence: { ...evidence, kind: "format" } },
      { status: "passed", evidence: { ...evidence, kind: undefined } },
      { status: "stale", evidence, changed_paths: ["a.ts"] },
      { status: "unverified", evidence: null, changed_paths: [] },
      { status: "unverified", evidence: null, changed_paths: ["a.ts", "b.ts"] },
      { status: "failed", evidence: { ...evidence, status: "failed", exit_code: 1 } },
      { status: "disabled" },
      { status: "not_applicable" },
      { status: "unknown" },
      { status: "" },
      null,
    ])
      expect(checkSummary(result, now).tone).not.toBe("good");
  });

  it("says what is missing", () => {
    expect(label({ status: "passed", evidence: { ...evidence, scope: "targeted" } })).toBe(
      "Passed, but only for a part of the project",
    );
    expect(label({ status: "passed", evidence: { ...evidence, kind: "format" } })).toBe(
      "Passed, but it was only the formatter",
    );
    expect(label({ status: "passed", evidence: { ...evidence, kind: "constructor" } })).toBe(
      "Passed, but it was only a check that is not the tests",
    );
    expect(label({ status: "failed", evidence: { ...evidence, exit_code: 2 } })).toBe(
      "Failed, exit code 2",
    );
    expect(label({ status: "stale", evidence, changed_paths: ["a.ts"] })).toBe(
      "Out of date. It passed before 1 file changed",
    );
    expect(label({ status: "stale", evidence: { status: "failed" }, changed_paths: [] })).toBe(
      "Out of date. It failed before the last change",
    );
    expect(label({ status: "unverified", changed_paths: ["a.ts", "b.ts"] })).toBe(
      "None since 2 files changed",
    );
    expect(label({ status: "unverified", changed_paths: [] })).toBe("None in this chat");
    expect(label(null)).toMatch(/^Unknown/);
    expect(label({ status: "surprise" })).toMatch(/^Unknown/);
  });

  it("reads a result of another shape", () => {
    expect(checkSummary({ status: "passed", evidence: { created_at: "soon" } }, now)).toEqual({
      tone: "none",
      label: "Passed, but only for a part of the project",
      detail: "",
    });
  });
});
