import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { stampBatch } from "./stamp-batch.mjs";

describe("stampBatch", () => {
  it("bumps versionCode and writes autoloopBuild.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-stamp-"));
    try {
      mkdirSync(join(dir, "app/src"), { recursive: true });
      writeFileSync(join(dir, "app/app.json"), JSON.stringify({ expo: { android: { versionCode: 30 } } }));
      const out = stampBatch({ rootDir: dir, batchId: "batch-1", experimentIds: ["EXP-001", "EXP-002"] });
      assert.equal(out.versionCode, 31);
      const appJson = JSON.parse(readFileSync(join(dir, "app/app.json"), "utf8"));
      assert.equal(appJson.expo.android.versionCode, 31);
      const stamp = JSON.parse(readFileSync(join(dir, "app/src/autoloopBuild.json"), "utf8"));
      assert.deepEqual(stamp, { batchId: "batch-1", experimentIds: ["EXP-001", "EXP-002"] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
