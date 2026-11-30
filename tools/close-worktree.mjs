import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

function git(args, acceptable = [0]) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.error) throw result.error;
  if (!acceptable.includes(result.status)) {
    throw new Error(result.stderr.trim() || `git ${args[0]} exited with ${result.status}.`);
  }
  return result;
}

function worktrees() {
  return git(["worktree", "list", "--porcelain", "-z"])
    .stdout.split("\0")
    .filter((field) => field.startsWith("worktree "))
    .map((field) => resolve(field.slice("worktree ".length)));
}

try {
  const [path, ...extra] = process.argv.slice(2);
  if (!path || extra.length) throw new Error("Provide the exact temporary worktree path.");

  // Git and Node can report different casing or spellings for the same Windows path.
  const worktree = realpathSync.native(path);
  const [primary, ...linked] = worktrees();
  const registered = linked.find(
    (candidate) => existsSync(candidate) && realpathSync.native(candidate) === worktree,
  );
  if (!registered || realpathSync.native(primary) === worktree)
    throw new Error("The path must identify a registered linked worktree.");
  if (worktree === realpathSync.native(git(["rev-parse", "--show-toplevel"]).stdout.trim())) {
    throw new Error("Run closeout from a different checkout.");
  }

  const head = git(["-C", worktree, "rev-parse", "HEAD"]).stdout.trim();
  const main = git(["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]).stdout.trim();
  if (git(["merge-base", "--is-ancestor", head, main], [0, 1]).status !== 0) {
    // A squash or rebase can leave the same changes on main under different commits.
    const merged = git(["merge-tree", "--write-tree", "--no-messages", main, head], [0, 1]);
    const mainTree = git(["rev-parse", `${main}^{tree}`]).stdout.trim();
    if (merged.status !== 0 || merged.stdout.trim() !== mainTree) {
      throw new Error("Cannot verify that origin/main contains this worktree's changes.");
    }
  }

  const generated = new Set([
    "!! node_modules/",
    "!! app/node_modules/",
    "!! packages/hermes-protocol/node_modules/",
  ]);
  const status = git([
    "-C",
    worktree,
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=normal",
    "--ignored=matching",
    "--ignore-submodules=none",
  ]).stdout;
  if (status.split("\0").some((entry) => entry && !generated.has(entry))) {
    throw new Error("Worktree has local changes or files to retain.");
  }

  git(["-c", "core.longpaths=true", "worktree", "remove", "--", registered]);
  if (existsSync(worktree) || worktrees().includes(registered)) {
    throw new Error("Worktree closeout could not be verified.");
  }
  console.log(`Removed and verified worktree ${worktree}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
