import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Stamps app/src/autoloopBuild.json and bumps expo.android.versionCode in app/app.json
 * before building an autoloop Preview APK.
 */
export function stampBatch({ rootDir, batchId, experimentIds }) {
  if (!/^[a-z0-9._-]{1,48}$/i.test(batchId)) throw new Error("Invalid batchId");
  if (!Array.isArray(experimentIds) || experimentIds.length > 3) {
    throw new Error("experimentIds must be an array of at most 3 EXP-NNN IDs");
  }
  for (const id of experimentIds) {
    if (!/^EXP-\d{3,5}$/.test(id)) throw new Error(`Invalid experimentId: ${id}`);
  }

  const appJsonPath = resolve(rootDir, "app/app.json");
  const stampPath = resolve(rootDir, "app/src/autoloopBuild.json");
  const appJson = JSON.parse(readFileSync(appJsonPath, "utf8"));
  const nextCode = Number(appJson.expo.android.versionCode) + 1;
  appJson.expo.android.versionCode = nextCode;

  writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`, "utf8");
  writeFileSync(stampPath, `${JSON.stringify({ batchId, experimentIds }, null, 2)}\n`, "utf8");
  return { batchId, experimentIds, versionCode: nextCode };
}

if (process.argv[1]?.endsWith("stamp-batch.mjs")) {
  const batchId = process.argv[2];
  const experimentIds = (process.argv[3] ?? "").split(",").filter(Boolean);
  if (!batchId) throw new Error("Usage: node tools/autoloop/stamp-batch.mjs <batchId> <EXP-001,EXP-002>");
  console.log(JSON.stringify(stampBatch({ rootDir: process.cwd(), batchId, experimentIds }), null, 2));
}
