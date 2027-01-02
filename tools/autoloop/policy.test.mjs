import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkChangedFiles, isAppJsonVersionCodeOnly } from "./policy.mjs";

describe("autoloop policy", () => {
  it("allows normal UI/UX/state edits", () => {
    const res = checkChangedFiles([
      { status: "M", path: "app/src/screens/ChatScreen.tsx" },
      { status: "M", path: "app/src/components/ChatTools.tsx" },
      { status: "M", path: "app/src/autoloopBuild.json" },
    ]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.violations, []);
  });

  it("blocks forbidden security, native, vendor, and telemetry/evaluator paths", () => {
    const res = checkChangedFiles([
      { status: "M", path: "app/src/state/mobileTelemetry.ts" },
      { status: "M", path: "tools/autoloop/evaluate.mjs" },
      { status: "M", path: "app/modules/hermes-place-visits/android/foo.kt" },
      { status: "M", path: "packages/hermes-protocol/src/vendor/types.ts" },
      { status: "M", path: "app/src/components/AppLockCover.tsx" },
    ]);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 5);
  });

  it("blocks destructive screen/component deletions", () => {
    const res = checkChangedFiles([{ status: "D", path: "app/src/components/BriefingSheet.tsx" }]);
    assert.equal(res.ok, false);
    assert.equal(res.violations[0].reason, "destructive_ui_deletion_proposal_only");
  });

  it("allows app.json only when strictly changing versionCode", () => {
    assert.equal(
      isAppJsonVersionCodeOnly(`--- a/app/app.json\n+++ b/app/app.json\n-      "versionCode": 30,\n+      "versionCode": 31,\n`),
      true,
    );
    assert.equal(
      isAppJsonVersionCodeOnly(`--- a/app/app.json\n+++ b/app/app.json\n-      "name": "Hermes",\n+      "name": "Other",\n`),
      false,
    );
    assert.equal(
      checkChangedFiles([{ status: "M", path: "app/app.json" }], { allowVersionCodeBump: true }).ok,
      true,
    );
    assert.equal(
      checkChangedFiles([{ status: "M", path: "app/app.json" }], { allowVersionCodeBump: false }).ok,
      false,
    );
  });
});
