import type { VerificationStatusInfo } from "@hermes-mobile/protocol";
import { age, counted, shortened } from "./chatRow";

/** What Hermes knows of the last tests or other checks in the project of a chat. It runs none for this. */
export type CheckResult = Partial<VerificationStatusInfo> & { status: string };

export interface CheckSummary {
  /** Only "good" is a clean check. Missing or partial evidence never is. */
  tone: "good" | "bad" | "old" | "none";
  label: string;
  /** The command, and when it ran. */
  detail: string;
}

const PASSED = ["passed", "verified", "ok"];
const FAILED = ["failed", "error"];
/** What Hermes calls a run that tests nothing. It forgets the edits and failures from before that. */
const PARTS: Record<string, string> = {
  lint: "the linter",
  typecheck: "the type check",
  build: "the build",
  format: "the formatter",
};

const none = (label: string): CheckSummary => ({ tone: "none", label, detail: "" });
export const CHECK_FAILED = none("Unknown. Hermes did not answer the app");

/** Null is a chat whose folder is not known. */
export function checkSummary(result: CheckResult | null, now = Date.now()): CheckSummary {
  if (!result) return none("Unknown, because Hermes did not say which folder this chat uses");
  const { evidence } = result;
  const word = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
  const status = word(result.status);
  const changed = result.changed_paths?.length ?? 0;
  const files = counted(changed, "file");
  const exit = typeof evidence?.exit_code === "number" ? `, exit code ${evidence.exit_code}` : "";
  const detail = [
    shortened(evidence?.command || evidence?.canonical_command || "", 120),
    age(evidence?.created_at, now).said,
  ]
    .filter(Boolean)
    .join(" · ");

  if (PASSED.includes(status)) {
    if (evidence?.scope !== "full")
      return { tone: "none", label: "Passed, but only for a part of the project", detail };
    const kind = word(evidence.kind);
    if (kind === "test" || kind === "verify") return { tone: "good", label: "Passed", detail };
    const part = Object.hasOwn(PARTS, kind) ? PARTS[kind] : "a check that is not the tests";
    return { tone: "none", label: `Passed, but it was only ${part}`, detail };
  }
  if (FAILED.includes(status)) return { tone: "bad", label: `Failed${exit}`, detail };
  if (status === "stale") {
    const before = word(evidence?.status);
    const was = PASSED.includes(before) ? "passed" : FAILED.includes(before) ? "failed" : "ran";
    return {
      tone: "old",
      label: `Out of date. It ${was} before ${changed ? `${files} changed` : "the last change"}`,
      detail,
    };
  }
  if (status === "unverified")
    return changed
      ? { tone: "old", label: `None since ${files} changed`, detail }
      : none("None in this chat");
  if (status === "disabled") return none("Hermes is not set to keep the results of checks");
  if (status === "not_applicable")
    return none("None. The folder is not a project that Hermes knows how to check");
  return none("Unknown. Hermes could not say");
}
