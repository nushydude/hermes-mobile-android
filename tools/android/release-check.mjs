// Compares a release APK with app.json and release-expectations.json: its version and signer, what
// it may do, which parts other apps can reach, and the files and classes it cannot run without.
// check-apk.ps1 prepares the folder with the signer report, the file list and the dex files.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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

/** Reads the facts that `aapt2 dump badging` states once for the whole APK. */
export function readBadging(dump) {
  const [, name, versionCode, versionName] =
    /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(dump) ?? [];
  if (!name) throw new Error("Could not read the package name and version of the APK.");
  const native = /^native-code: (.+)$/m.exec(dump)?.[1] ?? "";
  return {
    package: name,
    version: `${versionName} (${versionCode})`,
    abis: [...native.matchAll(/'([^']+)'/g)].map((match) => match[1]),
    sdk: ["minSdkVersion", "targetSdkVersion"].map(
      (key) => new RegExp(`^${key}:'(\\d+)'`, "m").exec(dump)?.[1] ?? "unknown",
    ),
  };
}

const COMPONENTS = new Set(["activity", "activity-alias", "service", "receiver", "provider"]);

/**
 * Reads `aapt2 dump xmltree` of the manifest: the application's own settings, and what other apps
 * can reach. An entry of `intents` is an action, with the link or file type where it has one.
 */
export function readManifest(dump) {
  const root = { children: [], attributes: {} };
  const open = [{ indent: -1, element: root }];
  for (const line of dump.split(/\r?\n/)) {
    const element = /^( *)E: (\S+)/.exec(line);
    if (element) {
      const indent = element[1].length;
      while (open.at(-1).indent >= indent) open.pop();
      const next = { tag: element[2], attributes: {}, children: [] };
      open.at(-1).element.children.push(next);
      open.push({ indent, element: next });
      continue;
    }
    const attribute =
      /^ *A: http:\/\/schemas\.android\.com\/apk\/res\/android:(\w+)(?:\(0x[0-9a-f]+\))?=(.*)$/.exec(
        line,
      );
    if (attribute) {
      const text = /^"(.*)" \(Raw: ".*"\)$/.exec(attribute[2]);
      open.at(-1).element.attributes[attribute[1]] = text ? text[1] : attribute[2];
      // Android ignores an attribute that is not in its own namespace, so it proves nothing here.
    } else if (!/^\s*(?:(?:N|A): .*)?$/.test(line))
      throw new Error("Unexpected manifest line: " + line);
  }
  const all = (element, tag) => element.children.filter((child) => child.tag === tag);
  const [application] = all(root, "manifest").flatMap((manifest) => all(manifest, "application"));
  if (!application) throw new Error("Could not read the application in the manifest.");

  const exported = new Set();
  const intents = new Set();
  const foregroundServices = new Set();
  for (const component of application.children.filter((child) => COMPONENTS.has(child.tag))) {
    const { name, permission, foregroundServiceType } = component.attributes;
    if (foregroundServiceType)
      foregroundServices.add(`${name} (type 0x${Number(foregroundServiceType).toString(16)})`);
    const filters = all(component, "intent-filter");
    // Without the attribute, Android exports a component that has a filter.
    if ((component.attributes.exported ?? String(filters.length > 0)) === "false") continue;
    exported.add(permission ? `${name} (needs ${permission})` : name);
    if (permission) continue;
    for (const filter of filters)
      for (const action of all(filter, "action")) {
        const accepted = all(filter, "data").map(({ attributes }) =>
          Object.entries(attributes).map(([key, value]) => `${key}=${value}`),
        );
        for (const data of accepted.length ? accepted : [[]])
          intents.add([action.attributes.name, ...data].join(" "));
      }
  }
  return { application: application.attributes, exported, intents, foregroundServices };
}

/** Reads the certificate digests in `apksigner verify --print-certs`; there should be one. */
export function readSigners(report) {
  return {
    count: Number(/^Number of signers: (\d+)$/m.exec(report)?.[1] ?? 0),
    digests: new Set(
      [...report.matchAll(/certificate SHA-256 digest:\s*([0-9a-f:]+)\s*$/gim)].map((match) =>
        match[1].replaceAll(":", "").toLowerCase(),
      ),
    ),
  };
}

const FONT = /^assets\/.*\.(?:ttf|otf)$/;

/** Names the fonts in `aapt2 dump resources`. The files themselves have shortened names. */
export function readFonts(dump) {
  return new Set(
    [
      ...dump.matchAll(/^ *resource 0x[0-9a-f]+ (\S+)\s+\([^)]*\) \(file\) \S+\.(?:ttf|otf)\b/gm),
    ].map((match) => match[1]),
  );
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

/** Every list in release-expectations.json that must match the APK in both directions. */
const LISTS = {
  permissions: "permission",
  exported: "exported component",
  intents: "intent",
  foregroundServices: "foreground service",
  fonts: "font",
};

export function findProblems(apk, expected) {
  const { application, signers } = apk;
  const { package: name, version, versionCode, abi, signer } = expected;
  const fact = (what, found, wanted) =>
    found === wanted ? [] : [`Wrong ${what}: ${found || "none"}, expected ${wanted}`];
  return [
    ...fact("application ID", apk.package, name),
    ...fact("version", apk.version, `${version} (${versionCode})`),
    ...fact("ABI", apk.abis.join(", "), abi),
    ...fact("number of signers", signers.count, 1),
    ...fact("signing certificate", [...signers.digests].join(", "), signer.sha256.toLowerCase()),
    // Anything but a plain "false" can be true, such as a reference to a resource.
    ...((application.debuggable ?? "false") !== "false" ? ["The APK is debuggable"] : []),
    ...((application.testOnly ?? "false") !== "false" ? ["The APK is for tests only"] : []),
    // A network security configuration would override the flag, so having one needs a decision too.
    ...(application.usesCleartextTraffic !== "false" || application.networkSecurityConfig
      ? ["The manifest does not rule out unencrypted traffic"]
      : []),
    ...Object.entries(LISTS).flatMap(([list, what]) => [
      ...[...apk[list]]
        .filter((entry) => !(entry in expected[list]))
        .map((entry) => `Not on the approved list: ${what} ${entry}`),
      ...Object.keys(expected[list])
        .filter((entry) => !apk[list].has(entry))
        .map((entry) => `Approved but missing from the APK: ${what} ${entry}`),
    ]),
    ...Object.keys(expected.files)
      .filter((file) => !apk.files.has(file))
      .map((file) => `Missing file: ${file}`),
    ...Object.entries(expected.constructors)
      .filter(([type, signature]) => !apk.classes.get(type)?.includes(signature))
      .map(([type, signature]) => `Removed by code shrinking: constructor ${signature} of ${type}`),
  ];
}

async function readClasses(dexFolder, buildTools) {
  const reader = classReader();
  for (const file of readdirSync(dexFolder)) {
    const child = spawn(join(buildTools, "dexdump"), [join(dexFolder, file)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exit = new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
    for await (const line of createInterface({ input: child.stdout })) reader.line(line);
    if ((await exit) !== 0) throw new Error("Could not read the classes in " + file);
  }
  return reader.classes;
}

async function main([path, folder, buildTools, signer]) {
  const json = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
  const { expo } = json("../../app/app.json");
  const expected = {
    ...json("./release-expectations.json"),
    package: expo.android.package,
    version: expo.version,
    versionCode: expo.android.versionCode,
  };
  if (signer) expected.signer = { sha256: signer };

  const dump = (...what) => {
    const result = spawnSync(join(buildTools, "aapt2"), ["dump", ...what, path], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (result.status !== 0)
      throw new Error(`Could not read the ${what[0]} of the APK. ${result.stderr ?? result.error}`);
    return result.stdout;
  };
  const files = readFileSync(join(folder, "files.txt"), "utf8").split(/\r?\n/);
  const apk = {
    ...readBadging(dump("badging")),
    ...readManifest(dump("xmltree", "--file", "AndroidManifest.xml")),
    permissions: readPermissions(dump("permissions")),
    fonts: new Set([...readFonts(dump("resources")), ...files.filter((file) => FONT.test(file))]),
    files: new Set(files),
    signers: readSigners(readFileSync(join(folder, "signer.txt"), "utf8")),
    classes: await readClasses(join(folder, "dex"), buildTools),
  };

  const bytes = readFileSync(path);
  const code = (text) => "`" + text + "`";
  console.log(
    [
      "| Field | Value |",
      "| --- | --- |",
      `| Application ID | ${code(apk.package)} |`,
      `| Version and ABI | ${code(apk.version)}, ${code(apk.abis.join(", "))} |`,
      `| Android SDK | minimum ${apk.sdk[0]}, target ${apk.sdk[1]} |`,
      `| Bytes | ${bytes.length.toLocaleString("en")} |`,
      `| APK SHA-256 | ${code(createHash("sha256").update(bytes).digest("hex"))} |`,
      `| Signing certificate SHA-256 | ${code([...apk.signers.digests].join(", "))} |`,
      "",
    ].join("\n"),
  );
  const problems = findProblems(apk, expected);
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(
      "If a change to a list is intended, update tools/android/release-expectations.json with the reason.",
    );
    process.exitCode = 1;
  } else {
    const counts = Object.keys(LISTS).map((list) => `${list} ${apk[list].size}`);
    console.log(`The APK matches the approved contents (${counts.join(", ")}).`);
  }
}

// Node loads this file by its real path, so compare that: the checkout may be behind a junction.
if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main(process.argv.slice(2));
