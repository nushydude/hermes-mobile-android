import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const DEFAULT_WORKTREE = resolve("C:/Users/CDAND/Projects/hermes-mobile-autoloop");
const BRANCH = "autoloop";

function main() {
  const target = resolve(process.argv[2] ?? DEFAULT_WORKTREE);
  if (existsSync(target)) {
    const branch = execFileSync("git", ["-C", target, "rev-parse", "--abbrev-ref", "HEAD"], {
      encoding: "utf8",
    }).trim();
    console.log(JSON.stringify({ status: "exists", path: target, branch }));
    return;
  }
  const hasBranch = (() => {
    try {
      execFileSync("git", ["rev-parse", "--verify", `refs/heads/${BRANCH}`], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  const args = hasBranch
    ? ["worktree", "add", target, BRANCH]
    : ["worktree", "add", "-b", BRANCH, target, "HEAD"];
  execFileSync("git", args, { stdio: "inherit" });
  console.log(JSON.stringify({ status: "created", path: target, branch: BRANCH }));
}

main();
