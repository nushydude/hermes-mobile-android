import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { contractDrift, provenanceMismatches, syncContract } from "./sync-contract.mjs";

const vendored = fileURLToPath(new URL("../packages/hermes-protocol/src/vendor", import.meta.url));
const names = Object.keys(JSON.parse(readFileSync(join(vendored, "provenance.json"), "utf8")).sha256);

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "hermes-sync-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "hermes-agent");
  const target = join(base, "package");
  const vendor = join(target, "src", "vendor");
  mkdirSync(join(home, "apps", "shared", "src"), { recursive: true });
  mkdirSync(vendor, { recursive: true });
  const upstream = (name) =>
    name === "LICENSE" ? join(home, name) : join(home, "apps", "shared", "src", name);
  for (const name of names) {
    writeFileSync(upstream(name), `new ${name}`);
    writeFileSync(name === "LICENSE" ? join(target, "LICENSE.hermes") : join(vendor, name), "old");
  }
  writeFileSync(join(vendor, "local.ts"), "ours");
  const git = (...args) =>
    execFileSync(
      "git",
      ["-C", home, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
      { encoding: "utf8" },
    ).trim();
  /** All files under the package, so leftovers show too. */
  const snapshot = () =>
    Object.fromEntries(
      readdirSync(target, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
        .map((file) => [file.slice(target.length + 1), readFileSync(file, "utf8")]),
    );
  const commit = () => JSON.parse(readFileSync(join(vendor, "provenance.json"), "utf8")).commit;
  return { home, target, vendor, upstream, git, snapshot, commit };
}

test("replaces the files, keeps local ones and records the upstream commit", async (t) => {
  const { home, target, vendor, upstream, git, snapshot, commit } = fixture(t);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "one");
  assert.equal((await contractDrift(home, target)).length, names.length);

  assert.equal(await syncContract(home, target), git("rev-parse", "HEAD"));
  assert.equal(commit(), git("rev-parse", "HEAD"));
  assert.deepEqual(await contractDrift(home, target), []);
  assert.deepEqual(await provenanceMismatches(target), []);
  assert.equal(readFileSync(join(vendor, "local.ts"), "utf8"), "ours");
  assert.equal(Object.keys(snapshot()).length, names.length + 2);

  // Git calls this checkout unchanged, but the commit has other line endings.
  writeFileSync(upstream("gateway-text.ts"), "one\ntwo\n");
  git("commit", "-q", "-a", "-m", "two");
  git("config", "core.autocrlf", "true");
  rmSync(upstream("gateway-text.ts"));
  git("checkout", "--", ".");
  assert.equal(readFileSync(upstream("gateway-text.ts"), "utf8"), "one\r\ntwo\r\n");
  assert.equal(git("status", "--porcelain"), "");
  assert.equal(await syncContract(home, target), null);

  // A commit that does not have these files is not named.
  writeFileSync(upstream("gateway-text.ts"), "edited");
  assert.equal(await syncContract(home, target), null);
  assert.equal(commit(), null);
  assert.deepEqual(await provenanceMismatches(target), []);
  writeFileSync(join(vendor, "gateway-text.ts"), "edited here");
  assert.deepEqual(await provenanceMismatches(target), ["gateway-text.ts"]);
});

test("changes nothing when an upstream file is missing", async (t) => {
  const { home, target, upstream, snapshot, commit } = fixture(t);
  const before = snapshot();
  rmSync(upstream("json-rpc-gateway.ts"));
  await assert.rejects(syncContract(home, target), /ENOENT/);
  assert.deepEqual(snapshot(), before);

  // Without Git the files can still be copied.
  writeFileSync(upstream("json-rpc-gateway.ts"), "new");
  assert.equal(await syncContract(home, target), null);
  assert.equal(commit(), null);
});

test("puts the old files back when a step fails, and repairs a run that was stopped", async (t) => {
  for (const working of [0, 1, 2]) {
    const { home, target, upstream, snapshot } = fixture(t);
    const before = snapshot();
    let steps = 0;
    const failOnce = (from, to) => {
      if (steps++ === working) throw new Error("in use");
      renameSync(from, to);
    };
    await assert.rejects(syncContract(home, target, failOnce), /in use/);
    assert.deepEqual(snapshot(), before);

    steps = 0;
    const stop = (from, to) => {
      if (steps++ >= working) throw new Error("stopped");
      renameSync(from, to);
    };
    await assert.rejects(syncContract(home, target, stop), /stopped/);
    // Also when the next run cannot read the upstream, the files belong together again.
    rmSync(upstream("gateway-text.ts"));
    await assert.rejects(syncContract(home, target), /ENOENT/);
    if (working === 2) assert.deepEqual(await provenanceMismatches(target), []);
    else assert.deepEqual(snapshot(), before);
    writeFileSync(upstream("gateway-text.ts"), "new gateway-text.ts");
    await syncContract(home, target);
    assert.deepEqual(await contractDrift(home, target), []);
    assert.deepEqual(await provenanceMismatches(target), []);
    // All upstream files, the local file and provenance.json, and no leftovers.
    assert.equal(Object.keys(snapshot()).length, names.length + 2);
  }
});
