import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const command = fileURLToPath(new URL("close-worktree.mjs", import.meta.url));

function fixture(t) {
  const temporary = realpathSync(tmpdir());
  const root = realpathSync(mkdtempSync(join(temporary, "hermes-worktree-")));
  assert.equal(dirname(root), temporary);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const main = join(root, "main");
  const worktree = join(root, "feature checkout");
  mkdirSync(main);
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(main, "init", "-b", "main");
  git(main, "config", "user.name", "Fixture");
  git(main, "config", "user.email", "fixture@example.invalid");
  git(main, "config", "core.autocrlf", "false");
  writeFileSync(join(main, ".gitignore"), "node_modules/\n.artifacts/\n");
  mkdirSync(join(main, "app"));
  writeFileSync(join(main, "app", "fixture"), "tracked workspace");
  git(main, "add", ".");
  git(main, "commit", "-m", "base");
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(main, "worktree", "add", "-b", "feature", worktree);
  writeFileSync(join(worktree, "change"), "feature");
  git(worktree, "add", "change");
  git(worktree, "commit", "-m", "feature");
  return { git, main, worktree };
}

function close(cwd, path) {
  const result = spawnSync(process.execPath, [command, path], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

test("removes a merged worktree with long dependency paths and npm workspace links", (t) => {
  const { git, main, worktree } = fixture(t);
  git(main, "merge", "--ff-only", "feature");
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(main, "config", "core.longpaths", "false");
  const dependency = join(worktree, "node_modules", ...Array(4).fill("dependency-".repeat(6)));
  mkdirSync(dependency, { recursive: true });
  writeFileSync(join(dependency, "generated"), "fixture");
  const scope = join(worktree, "node_modules", "@hermes-mobile");
  mkdirSync(scope);
  symlinkSync(join(worktree, "app"), join(scope, "app"), "junction");
  symlinkSync(join(main, "app"), join(scope, "other"), "junction");
  const path =
    process.platform === "win32"
      ? worktree.replace(/^[A-Z]:/i, (drive) => drive.toLowerCase())
      : worktree;
  const result = close(main, path);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(worktree), false);
  assert.equal(existsSync(join(main, "app", "fixture")), true);
  assert.doesNotMatch(git(main, "worktree", "list", "--porcelain"), /feature checkout/);
});

test("accepts a squash with identical changes under a different commit", (t) => {
  const { git, main, worktree } = fixture(t);
  git(main, "merge", "--squash", "feature");
  git(main, "commit", "-m", "squashed feature");
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  const result = close(main, worktree);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(worktree), false);
});

test("keeps unmerged checkouts and merged checkouts with local evidence", (t) => {
  const { git, main, worktree } = fixture(t);
  const unmerged = close(main, worktree);
  assert.equal(unmerged.status, 1);
  assert.match(unmerged.stderr, /origin\/main or the branch on origin contains/);
  git(main, "merge", "--ff-only", "feature");
  git(main, "update-ref", "refs/remotes/origin/main", "HEAD");
  mkdirSync(join(worktree, ".artifacts"));
  writeFileSync(join(worktree, ".artifacts", "evidence"), "keep");
  const dirty = close(main, worktree);
  assert.equal(dirty.status, 1);
  assert.match(dirty.stderr, /local changes or files to retain/);
  assert.equal(existsSync(join(worktree, ".artifacts", "evidence")), true);
});

test("refuses the primary checkout and the checkout executing closeout", (t) => {
  const { main, worktree } = fixture(t);
  assert.match(close(worktree, main).stderr, /registered linked worktree/);
  assert.match(close(worktree, worktree).stderr, /different checkout/);
  assert.equal(existsSync(main), true);
  assert.equal(existsSync(worktree), true);
});

function withOrigin(t) {
  const fixed = fixture(t);
  const origin = join(dirname(fixed.main), "origin.git");
  execFileSync("git", ["init", "--bare", "-b", "main", origin], { stdio: "ignore" });
  fixed.git(fixed.main, "remote", "add", "origin", origin);
  fixed.git(fixed.main, "push", "origin", "main");
  return { ...fixed, origin };
}

function list(cwd) {
  const result = spawnSync(process.execPath, [command, "--list"], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

test("closes an unmerged release worktree once origin holds its branch", (t) => {
  const { git, main, worktree } = withOrigin(t);
  git(worktree, "push", "-u", "origin", "feature");
  const result = close(main, worktree);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(worktree), false);
  assert.equal(git(main, "rev-parse", "--verify", "feature").length > 0, true);
});

test("keeps a pushed worktree with later local commits", (t) => {
  const { git, main, worktree } = withOrigin(t);
  git(worktree, "push", "-u", "origin", "feature");
  writeFileSync(join(worktree, "later"), "not pushed");
  git(worktree, "add", "later");
  git(worktree, "commit", "-m", "later");
  const result = close(main, worktree);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /branch on origin contains/);
  assert.equal(existsSync(worktree), true);
});

test("does not trust a remote-tracking ref for a branch deleted from origin", (t) => {
  const { git, main, worktree } = withOrigin(t);
  git(worktree, "push", "-u", "origin", "feature");
  git(main, "push", "origin", "--delete", "feature");
  git(main, "update-ref", "refs/remotes/origin/feature", "feature");
  const result = close(main, worktree);
  assert.equal(result.status, 1);
  assert.equal(existsSync(worktree), true);
});

test("lists each linked worktree with its closeout state", (t) => {
  const { git, main, worktree } = withOrigin(t);
  const other = join(dirname(main), "pushed checkout");
  git(main, "worktree", "add", "-b", "pushed", other);
  writeFileSync(join(other, "pushed"), "pushed");
  git(other, "add", "pushed");
  git(other, "commit", "-m", "pushed");
  git(other, "push", "-u", "origin", "pushed");
  const gone = join(dirname(main), "gone checkout");
  git(main, "worktree", "add", "-b", "gone", gone);
  rmSync(gone, { recursive: true, force: true });

  const result = list(main);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /feature checkout \[feature\]\n {2}unpublished commits\. Keep/);
  assert.match(result.stdout, /pushed checkout \[pushed\]\n {2}on an origin branch\. Close: /);
  assert.match(result.stdout, /gone checkout \[gone\]\n {2}stale registration/);
  assert.match(result.stdout, /3 linked worktree\(s\) remain\./);
  assert.equal(existsSync(worktree), true);
  assert.equal(existsSync(other), true);
});

test("reports when no linked worktrees remain", (t) => {
  const { git, main, worktree } = fixture(t);
  git(main, "worktree", "remove", "--force", worktree);
  const result = list(main);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "No linked worktrees.");
});
