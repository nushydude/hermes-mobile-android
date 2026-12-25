import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT_PATH = fileURLToPath(new URL("./cleanup-generated.ps1", import.meta.url));
const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

function createFixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hermes-cleanup-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const repo = join(base, "repo");
  const outside = join(base, "outside");
  mkdirSync(repo, { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(
    join(repo, "package.json"),
    JSON.stringify({ name: "hermes-mobile-workspace" }, null, 2),
  );
  return { base, repo, outside };
}

function runCleanup(repoRoot, extraArgs = []) {
  const result = spawnSync(
    "pwsh",
    ["-NoProfile", "-File", SCRIPT_PATH, "-RepositoryRoot", repoRoot, ...extraArgs],
    {
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  if (result.error) throw result.error;
  return result;
}

function writeApk(filePath, content, mtimeSeconds) {
  writeFileSync(filePath, content);
  const ts = new Date(mtimeSeconds * 1000);
  utimesSync(filePath, ts, ts);
}

test("dry-run and -Apply keep aliases, nested APKs, highest semver+code APK, and reparse/dir guards", (t) => {
  const { repo, outside } = createFixture(t);
  const artifacts = join(repo, ".artifacts");
  const evidence = join(artifacts, "evidence");
  const coverage = join(repo, "coverage");
  mkdirSync(evidence, { recursive: true });
  mkdirSync(coverage, { recursive: true });
  writeFileSync(join(coverage, "summary.txt"), "coverage");

  // Unversioned aliases & arbitrary APK: must never be touched
  const previewAlias = join(artifacts, "hermes-mobile-preview.apk");
  const devAlias = join(artifacts, "hermes-mobile-development.apk");
  const arbitraryApk = join(artifacts, "custom-debug.apk");
  const extraSuffixApk = join(artifacts, "hermes-mobile-0.4.2-28-extra.apk");
  writeApk(previewAlias, "preview-alias", 1_700_000_100);
  writeApk(devAlias, "dev-alias", 1_700_000_100);
  writeApk(arbitraryApk, "arbitrary", 1_700_000_100);
  writeApk(extraSuffixApk, "extra-suffix", 1_700_000_100);

  // Nested evidence APKs: must never be touched (no -Recurse)
  const nestedOld = join(evidence, "old.apk");
  const nestedVersioned = join(evidence, "hermes-mobile-0.1.0-1.apk");
  writeApk(nestedOld, "nested-old", 1_700_000_001);
  writeApk(nestedVersioned, "nested-versioned", 1_700_000_001);

  // Versioned APKs where an OLDER version has a NEWER LastWriteTime
  const highestApk = join(artifacts, "hermes-mobile-0.4.2-28.apk");
  const supersededNewerMtime = join(artifacts, "hermes-mobile-0.4.0-26.apk");
  const supersededLowerCode = join(artifacts, "hermes-mobile-0.4.2-27.apk");
  writeApk(highestApk, "0.4.2-28", 1_700_000_010);
  writeApk(supersededNewerMtime, "0.4.0-26", 1_700_000_999);
  writeApk(supersededLowerCode, "0.4.2-27", 1_700_000_500);

  // Directory named like a versioned APK (dir guard)
  const apkNamedDir = join(artifacts, "hermes-mobile-0.1.0-1.apk");
  mkdirSync(apkNamedDir, { recursive: true });
  writeFileSync(join(apkNamedDir, "keep.txt"), "dir-guard");

  // Reparse point guards: junction in .artifacts and junction for dist cache dir
  const outsideArtifactTarget = join(outside, "artifact-target");
  const outsideDistTarget = join(outside, "dist-target");
  mkdirSync(outsideArtifactTarget, { recursive: true });
  mkdirSync(outsideDistTarget, { recursive: true });
  writeFileSync(join(outsideArtifactTarget, "keep-outside.txt"), "safe-artifact");
  writeFileSync(join(outsideDistTarget, "keep-dist.txt"), "safe-dist");

  const junctionApkName = join(artifacts, "hermes-mobile-0.2.0-2.apk");
  const junctionDist = join(repo, "dist");
  symlinkSync(outsideArtifactTarget, junctionApkName, LINK_TYPE);
  symlinkSync(outsideDistTarget, junctionDist, LINK_TYPE);

  // 1) Dry run (no -Apply): deletes nothing, targets only superseded versioned APKs & real cache dirs
  const dryRun = runCleanup(repo);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /Preview only/);
  assert.match(dryRun.stdout, /Keeping newest versioned APK:.*hermes-mobile-0\.4\.2-28\.apk/);
  assert.match(dryRun.stdout, /hermes-mobile-0\.4\.0-26\.apk/);
  assert.match(dryRun.stdout, /hermes-mobile-0\.4\.2-27\.apk/);
  assert.match(dryRun.stdout, /Skipping reparse point:/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*hermes-mobile-preview\.apk/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*hermes-mobile-development\.apk/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*custom-debug\.apk/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*hermes-mobile-0\.4\.2-28-extra\.apk/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*old\.apk/);
  assert.doesNotMatch(dryRun.stdout, /\[File\].*hermes-mobile-0\.1\.0-1\.apk/);

  for (const p of [
    previewAlias,
    devAlias,
    arbitraryApk,
    extraSuffixApk,
    nestedOld,
    nestedVersioned,
    highestApk,
    supersededNewerMtime,
    supersededLowerCode,
    join(apkNamedDir, "keep.txt"),
    join(coverage, "summary.txt"),
    join(outsideArtifactTarget, "keep-outside.txt"),
    join(outsideDistTarget, "keep-dist.txt"),
  ]) {
    assert.equal(existsSync(p), true, `Expected dry-run to preserve ${p}`);
  }

  // 2) Apply run: deletes ONLY superseded versioned APKs and real non-reparse cache dirs
  const applyRun = runCleanup(repo, ["-Apply"]);
  assert.equal(applyRun.status, 0, applyRun.stderr);

  // Superseded versioned APKs and real cache dir are removed
  assert.equal(existsSync(supersededNewerMtime), false);
  assert.equal(existsSync(supersededLowerCode), false);
  assert.equal(existsSync(coverage), false);

  // Retained APK, aliases, nested APKs, dir guard, and reparse targets are preserved
  assert.equal(existsSync(highestApk), true);
  assert.equal(readFileSync(highestApk, "utf8"), "0.4.2-28");
  assert.equal(existsSync(previewAlias), true);
  assert.equal(existsSync(devAlias), true);
  assert.equal(existsSync(arbitraryApk), true);
  assert.equal(existsSync(extraSuffixApk), true);
  assert.equal(existsSync(nestedOld), true);
  assert.equal(existsSync(nestedVersioned), true);
  assert.equal(readFileSync(join(apkNamedDir, "keep.txt"), "utf8"), "dir-guard");
  assert.equal(lstatSync(junctionApkName).isSymbolicLink(), true);
  assert.equal(lstatSync(junctionDist).isSymbolicLink(), true);
  assert.equal(readFileSync(join(outsideArtifactTarget, "keep-outside.txt"), "utf8"), "safe-artifact");
  assert.equal(readFileSync(join(outsideDistTarget, "keep-dist.txt"), "utf8"), "safe-dist");
});

test("removes native build output of the app, its modules and installed packages, and nothing else in them", (t) => {
  const { repo, outside } = createFixture(t);
  const put = (...parts) => {
    const file = join(repo, ...parts);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "x");
    return file;
  };
  const removed = [
    put("app", "android", "app", ".cxx", "Debug", "ninja.o"),
    put("app", "android", ".kotlin", "sessions", "one.salive"),
    put("app", "modules", "hermes-sharing", "android", "build", "tmp", "a.class"),
    put("node_modules", "expo-modules-core", "android", "build", "intermediates", "a.so"),
    put("node_modules", "expo-modules-core", "android", ".cxx", "Debug", "ninja.o"),
    put("node_modules", "@scope", "library", "android", "build", "tmp", "a.class"),
  ];
  const kept = [
    put("app", "modules", "hermes-sharing", "android", "build.gradle"),
    put("app", "modules", "hermes-sharing", "android", "src", "main", "Sharing.kt"),
    put("node_modules", "expo-modules-core", "android", "build.gradle"),
    put("node_modules", "expo-modules-core", "build", "index.js"),
    put("node_modules", "@scope", "library", "android", "build.gradle.kts"),
    // Not a Gradle project, so its "build" folder is part of the package.
    put("node_modules", "plain", "android", "build", "shipped.aar"),
  ];
  const linked = join(outside, "linked", "android", "build", "keep.txt");
  mkdirSync(join(linked, ".."), { recursive: true });
  writeFileSync(join(outside, "linked", "android", "build.gradle"), "x");
  writeFileSync(linked, "x");
  symlinkSync(join(outside, "linked"), join(repo, "node_modules", "@scope", "linked"), LINK_TYPE);

  const preview = runCleanup(repo);
  assert.equal(preview.status, 0, preview.stderr);
  for (const file of [...removed, ...kept, linked]) assert.equal(existsSync(file), true, file);

  const apply = runCleanup(repo, ["-Apply"]);
  assert.equal(apply.status, 0, apply.stderr);
  for (const file of removed) assert.equal(existsSync(file), false, file);
  for (const file of [...kept, linked]) assert.equal(existsSync(file), true, file);
});

test("retains highest numeric semver tuple (0.10.0-1 > 0.4.2-28) regardless of LastWriteTime", (t) => {
  const { repo } = createFixture(t);
  const artifacts = join(repo, ".artifacts");
  mkdirSync(artifacts, { recursive: true });

  const lowerSemverNewerTime = join(artifacts, "hermes-mobile-0.4.2-28.apk");
  const higherSemverOlderTime = join(artifacts, "hermes-mobile-0.10.0-1.apk");
  writeApk(lowerSemverNewerTime, "0.4.2-28", 1_700_005_000);
  writeApk(higherSemverOlderTime, "0.10.0-1", 1_700_000_001);

  const result = runCleanup(repo, ["-Apply"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(higherSemverOlderTime), true);
  assert.equal(existsSync(lowerSemverNewerTime), false);
});

test("skips .artifacts when .artifacts itself is a reparse point", (t) => {
  const { repo, outside } = createFixture(t);
  const externalArtifacts = join(outside, "artifacts");
  mkdirSync(externalArtifacts, { recursive: true });
  const a1 = join(externalArtifacts, "hermes-mobile-0.1.0-1.apk");
  const a2 = join(externalArtifacts, "hermes-mobile-0.2.0-2.apk");
  writeApk(a1, "one", 1_700_000_001);
  writeApk(a2, "two", 1_700_000_002);

  symlinkSync(externalArtifacts, join(repo, ".artifacts"), LINK_TYPE);

  const result = runCleanup(repo, ["-Apply"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Skipping reparse point:/);
  assert.equal(existsSync(a1), true);
  assert.equal(existsSync(a2), true);
});

test("rejects RepositoryRoot that is not hermes-mobile-workspace", (t) => {
  const { outside } = createFixture(t);
  writeFileSync(join(outside, "package.json"), JSON.stringify({ name: "other-pkg" }));
  const result = runCleanup(outside);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /hermes-mobile-workspace/);
});
