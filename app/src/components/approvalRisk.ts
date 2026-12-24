/**
 * Best-effort warnings for a command that Hermes asks to run. This is a hint for the reader, not a
 * filter: a command can be harmful and still match nothing here, so a command without a match is
 * "unrated", never "safe".
 *
 * The agent chooses the text and can make it long, and this runs while the screen draws. So the
 * check reads the command once, and each pattern must take linear time on one long word.
 */
export type CommandRiskLevel = "high" | "medium" | "unrated";

export interface CommandRiskAssessment {
  level: CommandRiskLevel;
  reasons: string[];
}

interface Finding {
  level: "high" | "medium";
  reason: string;
}

interface Word {
  text: string;
  /** The word starts with a quote, so it is text for a program and not a program itself. */
  quoted: boolean;
}

/** One program with its arguments: the part of a command between separators such as `|` and `;`. */
interface Step {
  /** The separator before this step. */
  opener: string;
  words: Word[];
  /** Files after `<` and `>`. */
  reads: string[];
  writes: string[];
  /** Text of here-documents and after `<<<`. */
  documents: string[];
  /** A `$(…)` or `(…)` inside this step downloads something. */
  innerFetch: boolean;
}

/** A command, or the part inside one pair of brackets. */
interface Frame {
  bracket: string;
  step: Step;
  text: string;
  started: boolean;
  quoted: boolean;
  inQuotes: boolean;
  /** The open quote holds a Windows path, where a backslash does not escape the closing quote. */
  drive: boolean;
  target: "words" | "reads" | "writes" | "documents";
  /** What the current pipeline carries. */
  piped: "remote" | "encoded" | null;
  /** Text in the current pipeline that nothing has run yet. */
  documents: string[];
  fetched: boolean;
}

interface Call {
  /** Lower-case program name without its folder or `.exe`. */
  name: string;
  /** Position of the program in its step. */
  at: number;
  args: string[];
  /** The words before the first quoted one, so text in a message is not read as a subcommand. */
  plain: string[];
  /** False when the name is only a word inside another command. */
  direct: boolean;
}

const high = (reason: string): Finding => ({ level: "high", reason });
const medium = (reason: string): Finding => ({ level: "medium", reason });
const names = (list: string) => new Set(list.split(" "));

/** A step such as `sudo a a a a` could start a program at every word. Look at the first few. */
const MAX_CALLS = 20;
/** A quoted command can hold another quoted command. */
const MAX_DEPTH = 3;

/** Programs that run the words after them. */
const WRAPPERS = names(
  "sudo doas gsudo runas su env command exec nohup time timeout nice xargs parallel ssh wsl npx " +
    "bunx bundle screen tmux sh bash zsh dash ksh ash fish cmd powershell pwsh eval iex invoke-expression " +
    "then do else if while until !",
);
/** Checked wherever they appear, for example after `docker exec app`. */
const ANYWHERE = names(
  "rm remove-item del git docker npm kill stop-process reg dd mkfs sudo chmod " +
    "tee cp mv touch set-content add-content out-file new-item sed",
);
/** The words after these are text, names or subcommands, so `ANYWHERE` does not apply to them. */
const PLAIN_WORDS = names(
  "echo printf write-host write-output grep egrep fgrep rg ag ack man which where type git gh " +
    "apt apt-get dnf yum apk pacman brew choco winget scoop npm pnpm yarn pip pip3",
);
/** Shells that run a quoted command after `-c`. */
const POSIX_SHELLS = names("sh bash zsh dash ksh ash fish su");
/** Programs that run any quoted command. */
const TEXT_RUNNERS = names(
  "eval iex invoke-expression cmd powershell pwsh ssh wsl watch adb screen tmux",
);
/** `npm exec` and similar run the words after them. `npm run` starts a script by name instead. */
const EXEC_SUBCOMMAND =
  /^(?:(?:npm|pnpm|yarn|bun) (?:exec|dlx|x)|(?:uv|poetry|pipenv|conda|bundle) (?:run|exec))$/;
const EVALUATORS = names("eval iex invoke-expression source . cmd powershell pwsh");
const SHELLS = new Set([...names("sh bash zsh dash ksh ash fish"), ...EVALUATORS]);
const INTERPRETERS = names("python python3 py node perl ruby php deno bun");
const LAUNCHERS = names("cmd powershell pwsh start start-process msiexec");
/** `start` shows these files. It does not run them. */
const SHOWN_FILE = /\.(?:png|jpe?g|gif|svg|webp|pdf|txt|md|html?|csv|json|zip|mp[34])$/i;
const PRINTERS = names("echo printf write-output");
const FILE_WRITERS = names("tee set-content add-content out-file");
const DOWNLOADERS = names(
  "curl wget iwr irm invoke-webrequest invoke-restmethod aria2c start-bitstransfer",
);

const baseName = (word: string) => {
  const end = word.search(/[?#]/);
  return (end < 0 ? word : word.slice(0, end)).split(/[\\/]/).pop()?.toLowerCase() ?? "";
};
const programName = (word: string) => {
  if (word === ".") return word;
  const name = baseName(word).replace(/\.(?:exe|cmd|bat|com)$/, "");
  return name.startsWith("mkfs") ? "mkfs" : name;
};
const has = (args: string[], ...options: string[]) => args.some((arg) => options.includes(arg));
const some = (args: string[], pattern: RegExp) => args.some((arg) => pattern.test(arg));
/** A group of short options such as `-xrf` that holds one of the wanted letters. */
const flag = (args: string[], group: RegExp, wanted: RegExp) =>
  args.some((arg) => group.test(arg) && wanted.test(arg));
const operand = (args: string[]) => args.find((arg) => !arg.startsWith("-"));

const newStep = (opener: string): Step => ({
  opener,
  words: [],
  reads: [],
  writes: [],
  documents: [],
  innerFetch: false,
});
const newFrame = (bracket: string): Frame => ({
  bracket,
  step: newStep(""),
  text: "",
  started: false,
  quoted: false,
  inQuotes: false,
  drive: false,
  target: "words",
  piped: null,
  documents: [],
  fetched: false,
});

/**
 * Split a command into steps, in one pass. It reads the common ground of POSIX shells, PowerShell
 * and `cmd`: quotes, brackets, redirects, line continuations and here-documents.
 */
function scan(command: string, onStep: (frame: Frame) => void) {
  const ordinary = /[^\s"'`\\;&|()<>$@]+/y;
  const insideQuotes = /[^"`\\$]+/y;
  const document = /<<-?[ \t]*(["']?)([\w.-]+)\1/y;
  const hereString = /@(["'])[ \t]*\r?\n/y;
  // A Windows folder, where the last backslash does not escape the quote: `".\build\"`.
  const windowsPath = /(?:[a-z]:|\.\.?|\$(?:env:)?\w+|%\w+%|\\)\\(?!")/iy;
  const at = (pattern: RegExp, index: number) => {
    pattern.lastIndex = index;
    return pattern.exec(command);
  };
  const outer: Frame[] = [];
  let frame = newFrame("");
  // Each search for an ending that fails would fail again for the rest of the command.
  let documents = true;
  const hereStrings = new Set(["'", '"']);
  // The end of the line that a here-document starts on, and where its text ends.
  let line = -1;
  let afterDocuments = 0;

  const add = (text: string) => {
    frame.text += text;
    frame.started = true;
  };
  const endWord = () => {
    if (!frame.started) return;
    if (frame.target === "words") frame.step.words.push({ text: frame.text, quoted: frame.quoted });
    else frame.step[frame.target].push(frame.text);
    frame.text = "";
    frame.started = frame.quoted = false;
    frame.target = "words";
  };
  const endStep = (opener: string) => {
    endWord();
    frame.target = "words";
    const { words, reads, writes } = frame.step;
    if (words.length || reads.length || writes.length) {
      onStep(frame);
      frame.step = newStep(opener);
    } else if (opener !== "\n") frame.step.opener = opener; // A pipe can continue on the next line.
  };
  const open = (bracket: string) => {
    add(bracket === "`" ? "$(" : bracket);
    outer.push(frame);
    frame = newFrame(bracket);
  };
  const close = () => {
    endStep("");
    const { fetched } = frame;
    frame = outer.pop()!;
    frame.step.innerFetch ||= fetched;
    add(")");
  };
  const quote = () => {
    if (!frame.started) frame.quoted = true;
    frame.started = true;
  };

  let i = 0;
  while (i < command.length) {
    if (line >= 0 && i > line && i < afterDocuments) {
      // An open quote ran past the end of the line.
      i = afterDocuments;
      continue;
    }
    const run = at(frame.inQuotes ? insideQuotes : ordinary, i)?.[0];
    if (run) {
      add(run);
      i += run.length;
      continue;
    }
    const char = command[i];
    const next = command[i + 1];
    if (char === "$" && next === "(") {
      open("$(");
      i += 2;
    } else if (char === "\\" || char === "`") {
      const newline = next === "\n" ? 2 : next === "\r" && command[i + 2] === "\n" ? 3 : 0;
      if (newline) {
        if (!frame.inQuotes) endWord();
        i += newline;
      } else if (char === "`") {
        if (frame.bracket === "`") close();
        else if (command.indexOf("`", i + 1) > 0) open("`");
        i++;
      } else {
        const escapes = frame.inQuotes
          ? next === '"' && !frame.drive && command.indexOf('"', i + 2) > 0
          : !!next && ";&|()<>\"'".includes(next);
        add(escapes ? next : char);
        i += escapes ? 2 : 1;
      }
    } else if (char === '"') {
      if (frame.inQuotes) frame.inQuotes = false;
      else if (command.indexOf('"', i + 1) > 0) {
        quote();
        frame.inQuotes = true;
        frame.drive = !!at(windowsPath, i + 1);
      }
      i++;
    } else if (frame.inQuotes) {
      add(char);
      i++;
    } else if (char === "'") {
      const end = command.indexOf("'", i + 1);
      if (end > 0) {
        quote();
        add(command.slice(i + 1, end));
      }
      i = end > 0 ? end + 1 : i + 1;
    } else if (char === "@") {
      const start = hereStrings.size ? at(hereString, i) : null;
      const end =
        start && hereStrings.has(start[1])
          ? command.indexOf(`\n${start[1]}@`, i + start[0].length - 1)
          : -1;
      if (start && end > 0) {
        quote();
        add(command.slice(i + start[0].length, end));
        i = end + 3;
      } else {
        if (start) hereStrings.delete(start[1]);
        add(char);
        i++;
      }
    } else if (char === "(") {
      open("(");
      i++;
    } else if (char === ")") {
      if (outer.length && frame.bracket !== "`") close();
      else endStep(";");
      i++;
    } else if (char === ">") {
      if (frame.text.length === 1 && /\d/.test(frame.text)) {
        frame.text = "";
        frame.started = false;
      }
      i++;
      if (command[i] === ">") i++;
      if (command[i] === "|") i++;
      if (command[i] === "&") {
        // `2>&1` joins two outputs. It does not name a file.
        do i++;
        while (/[\d-]/.test(command[i] ?? ""));
        endWord();
      } else if (command[i] === "(") {
        open(">(");
        i++;
      } else {
        endWord();
        frame.target = "writes";
      }
    } else if (char === "<") {
      const start = documents ? at(document, i) : null;
      if (next === "(") {
        open("<(");
        i += 2;
      } else if (command.startsWith("<<<", i)) {
        endWord();
        frame.target = "documents";
        i += 3;
      } else if (start) {
        endWord();
        if (line < i) {
          line = command.indexOf("\n", i);
          while (line > 0 && /\\\r?$/.test(command.slice(line - 2, line)))
            line = command.indexOf("\n", line + 1);
          afterDocuments = line + 1;
        }
        const body = line < 0 ? null : readDocument(command, afterDocuments, start[2]);
        if (body) {
          frame.step.documents.push(body.text);
          afterDocuments = body.end;
        } else documents = false;
        i += start[0].length;
      } else {
        endWord();
        if (next !== "<") frame.target = "reads";
        i += next === "<" ? 2 : 1;
      }
    } else if (char === "&") {
      if (next === ">") i++;
      else {
        endStep(next === "&" ? "&&" : "&");
        i += next === "&" ? 2 : 1;
      }
    } else if (char === "|") {
      endStep(next === "|" ? "||" : "|");
      i += next === "|" || next === "&" ? 2 : 1;
    } else if (char === ";") {
      endStep(";");
      i++;
    } else if (char === "\n") {
      endStep("\n");
      i = i === line ? afterDocuments : i + 1;
    } else if (char === "$") {
      add(char);
      i++;
    } else {
      endWord();
      i++;
    }
  }
  while (outer.length) close();
  endStep("");
}

/** The lines up to one that holds only `end`, or null if there is none. */
function readDocument(command: string, from: number, end: string) {
  for (let start = from; start < command.length;) {
    const newline = command.indexOf("\n", start);
    const stop = newline < 0 ? command.length : newline;
    if (command.slice(start, stop).trim() === end)
      return { text: command.slice(from, start), end: Math.min(stop + 1, command.length) };
    start = stop + 1;
  }
  return null;
}

function findCalls(words: Word[]): Call[] {
  const calls: Call[] = [];
  const texts = words.map((word) => word.text);
  let program = "";
  let wrapped = false;
  for (let i = 0; i < words.length && calls.length < MAX_CALLS; i++) {
    const { quoted } = words[i];
    let { text } = words[i];
    // A block starts a new command: `{ rm x; }`, `%{Stop-Process $_}`.
    // `{}` is a placeholder of `find` and `xargs`.
    const block = quoted ? null : /^[%?]?\{(?!\})/.exec(text);
    if (block) {
      program = "";
      wrapped = false;
      text = text.slice(block[0].length);
    }
    if (program && quoted) continue;
    if (!text || (!program && /^\w+=/.test(text))) continue;
    const name = programName(text);
    if (!name) continue;
    if (program === "for" && name === "do") {
      program = "";
      continue;
    }
    const direct = !program || wrapped;
    if (direct || (ANYWHERE.has(name) && !PLAIN_WORDS.has(program))) {
      const nextQuoted = words.findIndex((word, n) => n > i && word.quoted);
      calls.push({
        name,
        at: i,
        args: texts.slice(i + 1),
        plain: texts.slice(i + 1, nextQuoted < 0 ? undefined : nextQuoted),
        direct,
      });
    }
    if (!program) {
      program = name;
      wrapped =
        WRAPPERS.has(name) ||
        (/^py(?:thon[\d.]*)?$/.test(name) && texts[i + 1] === "-m") ||
        EXEC_SUBCOMMAND.test(`${name} ${texts[i + 1]}`) ||
        (/^(?:docker|podman|kubectl)$/.test(name) && has(texts, "exec", "run"));
    } else if (program === "find" && /^-(?:exec|ok)(?:dir)?$/.test(text)) wrapped = true;
  }
  return calls;
}

function checkDelete({ name, args, direct }: Call): Finding | null {
  const recursive =
    flag(args, /^-[rRfivdIx]+$/, /r/i) ||
    some(args, /^(?:--recursive$|-rec)/i) ||
    // Windows options only: `/s` is a path everywhere else.
    (/^(?:del|erase|rd|rmdir)$/.test(name) && flag(args, /^(?:\/[a-z])+$/i, /s/i));
  if (recursive) return high(`Deletes folders and everything in them (${name})`);
  if (name === "del" && flag(args, /^(?:\/[a-z])+$/i, /f/i))
    return high("Force-deletes files (del /f)");
  if (!direct || name === "rd" || name === "rmdir") return null;
  return medium(`Deletes files (${name})`);
}

function checkGit({ args }: Call): Finding | null {
  let at = 0;
  while (args[at]?.startsWith("-"))
    at += /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[at]) ? 2 : 1;
  const rest = args.slice(at + 1);
  switch (args[at]) {
    case "push":
      if (has(rest, "--dry-run", "-n")) return null;
      if (some(rest, /^(?:--force|\+.)/) || flag(rest, /^-[a-z]+$/, /f/))
        return high("Force git push");
      if (some(rest, /^(?:(?:--delete|--mirror|--prune|-d)$|:.)/))
        return high("Deletes branches on the remote (git push)");
      return medium("Pushes commits to remote (git push)");
    case "reset":
      return has(rest, "--hard") ? high("Discards uncommitted changes (git reset --hard)") : null;
    case "clean":
      return has(rest, "--dry-run") || flag(rest, /^-[a-z]+$/, /n/)
        ? null
        : high("Deletes files that Git does not track (git clean)");
    case "checkout":
    case "switch":
      return some(rest, /^(?:--|\.|--force|--discard-changes|-f)$/)
        ? medium(`Discards uncommitted changes (git ${args[at]})`)
        : null;
    case "restore":
      return some(rest, /^(?:--staged|-S)$/) && !some(rest, /^(?:--worktree|-W)$/)
        ? null
        : medium("Discards uncommitted changes (git restore)");
    case "branch":
      return some(rest, /^(?:-D|--delete|-d)$/) ? medium("Deletes a branch (git branch)") : null;
    case "stash":
      return has(rest, "drop", "clear") ? medium("Deletes stashed changes (git stash)") : null;
    case "rm":
      return has(rest, "--cached") ? null : medium("Deletes files (git rm)");
    case "worktree":
      return rest[0] === "remove" && has(rest, "--force", "-f")
        ? medium("Deletes a worktree with its uncommitted changes (git worktree)")
        : null;
    case "filter-branch":
    case "filter-repo":
      return high("Rewrites the whole Git history");
    default:
      return null;
  }
}

function checkContainers({ name, args, plain }: Call): Finding | null {
  const verb = plain.filter((word) => !word.startsWith("-")).slice(0, 4);
  if (verb[0] === "push") return medium(`Publishes an image (${name} push)`);
  // What follows `exec` and `run` belongs to the program in the container.
  if (has(verb.slice(0, 2), "exec", "run")) return null;
  const volumes =
    (verb.includes("volume") && has(verb, "rm", "prune")) ||
    (verb.includes("system") && verb.includes("prune")) ||
    (verb.includes("down") && has(args, "-v", "--volumes"));
  if (volumes) return high(`Deletes container data (${name})`);
  return has(verb, "rm", "rmi", "remove", "kill", "stop", "down", "prune")
    ? medium(`Stops or removes containers or images (${name})`)
    : null;
}

function checkPackages({ name, args, plain }: Call): Finding | null {
  const verbs = plain.filter((word) => !word.startsWith("-"));
  // Newer Yarn versions use `yarn npm publish`.
  const verb = (name === "yarn" && verbs[0] === "npm" ? verbs[1] : verbs[0]) ?? "";
  if (/^(?:publish|upload)$/.test(verb) || (name === "gem" && verb === "push"))
    return has(args, "--dry-run") ? null : medium(`Publishes a package (${name} ${verb})`);
  if (verb === "unpublish") return high(`Removes a published package (${name} unpublish)`);
  return /^(?:uninstall|remove|purge|autoremove|erase|rm|un)$/.test(verb) ||
    (name === "pacman" && some(plain, /^(?:-R\w*|--remove)$/)) ||
    (name === "dpkg" && some(plain, /^(?:-r|-P|--remove|--purge)$/))
    ? medium(`Removes installed packages (${name})`)
    : null;
}

const READ_ONLY =
  /^(?:(?:get|describe|list|ls|show|plan|status|diff|view|version|validate|explain|top)(?:-|$)|logs?$)/;
const DELETES =
  /^(?:batch-)?(?:delete|destroy|terminate|deregister|remove|rm|rb|purge|uninstall|drain)(?:-|$)|:(?:delete|destroy|remove|reset)$/;
const CHANGES = /^(?:apply|up|deploy|replace|scale|patch|upgrade|rollback)$/;

function checkInfrastructure({ name, args, plain }: Call): Finding | null {
  // `logs` is a service in these programs: `aws logs delete-log-group`.
  const service = /^(?:aws|az|gcloud|oci)$/.test(name) ? /^(?:-|logs?$)/ : /^-/;
  const verbs = plain.filter((word) => !service.test(word)).slice(0, 6);
  // The first verb decides: `kubectl get deploy` only reads.
  const verb = verbs.find((word) => [READ_ONLY, DELETES, CHANGES].some((kind) => kind.test(word)));
  if (verb && READ_ONLY.test(verb)) return null;
  if ((verb && DELETES.test(verb)) || has(args, "-destroy", "--delete"))
    return high(`Deletes servers, services or stored data (${name})`);
  if (name === "supabase" && has(verbs, "reset")) return high("Deletes database data (supabase)");
  return verb ? medium(`Changes live servers or services (${name})`) : null;
}

function checkGitHub({ args, plain }: Call): Finding | null {
  if (!plain.slice(0, 3).includes("delete") && !has(args, "DELETE")) return null;
  return plain[0] === "repo"
    ? high("Deletes a GitHub repository (gh)")
    : medium("Deletes something on GitHub (gh)");
}

function checkDisk({ name, args }: Call): Finding | null {
  if (name === "dd" && !some(args, /^(?:if|of)=/)) return null;
  if (name === "format" && !some(args, /^[a-z]:/i)) return null;
  if (name === "diskutil" && !some(args, /^(?:erase|partition|zero|secureerase)/i)) return null;
  if (/^(?:fdisk|sfdisk|parted)$/.test(name) && has(args, "-l", "--list")) return null;
  return high(`Can erase or overwrite a disk (${name})`);
}

function checkPermissions({ name, args }: Call): Finding | null {
  if (
    name === "chmod" &&
    (some(args, /^[0-7]?(?:777|666)$/) || flag(args, /^(?:a|o|go|uo|ugo)[+=][rwxX]+$/, /w/))
  )
    return high("Lets every account change these files (chmod)");
  return flag(args, /^-[a-z]+$/i, /r/i) || some(args, /^(?:--recursive|\/[tr])$/i)
    ? medium(`Changes permissions or owners for a whole folder (${name})`)
    : null;
}

function checkStop({ name, args, direct }: Call): Finding | null {
  if (name === "kill") {
    if (some(args, /^-(?:0|l|L)$/)) return null;
    if (!direct && !some(args, /^-(?:9|KILL|SIGKILL)$/i)) return null;
  }
  return medium(`Stops running programs (${name})`);
}

function checkServices({ name, args }: Call): Finding | null {
  return /^(?:stop|remove)-service$/.test(name) ||
    some(args, /^(?:stop|disable|mask|delete|unload|bootout|remove)$/i)
    ? medium(`Stops or removes a service (${name})`)
    : null;
}

function checkRegistry({ name, args }: Call): Finding | null {
  if (name === "reg") {
    if (some(args, /^delete$/i)) return medium("Deletes Windows registry keys (reg delete)");
    return some(args, /^(?:add|import|restore|load|copy)$/i)
      ? medium("Changes the Windows registry (reg)")
      : null;
  }
  return name === "regedit" || some(args, /^(?:hk(?:lm|cu|cr|u|cc)|registry:):/i)
    ? medium(`Changes the Windows registry (${name})`)
    : null;
}

function checkSecurity({ name, args }: Call): Finding | null {
  const changes =
    name === "ufw"
      ? some(args, /^(?:disable|reset|delete|allow)$/)
      : name === "iptables" || name === "ip6tables" || name === "nft"
        ? some(args, /^(?:-F|--flush|flush|-P|--policy|-D|--delete|delete)$/)
        : name === "netsh"
          ? some(args, /^(?:advfirewall|firewall|portproxy)$/i) &&
            some(args, /^(?:add|delete|set|reset|import)$/i)
          : name === "csrutil"
            ? some(args, /^(?:disable|enable|clear)$/)
            : name === "bcdedit"
              ? some(args, /^\/(?!enum|v$|\?)/i)
              : name !== "spctl" || some(args, /disable$|^--(?:add|remove)$/);
  return changes ? high(`Changes firewall or security settings (${name})`) : null;
}

function checkSchedule({ name, args }: Call): Finding | null {
  if (name === "crontab" && has(args, "-l")) return null;
  if (name === "schtasks" && !some(args, /^\/(?:create|delete|change)$/i)) return null;
  return medium(`Changes scheduled tasks (${name})`);
}

type Check = (call: Call) => Finding | null;
const CHECKS = new Map<string, Check>();
const register = (names: string, check: Check) => {
  for (const name of names.split(" ")) CHECKS.set(name, check);
};
register("rm remove-item ri del erase rd rmdir unlink", checkDelete);
register("git", checkGit);
register("docker docker-compose podman nerdctl", checkContainers);
register(
  "npm pnpm yarn bun pip pip3 pipx uv poetry conda brew apt apt-get dnf yum zypper snap flatpak " +
    "pacman dpkg choco winget scoop cargo gem twine",
  checkPackages,
);
register("uninstall-package remove-appxpackage uninstall-module", ({ name }) =>
  medium(`Removes installed packages (${name})`),
);
register(
  "terraform tofu terragrunt pulumi cdk kubectl oc helm eksctl aws gcloud gsutil bq az doctl hcloud " +
    "oci fly flyctl heroku vercel netlify firebase supabase wrangler railway s3cmd",
  checkInfrastructure,
);
register("gh", checkGitHub);
register(
  "mkfs mke2fs mkswap fdisk sfdisk gdisk sgdisk parted wipefs blkdiscard cryptsetup diskpart " +
    "diskutil format format-volume clear-disk initialize-disk remove-partition dd",
  checkDisk,
);
register("shred srm", ({ name }) => high(`Destroys files for good (${name})`));
register("chmod chown chgrp icacls takeown", checkPermissions);
register("sudo doas gsudo runas su", ({ name }) =>
  high(`Runs with administrator rights (${name})`),
);
register("start-process", ({ args }) =>
  some(args, /^runas$/i) ? high("Runs with administrator rights (Start-Process)") : null,
);
register("kill pkill killall taskkill stop-process spps", checkStop);
register("shutdown reboot halt poweroff restart-computer stop-computer", ({ name }) =>
  high(`Shuts down or restarts the computer (${name})`),
);
register("systemctl service sc net launchctl stop-service remove-service", checkServices);
register(
  "reg regedit set-itemproperty new-itemproperty remove-itemproperty clear-itemproperty",
  checkRegistry,
);
register(
  "ufw iptables ip6tables nft netsh setenforce bcdedit csrutil spctl set-mppreference " +
    "add-mppreference set-executionpolicy set-netfirewallprofile",
  checkSecurity,
);
register("crontab schtasks register-scheduledtask unregister-scheduledtask", checkSchedule);
register("dropdb", () => high("Deletes database data (dropdb)"));
register("prisma", ({ args }) =>
  has(args, "reset", "--force-reset") ? high("Deletes database data (prisma)") : null,
);
register("rails rake", ({ name, args }) =>
  some(args, /^db:(?:drop|reset|purge)/) ? high(`Deletes database data (${name})`) : null,
);
register("vssadmin wbadmin", ({ name, args }) =>
  has(args, "delete", "Delete") ? high(`Deletes backups (${name})`) : null,
);
register("rsync", ({ args }) =>
  some(args, /^--delete/) ? medium("Deletes files that the source does not have (rsync)") : null,
);
register("robocopy", ({ args }) =>
  some(args, /^\/(?:mir|purge)$/i)
    ? medium("Deletes files that the source does not have (robocopy)")
    : null,
);
register("find", ({ args }) =>
  some(args, /^-delete$/) || some(args, /^(?:.*\/)?rm$/)
    ? high("Deletes every file it finds (find)")
    : null,
);
register("powershell pwsh", ({ args }) =>
  some(args, /^[-/](?:e|ec|en|enc\w*)$/i) ? high("Runs hidden, encoded PowerShell") : null,
);

/** Files that usually hold keys, passwords or tokens. */
function isSecretPath(word: string): boolean {
  const path = word.replace(/\\/g, "/").toLowerCase();
  if (/\.(?:example|sample|template)$|\.pub$/.test(path)) return false;
  return (
    /(?:^|[/=:@])\.(?:ssh|aws|gnupg|kube|env(?:\.[\w-]+)*|netrc|npmrc|pypirc|pgpass|git-credentials)(?:$|\/)/.test(
      path,
    ) ||
    /(?:^|[/=@])id_(?:rsa|ed25519|ecdsa|dsa)$/.test(path) ||
    /\.(?:pem|key|p12|pfx|jks|keystore|kdbx)$/.test(path)
  );
}

function writesSecret({ writes }: Step, calls: Call[]): boolean {
  // A `.pub` file in `.ssh` is not secret, but writing into that folder can still grant access.
  const target = (word: string) => isSecretPath(word) || /(?:^|[\\/])\.ssh(?:$|[\\/])/i.test(word);
  return (
    writes.some(target) ||
    calls.some(
      ({ name, args }) =>
        (/^(?:tee|cp|mv|touch|copy|move|copy-item|move-item|set-content|add-content|out-file|new-item)$/.test(
          name,
        ) ||
          (name === "sed" && some(args, /^(?:-[a-zA-Z]*i|--in-place)/))) &&
        args.some(target),
    )
  );
}

const LOOPBACK = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?:[:/?]|$)/i;

function sendsData({ opener, words }: Step, calls: Call[]): boolean {
  if (words.some(({ text }) => LOOPBACK.test(text))) return false;
  return calls.some(({ name, args, direct }) => {
    if (!direct) return false;
    switch (name) {
      case "curl":
        return (
          some(args, /^-[sSkfLvigGN]*[dFT]/) ||
          some(args, /^--(?:data|form|json|upload-file)/) ||
          some(args, /^(?:-X)?(?:POST|PUT|PATCH|DELETE)$/)
        );
      case "wget":
        return some(args, /^--(?:post|body)-/);
      case "iwr":
      case "irm":
      case "invoke-webrequest":
      case "invoke-restmethod":
        return some(args, /^(?:-body|-infile|-form|post|put|patch|delete)$/i);
      case "scp":
      case "rsync":
        // The last word is the destination. One letter before the colon is a Windows drive.
        return /^(?:rsync:\/\/|[^/\\:]{2,}:)/.test(
          args.filter((arg) => !arg.startsWith("-")).pop() ?? "",
        );
      case "sftp":
      case "ftp":
        return true;
      case "nc":
      case "ncat":
      case "netcat":
        return !some(args, /^-\w*l/);
      case "ssh":
        return opener === "|";
      case "aws":
      case "gsutil":
      case "gcloud":
        return (
          has(args.slice(0, 6), "cp", "mv", "sync", "rsync") &&
          /^(?:s3|gs):/.test(args.filter((arg) => !arg.startsWith("-")).pop() ?? "")
        );
      case "rclone":
        return has(args, "copy", "copyto", "sync", "move");
      case "gh":
        return args[0] === "gist" && args[1] === "create";
      default:
        return false;
    }
  });
}

/** Words that name a secret file, except a key that a program only signs in with. */
const readsSecret = ({ words, reads }: Step) =>
  reads.some(isSecretPath) ||
  words.some(
    ({ text }, i) =>
      isSecretPath(text) &&
      !/^(?:-i|-E|--key|--cert|--cacert|--env-file)$/.test(words[i - 1]?.text ?? ""),
  );

interface Report {
  findings: Finding[];
  /** Names of files that the command downloads. */
  downloaded: Set<string>;
  /** Text that the command writes to a file, by file name. */
  written: Map<string, string[][]>;
  sends: boolean;
  secrets: boolean;
}

const REMOTE_SCRIPT = high("Runs a script from the internet");

/** The files that this step runs. */
function startedFiles({ words }: Step, direct: Call[]): { file: string; shell: boolean }[] {
  const text = ({ at }: Call) => words[at].text;
  const program = direct.find((call) => !WRAPPERS.has(call.name) && !text(call).startsWith("-"));
  const files =
    program && /[\\/.]/.test(text(program)) ? [{ file: baseName(text(program)), shell: true }] : [];
  for (const { name, args } of direct) {
    const shell = SHELLS.has(name);
    if (LAUNCHERS.has(name)) {
      for (const arg of args)
        if (!SHOWN_FILE.test(arg)) files.push({ file: baseName(arg), shell: true });
    } else if (shell || INTERPRETERS.has(name))
      files.push({ file: baseName(operand(args) ?? ""), shell });
  }
  return files;
}

/** A script that arrives from the internet, or hidden in encoded text, and then runs. */
function checkScripts(frame: Frame, calls: Call[], report: Report) {
  const { step } = frame;
  const direct = calls.filter((call) => call.direct);
  const texts = step.words.map((word) => word.text);
  const method = some(texts, /download(?:string|file|data)/i);
  const fetches = method || direct.some(({ name }) => DOWNLOADERS.has(name));
  if (step.opener !== "|") frame.piped = null;
  if (
    frame.piped &&
    direct.some(
      ({ name, args }) =>
        SHELLS.has(name) || (INTERPRETERS.has(name) && (!args.length || args[0] === "-")),
    )
  )
    report.findings.push(
      frame.piped === "remote" ? REMOTE_SCRIPT : high("Runs a script hidden in encoded text"),
    );
  const runsInner = ({ name, args }: Call) =>
    EVALUATORS.has(name)
      ? args.some((arg) => arg.includes("()"))
      : (SHELLS.has(name) || INTERPRETERS.has(name)) && !!operand(args)?.includes("()");
  if ((step.innerFetch || method) && direct.some(runsInner)) report.findings.push(REMOTE_SCRIPT);

  if (startedFiles(step, direct).some(({ file }) => report.downloaded.has(file)))
    report.findings.push(REMOTE_SCRIPT);

  if (fetches) {
    for (const word of [...texts.slice(1), ...step.writes]) {
      const file = baseName(word.replace(/^--?[\w-]+=/, ""));
      if (file && !file.startsWith("-")) report.downloaded.add(file);
    }
  }
  if (fetches || step.innerFetch) {
    frame.piped = "remote";
    frame.fetched = true;
  } else if (
    direct.some(
      ({ name, args }) =>
        (name === "base64" && some(args, /^(?:-d|-D|--decode)$/)) ||
        (name === "xxd" && some(args, /^-\w*r/)) ||
        (name === "openssl" && has(args, "-d")),
    )
  )
    frame.piped = "encoded";
}

/**
 * Text that this step runs as commands: quoted arguments, here-documents, and what earlier steps
 * printed into the pipe or wrote to a file. Text is taken out when it runs, so it is read once.
 */
function innerCommands(frame: Frame, calls: Call[], { written }: Report): string[] {
  const { step } = frame;
  const { words } = step;
  const direct = calls.filter((call) => call.direct);
  if (step.opener !== "|") frame.documents = [];
  for (const text of step.documents) frame.documents.push(text);
  if (words[0]?.quoted) frame.documents.push(words[0].text); // PowerShell: `"text" | iex`
  if (direct[0] && PRINTERS.has(direct[0].name)) {
    const printed = words.slice(direct[0].at + 1);
    frame.documents.push(
      printed.map(({ text, quoted }) => (quoted ? `\n${text}\n` : text)).join(" "),
    );
  }

  const found = new Set<string>();
  const take = (texts: string[]) => texts.splice(0).forEach((text) => found.add(text));
  if (direct.some(({ name }) => SHELLS.has(name) || name === "ssh")) take(frame.documents);
  for (const { file, shell } of startedFiles(step, direct)) {
    if (!shell || !written.has(file)) continue;
    written.get(file)!.forEach(take);
    written.delete(file);
  }
  if (frame.documents.length) {
    const writers = direct.filter(({ name }) => FILE_WRITERS.has(name));
    for (const target of [...step.writes, ...writers.flatMap(({ args }) => args)]) {
      const file = baseName(target);
      if (!written.has(file)) written.set(file, []);
      written.get(file)!.push(frame.documents);
    }
  }

  for (const { name, at } of direct) {
    const any = TEXT_RUNNERS.has(name);
    const option = name === "git" ? /^(?:-x|--exec)$/ : /^-\w*c$/;
    if (!any && name !== "git" && !POSIX_SHELLS.has(name)) continue;
    for (let i = at + 1; i < words.length; i++) {
      const { text, quoted } = words[i];
      if (quoted && (any || option.test(words[i - 1].text))) found.add(text);
    }
  }
  return [...found];
}

function checkCode(calls: Call[]): Finding | null {
  const deletes = calls.find(
    ({ name, direct, args }) =>
      direct &&
      INTERPRETERS.has(name) &&
      args.some(
        (arg, i) =>
          /^(?:-c|-e|-p|-r|--eval)$/.test(args[i - 1] ?? "") &&
          /\b(?:rmtree|rmSync|rm_rf|rimraf|removedirs)\b|\brm\s+-\w*r/i.test(arg),
      ),
  );
  return deletes ? high(`Deletes folders and everything in them (${deletes.name})`) : null;
}

function rate(command: string, report: Report, depth: number) {
  scan(command, (frame) => {
    const { step } = frame;
    const calls = findCalls(step.words);
    const { findings } = report;
    for (const call of calls) {
      const finding = CHECKS.get(call.name)?.(call);
      if (finding) findings.push(finding);
    }
    const code = checkCode(calls);
    if (code) findings.push(code);
    if (some(step.writes, /^\/dev\/(?:sd|hd|vd|nvme|mmcblk|disk)/))
      findings.push(high("Can erase or overwrite a disk"));
    if (writesSecret(step, calls))
      findings.push(medium("Writes to a private file or folder (.env, keys or ~/.ssh)"));
    checkScripts(frame, calls, report);
    report.sends ||= sendsData(step, calls);
    report.secrets ||= readsSecret(step);
    if (depth < MAX_DEPTH)
      for (const text of innerCommands(frame, calls, report)) rate(text, report, depth + 1);
  });
}

function checkText(command: string): Finding[] {
  const findings: Finding[] = [];
  if (
    /\b(?:drop\s(?:table|database|schema)|truncate\stable|delete\sfrom|dropDatabase|flush(?:all|db))\b/i.test(
      command.replace(/\s+/g, " "),
    )
  )
    findings.push(high("Deletes database data"));
  if (/downloadstring/i.test(command) && /\b(?:iex|invoke-expression)\b/i.test(command))
    findings.push(REMOTE_SCRIPT);
  return findings;
}

export function classifyCommandRisk(command: string): CommandRiskAssessment {
  if (typeof command !== "string" || !command.trim()) return { level: "unrated", reasons: [] };
  const report: Report = {
    findings: checkText(command),
    downloaded: new Set(),
    written: new Map(),
    sends: false,
    secrets: false,
  };
  rate(command, report, 0);
  const { findings } = report;
  if (report.sends)
    findings.push(
      report.secrets
        ? high("May send a key or password file to another computer")
        : medium("Sends data to another computer"),
    );
  const reasons = (level: Finding["level"]) =>
    findings.filter((finding) => finding.level === level).map((finding) => finding.reason);
  const unique = [...new Set([...reasons("high"), ...reasons("medium")])];
  return {
    level: reasons("high").length ? "high" : unique.length ? "medium" : "unrated",
    reasons: unique,
  };
}

export interface CommandRiskNotice {
  level: CommandRiskLevel;
  /** Short badge for a match, or null when nothing matched. */
  badge: string | null;
  detail: string;
}

/** What an approval says about its command. It always says something, so silence never reads as safe. */
export function describeCommandRisk(command: unknown): CommandRiskNotice {
  const value = command == null ? "" : String(command);
  if (!value.trim())
    return {
      level: "unrated",
      badge: null,
      detail: "Not rated. Hermes did not send a command to check.",
    };
  const { level, reasons } = classifyCommandRisk(value);
  if (level === "unrated")
    return {
      level,
      badge: null,
      detail: "Not rated. Read the whole command before you allow it.",
    };
  return {
    level,
    badge: level === "high" ? "HIGH RISK" : "MEDIUM RISK",
    detail: reasons.join(" · "),
  };
}
