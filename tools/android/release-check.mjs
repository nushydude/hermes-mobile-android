// Checks a release APK: the permissions it asks for, and the constructors that
// Android libraries call by name and that code shrinking must therefore keep.
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** Reads `aapt2 dump permissions` into "name" or "name (up to SDK n)" entries. */
export function readPermissions(dump) {
  const permissions = new Set();
  for (const line of dump.split(/\r?\n/)) {
    if (!line.startsWith("uses-permission")) continue;
    const match = /^uses-permission(?:-sdk-23)?: name='([^']+)'(?: maxSdkVersion='(\d+)')?$/.exec(
      line,
    );
    if (!match) throw new Error("Unexpected permission line: " + line);
    permissions.add(match[2] ? `${match[1]} (up to SDK ${match[2]})` : match[1]);
  }
  return permissions;
}

/** Collects the classes in `dexdump` output, each with its constructor signatures. */
export function classReader() {
  const classes = new Map();
  let constructors;
  let inConstructor = false;
  return {
    classes,
    line(text) {
      const descriptor = /^ {2}Class descriptor {2}: 'L(.+);'$/.exec(text);
      if (descriptor) {
        constructors = [];
        classes.set(descriptor[1].replaceAll("/", "."), constructors);
      } else if (text.startsWith("      name          : ")) {
        inConstructor = text.endsWith("'<init>'");
      } else if (inConstructor && text.startsWith("      type          : ")) {
        constructors.push(text.slice(text.indexOf("'") + 1, -1));
        inConstructor = false;
      }
    },
  };
}

export function findProblems(permissions, classes, expected) {
  const approved = new Set(Object.keys(expected.permissions));
  return [
    ...[...permissions]
      .filter((name) => !approved.has(name))
      .map((name) => `Permission not on the approved list: ${name}`),
    ...[...approved]
      .filter((name) => !permissions.has(name))
      .map((name) => `Approved permission missing from the APK: ${name}`),
    ...Object.entries(expected.constructors)
      .filter(([name, signature]) => !classes.get(name)?.includes(signature))
      .map(([name, signature]) => `Removed by code shrinking: constructor ${signature} of ${name}`),
  ];
}

async function main([apk, dexFolder, buildTools]) {
  const expected = JSON.parse(
    readFileSync(new URL("./release-expectations.json", import.meta.url), "utf8"),
  );
  const dump = spawnSync(join(buildTools, "aapt2"), ["dump", "permissions", apk], {
    encoding: "utf8",
  });
  if (dump.status !== 0)
    throw new Error("Could not read the permissions of the APK. " + (dump.stderr ?? dump.error));
  const reader = classReader();
  for (const file of readdirSync(dexFolder)) {
    const child = spawn(join(buildTools, "dexdump"), [join(dexFolder, file)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exit = new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
    for await (const line of createInterface({ input: child.stdout })) reader.line(line);
    if ((await exit) !== 0) throw new Error("Could not read the classes in " + file);
  }
  const permissions = readPermissions(dump.stdout);
  const problems = findProblems(permissions, reader.classes, expected);
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(
      "If a permission change is intended, update tools/android/release-expectations.json with the reason.",
    );
    process.exitCode = 1;
  } else {
    console.log(
      `Release APK: ${permissions.size} approved permissions and ${Object.keys(expected.constructors).length} required constructors present.`,
    );
  }
}

// Node loads this file by its real path, so compare that: the checkout may be behind a junction.
if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
