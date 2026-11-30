import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("Android entry points guard native trees and forward safe device options", (t) => {
  const root = mkdtempSync(join(tmpdir(), "hermes-prebuild-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  const tool = join(root, "tools", "android");
  const config = join(app, "node_modules", "@expo", "config-plugins");
  const expo = join(app, "node_modules", "expo", "bin");
  mkdirSync(tool, { recursive: true });
  mkdirSync(config, { recursive: true });
  mkdirSync(expo, { recursive: true });
  writeFileSync(join(app, "package.json"), "{}");
  copyFileSync(new URL("prebuild.mjs", import.meta.url), join(tool, "prebuild.mjs"));
  writeFileSync(
    join(config, "index.js"),
    `const fs = require("node:fs"); const path = require("node:path"); const check = async root => { if (!fs.existsSync(path.join(root, "android", "valid"))) throw Error("invalid"); }; module.exports = { AndroidConfig: { Paths: { getAppBuildGradleAsync: check, getProjectBuildGradleAsync: check, getAndroidManifestAsync: async root => path.join(root, "android", "manifest"), getMainApplicationAsync: check }, Manifest: { readAndroidManifestAsync: file => fs.promises.readFile(file) } } };`,
  );
  writeFileSync(
    join(expo, "cli.js"),
    'if (Object.keys(process.env).some(name => name.toUpperCase() === "HERMES_PREVIEW_KEYSTORE")) process.exit(9); require("node:fs").writeFileSync("called.json", JSON.stringify(process.argv.slice(2)))',
  );
  const run = (...args) =>
    spawnSync(process.execPath, [join(tool, "prebuild.mjs"), ...args], {
      cwd: app,
      encoding: "utf8",
      env: { ...process.env, Hermes_Preview_Keystore: "ambient-fixture" },
    });
  assert.equal(run("prebuild").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(app, "called.json"), "utf8")), [
    "prebuild",
    "--platform",
    "android",
    "--no-install",
    "--no-clean",
  ]);
  rmSync(join(app, "called.json"));
  mkdirSync(join(app, "android"));
  writeFileSync(join(app, "android", "sentinel"), "retained");
  assert.equal(run("android").status, 1);
  assert.equal(existsSync(join(app, "called.json")), false);
  assert.equal(readFileSync(join(app, "android", "sentinel"), "utf8"), "retained");
  writeFileSync(join(app, "android", "valid"), "");
  assert.equal(run("prebuild").status, 1);
  assert.equal(existsSync(join(app, "called.json")), false);
  writeFileSync(join(app, "android", "manifest"), "fixture manifest");
  for (const args of [["--device"], ["-d", "Pixel"], ["--device=Pixel"], ["--variant", "debug"]]) {
    assert.equal(run("android", ...args).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(app, "called.json"), "utf8")), [
      "run:android",
      ...args,
    ]);
  }
  rmSync(join(app, "called.json"));
  assert.equal(run("prebuild", "--clean").status, 1);
  assert.equal(run("android", "other-project").status, 1);
  assert.equal(run("android", "-d", "Pixel", "other-project").status, 1);
  assert.equal(existsSync(join(app, "called.json")), false);
});
