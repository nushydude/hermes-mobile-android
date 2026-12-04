import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const usage = `Usage:
  npm run worktree:close -- "<worktree path>"   Remove one temporary worktree after verifying it.
  npm run worktree:close -- --list              List linked worktrees and whether each can be closed.`;

function git(args, acceptable = [0]) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.error) throw result.error;
  if (!acceptable.includes(result.status)) {
    throw new Error(result.stderr.trim() || `git ${args[0]} exited with ${result.status}.`);
  }
  return result;
}

function worktrees() {
  const records = [];
  let current;
  for (const field of git(["worktree", "list", "--porcelain", "-z"]).stdout.split("\0")) {
    if (field.startsWith("worktree ")) {
      const rawPath = resolve(field.slice("worktree ".length));
      let nativePath = rawPath;
      try {
        nativePath = realpathSync.native(rawPath);
      } catch {
        // Stale registrations have no directory on disk.
      }
      current = { path: rawPath, nativePath };
      records.push(current);
    } else if (current && field.startsWith("HEAD ")) {
      current.head = field.slice("HEAD ".length);
    } else if (current && field.startsWith("branch refs/heads/")) {
      current.branch = field.slice("branch refs/heads/".length);
    } else if (current && (field === "prunable" || field.startsWith("prunable "))) {
      current.prunable = true;
    } else if (current && (field === "locked" || field.startsWith("locked "))) {
      current.locked = true;
    }
  }
  return records;
}

function originMain() {
  return git(
    ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}"],
    [0, 1],
  ).stdout.trim();
}

function mergedIntoMain(head, main) {
  if (!main) return false;
  if (git(["merge-base", "--is-ancestor", head, main], [0, 1]).status === 0) return true;
  // A squash or rebase can leave the same changes on main under different commits.
  const merged = git(["merge-tree", "--write-tree", "--no-messages", main, head], [0, 1]);
  const mainTree = git(["rev-parse", `${main}^{tree}`]).stdout.trim();
  return merged.status === 0 && merged.stdout.trim() === mainTree;
}

function remoteBranch(worktree, branch) {
  const upstream = git(
    ["-C", worktree, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    [0, 128],
  ).stdout.trim();
  if (upstream.startsWith("origin/")) return upstream.slice("origin/".length);
  return branch;
}

// Asks origin directly so a stale remote-tracking ref cannot stand in for published work.
function publishedOnOrigin(worktree, record) {
  if (!record.branch) return false;
  const branch = remoteBranch(worktree, record.branch);
  const listed = git(["ls-remote", "--exit-code", "origin", `refs/heads/${branch}`], [0, 2, 128]);
  if (listed.status !== 0) return false;
  const remoteHead = listed.stdout.split(/\s/)[0];
  if (git(["cat-file", "-e", `${remoteHead}^{commit}`], [0, 1, 128]).status !== 0) return false;
  return git(["merge-base", "--is-ancestor", record.head, remoteHead], [0, 1]).status === 0;
}

const dependencyPaths = [
  "node_modules",
  "app/node_modules",
  "packages/hermes-protocol/node_modules",
];
const generated = new Map(dependencyPaths.map((item) => [`!! ${item}/`, item]));

function statusEntries(worktree) {
  return git([
    "-C",
    worktree,
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=normal",
    "--ignored=matching",
    "--ignore-submodules=none",
  ])
    .stdout.split("\0")
    .filter(Boolean);
}

function closeOne(path) {
  // Git and Node can report different casing or spellings for the same Windows path.
  const worktree = realpathSync.native(path);
  const [primary, ...linked] = worktrees();
  const record = linked.find(
    (candidate) => existsSync(candidate.path) && candidate.nativePath === worktree,
  );
  if (!record || primary.nativePath === worktree) {
    throw new Error("The path must identify a registered linked worktree.");
  }
  if (worktree === realpathSync.native(git(["rev-parse", "--show-toplevel"]).stdout.trim())) {
    throw new Error("Run closeout from a different checkout.");
  }

  record.head = git(["-C", worktree, "rev-parse", "HEAD"]).stdout.trim();
  if (!mergedIntoMain(record.head, originMain()) && !publishedOnOrigin(worktree, record)) {
    throw new Error(
      "Cannot verify that origin/main or the branch on origin contains this worktree's commits.",
    );
  }

  const entries = statusEntries(worktree);
  if (entries.some((entry) => !generated.has(entry))) {
    throw new Error("Worktree has local changes or files to retain.");
  }

  // Clear generated dependencies while their workspace junction targets still exist.
  for (const entry of entries) {
    const dependency = join(worktree, generated.get(entry));
    if (realpathSync.native(dirname(dependency)) !== dirname(dependency)) {
      throw new Error(`Dependency path leaves its expected worktree directory: ${dependency}`);
    }
    if (lstatSync(dependency).isSymbolicLink()) {
      unlinkSync(dependency);
    } else {
      if (realpathSync.native(dependency) !== dependency) {
        throw new Error(`Dependency path leaves its expected worktree directory: ${dependency}`);
      }
      rmSync(dependency, { recursive: true, maxRetries: 3 });
    }
  }

  git(["-c", "core.longpaths=true", "worktree", "remove", "--", record.path]);
  if (existsSync(worktree) || worktrees().some((entry) => entry.nativePath === worktree)) {
    throw new Error("Worktree closeout could not be verified.");
  }
  console.log(`Removed and verified worktree ${worktree}`);
}

function classify(record, main, self) {
  if (record.prunable || !existsSync(record.path)) {
    return "stale registration; directory is gone. Run `git worktree prune`.";
  }
  if (record.nativePath === self) {
    return "current checkout; list from another checkout to classify it.";
  }
  const notes = [];
  if (record.locked) notes.push("locked");
  if (statusEntries(record.path).some((entry) => !generated.has(entry))) {
    notes.push("has local changes or files to retain");
  }
  let published;
  if (mergedIntoMain(record.head, main)) published = "merged into origin/main";
  else if (
    record.branch &&
    git(["for-each-ref", "--contains", record.head, "refs/remotes/origin"]).stdout.trim()
  ) {
    published = "on an origin branch";
  } else published = "unpublished commits";
  const closable = published !== "unpublished commits" && notes.length === 0;
  const state = [published, ...notes].join("; ");
  return closable
    ? `${state}. Close: npm run worktree:close -- "${record.nativePath}"`
    : `${state}. Keep, or resolve before closing.`;
}

function list() {
  const [, ...linked] = worktrees();
  if (!linked.length) {
    console.log("No linked worktrees.");
    return;
  }
  const main = originMain();
  const self = realpathSync.native(git(["rev-parse", "--show-toplevel"]).stdout.trim());
  for (const record of linked) {
    console.log(`${record.nativePath} [${record.branch ?? "detached"}]`);
    console.log(`  ${classify(record, main, self)}`);
  }
  console.log(`${linked.length} linked worktree(s) remain.`);
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--list") list();
  else if (args.length === 1 && !args[0].startsWith("--")) closeOne(args[0]);
  else throw new Error(`Provide the exact temporary worktree path or --list.\n${usage}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
