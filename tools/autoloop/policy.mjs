import { execFileSync } from "node:child_process";

/**
 * Programmatic sandbox guardrail checker for the Hermes Mobile autoloop (ADR 0017).
 * Rejects any diff touching telemetry/evaluator code, security/auth/app-lock/approval safety,
 * native Kotlin/plugins/signing/build tools, vendored protocol, or destructive screen deletions.
 */

export const FORBIDDEN_EXACT_OR_PREFIX = [
  "app/modules/",
  "app/plugins/",
  "tools/android/",
  "tools/autoloop/",
  "packages/hermes-protocol/src/vendor/",
  "app/src/state/mobileTelemetry.ts",
  "app/src/state/conversationDiagnostics.ts",
  "app/src/components/FrictionReportSheet.tsx",
  "app/src/components/AppLockCover.tsx",
  "app/src/components/appLock",
  "app/src/components/SecureRequestModal.tsx",
  "app/src/components/secureRequest.ts",
  "app/src/components/ApprovalContext.tsx",
  "app/src/components/approvalRisk.ts",
  "app/src/components/approvalChange.ts",
  "app/src/components/approvalFacts.ts",
  "app/src/components/EraseGatewaySheet.tsx",
  "app/src/gatewayErasure.ts",
  "app/src/secureDelete.ts",
  "app/src/components/placeVisitsNative",
  "app/src/components/PlaceVisitsSettings.tsx",
  "app/src/notifications.ts",
  "app/src/ntfyClient.ts",
  "app/src/screens/SetupScreen.tsx",
  "AGENTS.md",
  "SECURITY.md",
];

export const ALLOWED_CONFIG_FILES = new Set(["app/src/autoloopBuild.json", "app/app.json"]);

/** Evaluates a list of { status, path } git diff entries. Returns { ok, violations }. */
export function checkChangedFiles(entries, options = {}) {
  const violations = [];
  for (const entry of entries) {
    const normalized = String(entry.path ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
    const status = String(entry.status ?? "M").toUpperCase();

    if (status === "D" && /^app\/src\/(screens|components)\/.*\.tsx$/.test(normalized)) {
      violations.push({
        path: normalized,
        reason: "destructive_ui_deletion_proposal_only",
      });
      continue;
    }

    const forbidden = FORBIDDEN_EXACT_OR_PREFIX.find((rule) =>
      rule.endsWith("/") ? normalized.startsWith(rule) : normalized === rule || normalized.startsWith(rule),
    );
    if (forbidden) {
      violations.push({ path: normalized, reason: `forbidden_path:${forbidden}` });
      continue;
    }

    if (normalized === "app/app.json" && options.allowVersionCodeBump !== true) {
      violations.push({ path: normalized, reason: "app_json_locked_outside_versionCode_bump" });
    }
  }
  return { ok: violations.length === 0, violations };
}

/** Validates that a diff on app/app.json only modifies versionCode. */
export function isAppJsonVersionCodeOnly(diffText) {
  const changed = diffText
    .split(/\r?\n/)
    .filter((line) => (line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---"));
  if (changed.length === 0) return true;
  return changed.every((line) => /^\s*[+-]\s*"versionCode"\s*:\s*\d+,?\s*$/.test(line));
}

function runDirect() {
  const base = process.argv[2] ?? "HEAD~1";
  const target = process.argv[3] ?? "HEAD";
  const out = execFileSync("git", ["diff", "--name-status", base, target], { encoding: "utf8" });
  const entries = out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [status, ...rest] = line.split("\t");
      return { status: status.slice(0, 1), path: rest[rest.length - 1] ?? "" };
    });

  let allowVersionCodeBump = false;
  if (entries.some((e) => e.path.replace(/\\/g, "/") === "app/app.json")) {
    const appDiff = execFileSync("git", ["diff", base, target, "--", "app/app.json"], { encoding: "utf8" });
    allowVersionCodeBump = isAppJsonVersionCodeOnly(appDiff);
  }

  const result = checkChangedFiles(entries, { allowVersionCodeBump });
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("policy.mjs")) {
  runDirect();
}
