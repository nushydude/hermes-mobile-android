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
import { dirname, join } from "node:path";
import { test } from "node:test";

/** A workspace whose stand-in Expo generates the files that app/native.json lists. */
function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), "hermes-prebuild-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  const write = (file, text) => {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), text);
  };
  const read = (file) => readFileSync(join(app, file), "utf8");
  write("package.json", "{}");
  mkdirSync(join(root, "tools", "android"), { recursive: true });
  const script = join(root, "tools", "android", "prebuild.mjs");
  copyFileSync(new URL("prebuild.mjs", import.meta.url), script);
  write(
    "node_modules/@expo/config-plugins/index.js",
    `const fs = require("node:fs"); const path = require("node:path"); const check = async root => { if (!fs.existsSync(path.join(root, "android", "valid"))) throw Error("invalid"); }; module.exports = { AndroidConfig: { Paths: { getAppBuildGradleAsync: check, getProjectBuildGradleAsync: check, getAndroidManifestAsync: async root => path.join(root, "android", "manifest"), getMainApplicationAsync: check }, Manifest: { readAndroidManifestAsync: file => fs.promises.readFile(file) } } };`,
  );
  write(
    "node_modules/expo/bin/cli.js",
    `if (Object.keys(process.env).some((name) => name.toUpperCase() === "HERMES_PREVIEW_KEYSTORE")) process.exit(9);
const fs = require("node:fs"), path = require("node:path");
fs.appendFileSync(${JSON.stringify(join(root, "calls"))}, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.argv[2] === "prebuild") {
  const native = JSON.parse(fs.readFileSync("native.json", "utf8"));
  for (const [file, text] of Object.entries(native)) {
    fs.mkdirSync(path.dirname(path.join("android", file)), { recursive: true });
    fs.writeFileSync(path.join("android", file), text);
  }
  if (native.fail) process.exit(3);
}`,
  );
  const generates = (files) =>
    write("native.json", JSON.stringify({ valid: "", manifest: "manifest", ...files }));
  generates({ "app/build.gradle": "new", "app/debug.keystore": "template key" });
  const run = (...args) => {
    rmSync(join(root, "calls"), { force: true });
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: app,
      encoding: "utf8",
      env: { ...process.env, Hermes_Preview_Keystore: "ambient-fixture" },
    });
    assert.equal(existsSync(join(app, ".expo", "native-project")), false);
    assert.doesNotMatch(result.stderr, /^ +at /m);
    const calls = existsSync(join(root, "calls"))
      ? readFileSync(join(root, "calls"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
    return { status: result.status, error: result.stderr.replaceAll("\r\n", "\n"), calls };
  };
  return { app, generates, read, run, write };
}
const PREBUILD = ["prebuild", "--platform", "android", "--no-install", "--no-clean"];

test("generates a missing project, and builds nothing from a malformed one", (t) => {
  const { app, read, run, write } = workspace(t);
  assert.equal(run("check").status, 1);
  assert.equal(existsSync(join(app, "android")), false);
  const { status, calls } = run("prebuild");
  assert.equal(status, 0);
  assert.deepEqual(calls, [PREBUILD]);
  assert.equal(read("android/app/build.gradle"), "new");
  assert.equal(read("android/app/debug.keystore"), "template key");

  rmSync(join(app, "android"), { recursive: true });
  write("android/sentinel", "retained");
  for (const action of ["prebuild", "check", "android"])
    assert.deepEqual([run(action).status, run(action).calls], [1, []]);
  assert.equal(read("android/sentinel"), "retained");
});

test("replaces what is out of date, and keeps keys, local settings and build output", (t) => {
  const { app, generates, read, run, write } = workspace(t);
  assert.equal(run("prebuild").status, 0);
  assert.equal(run("check").status, 0);
  const kept = {
    "android/app/debug.keystore": "owner key",
    "android/app/upload.jks": "other key",
    "android/local.properties": "sdk",
    "android/app/build/outputs/app.apk": "apk",
    "android/.gradle/cache": "cache",
    "android/app/.cxx/object": "object",
    "android/hs_err_pid44804.log": "crash",
    "android/replay_pid44804.log": "crash",
  };
  for (const [file, text] of Object.entries(kept)) write(file, text);
  assert.equal(run("check").status, 0);

  // The configuration changes: one file differs and one is new.
  generates({ "app/build.gradle": "newer", "app/src/new.xml": "added", "app/debug.keystore": "k" });
  const stale = run("check");
  assert.equal(stale.status, 1);
  assert.match(stale.error, /does not match the current configuration/);
  assert.match(stale.error, /app\/build\.gradle\napp\/src\/new\.xml/);
  assert.equal(read("android/app/build.gradle"), "new");
  assert.equal(run("prebuild").status, 0);
  assert.equal(read("android/app/build.gradle"), "newer");
  assert.equal(read("android/app/src/new.xml"), "added");
  assert.equal(run("check").status, 0);
  for (const [file, text] of Object.entries(kept)) assert.equal(read(file), text);

  // A project without a key cannot be built, so a missing one is copied.
  rmSync(join(app, "android/app/debug.keystore"));
  assert.equal(run("check").status, 1);
  assert.equal(run("prebuild").status, 0);
  assert.equal(read("android/app/debug.keystore"), "k");

  // Names that are local elsewhere do not hide a file that ends up in the APK.
  for (const file of [
    "app/src/main/java/build/X.kt",
    "app/src/main/res/raw.keystore",
    "app/src/main/assets/hs_err_pid1.log",
  ]) {
    write("android/" + file, "");
    assert.match(run("check").error, new RegExp(file.replaceAll(".", "\\.")));
    rmSync(join(app, "android", file));
  }

  // A file that is no longer generated could still reach the APK. Only the owner can delete it.
  generates({ "app/build.gradle": "last" });
  for (const action of ["check", "prebuild", "android"]) {
    const { status, error, calls } = run(action);
    assert.equal(status, 1);
    assert.match(error, /does not generate[^]*app\/src\/new\.xml/);
    assert.deepEqual(calls, [PREBUILD]);
  }
  assert.equal(read("android/app/build.gradle"), "newer");
  rmSync(join(app, "android/app/src/new.xml"));
  assert.equal(run("prebuild").status, 0);
  assert.equal(read("android/app/build.gradle"), "last");
});

test("runs one at a time, and recovers from a run that was stopped", (t) => {
  const { app, read, run, write } = workspace(t);
  write(".expo/native-project.lock", String(process.pid));
  const { status, error, calls } = run("prebuild");
  assert.deepEqual([status, calls], [1, []]);
  assert.match(
    error,
    new RegExp(`Another Android prebuild is running \\(process ${process.pid}\\)`),
  );
  assert.equal(read(".expo/native-project.lock"), String(process.pid));
  const stopped = spawnSync(process.execPath, ["-e", ""]).pid;
  write(".expo/native-project.lock", String(stopped));
  write(".expo/native-project/leftover", "");
  assert.equal(run("prebuild").status, 0);
  assert.equal(existsSync(join(app, ".expo/native-project.lock")), false);
});

test("changes nothing when Expo fails", (t) => {
  const { generates, read, run } = workspace(t);
  assert.equal(run("prebuild").status, 0);
  generates({ "app/build.gradle": "half", fail: "yes" });
  for (const action of ["prebuild", "check", "android"]) {
    const { status, error, calls } = run(action);
    assert.equal(status, 1);
    assert.match(error, /could not generate/);
    assert.deepEqual(calls, [PREBUILD]);
  }
  assert.equal(read("android/app/build.gradle"), "new");
});

test("updates the project before a development run and forwards safe device options", (t) => {
  const { generates, read, run } = workspace(t);
  for (const args of [["--device"], ["-d", "Pixel"], ["--device=Pixel"], ["--variant", "debug"]]) {
    generates({ "app/build.gradle": args.join() });
    const { status, calls } = run("android", ...args);
    assert.equal(status, 0);
    assert.deepEqual(calls, [PREBUILD, ["run:android", ...args]]);
    assert.equal(read("android/app/build.gradle"), args.join());
  }
  for (const args of [
    ["prebuild", "--clean"],
    ["android", "other-project"],
    ["android", "-d", "Pixel", "other-project"],
  ])
    assert.deepEqual([run(...args).status, run(...args).calls], [1, []]);
});
