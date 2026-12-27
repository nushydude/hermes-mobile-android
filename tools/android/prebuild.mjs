import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";

process.on("uncaughtException", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

const appRoot = fileURLToPath(new URL("../../app/", import.meta.url));
const require = createRequire(resolve(appRoot, "package.json"));
const nativeRoot = resolve(appRoot, "android");
// Inside the app, so that plugins find the same dependencies. Git ignores .expo.
const freshRoot = resolve(appRoot, ".expo", "native-project");
const [action, ...args] = process.argv.slice(2);
if (!["prebuild", "android", "check"].includes(action)) throw new Error("Unknown Android action");
if (action === "prebuild" && args.length)
  throw new Error("Prebuild does not accept additional arguments.");
if (action === "android") {
  const booleanOptions = new Set([
    "--help",
    "-h",
    "--no-build-cache",
    "--no-install",
    "--no-bundler",
    "--all-arch",
  ]);
  const valueOptions = new Set(["--variant", "--binary", "--app-id", "--port", "-p"]);
  for (let index = 0; index < args.length; index++) {
    const option = args[index];
    if (booleanOptions.has(option)) continue;
    const [name, inlineValue] = option.split("=", 2);
    if (name === "--device" || name === "-d") {
      if (inlineValue === "") throw new Error("Missing value for " + name);
      if (inlineValue === undefined && args[index + 1] && !args[index + 1].startsWith("-")) index++;
      continue;
    }
    if (!valueOptions.has(name)) throw new Error("Unsupported Android option: " + option);
    if (inlineValue === undefined && (!args[++index] || args[index].startsWith("-"))) {
      throw new Error("Missing value for " + name);
    }
    if (inlineValue === "") throw new Error("Missing value for " + name);
  }
}
if (existsSync(nativeRoot)) {
  const { Paths: paths, Manifest: manifest } = require("@expo/config-plugins").AndroidConfig;
  try {
    await Promise.all([
      paths.getAppBuildGradleAsync(appRoot),
      paths.getProjectBuildGradleAsync(appRoot),
      paths.getAndroidManifestAsync(appRoot).then(manifest.readAndroidManifestAsync),
      paths.getMainApplicationAsync(appRoot),
    ]);
  } catch {
    throw new Error(
      "Existing Android project is incomplete. Preserve and inspect it before regeneration.",
    );
  }
}
const expo = (cwd, command) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name.toUpperCase() !== "HERMES_PREVIEW_KEYSTORE",
    ),
  );
  const result = spawnSync(process.execPath, [require.resolve("expo/bin/cli"), ...command], {
    cwd,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
};

// Expo edits an existing project in place, which keeps whatever the configuration no longer has.
// So generate a new project beside it and compare the two.
const clearFresh = () =>
  // Expo can leave a process behind for a moment that holds the folder on Windows.
  rmSync(freshRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
const unlock = lock(freshRoot + ".lock");
try {
  clearFresh();
  mkdirSync(freshRoot, { recursive: true });
  const skipped = new Set(["android", "ios", "node_modules", "dist", ".expo"]);
  for (const name of readdirSync(appRoot))
    if (!skipped.has(name))
      cpSync(join(appRoot, name), join(freshRoot, name), {
        recursive: true,
        // Gradle can be writing to these folders of a local module.
        filter: (source) => !/[\\/]android[\\/](build|\.cxx|\.gradle)$/.test(source),
      });
  if (expo(freshRoot, ["prebuild", "--platform", "android", "--no-install", "--no-clean"]) !== 0)
    throw new Error("Expo could not generate the Android project. The existing one is unchanged.");
  const fresh = join(freshRoot, "android");
  if (existsSync(nativeRoot)) compare(fresh);
  else if (action === "check") throw new Error("There is no Android project. Run prebuild first.");
  else renameSync(fresh, nativeRoot);
} finally {
  try {
    clearFresh();
  } catch {
    console.warn(`Could not delete ${freshRoot}. The next run deletes it.`);
  }
  unlock();
}
if (action === "android") process.exitCode = expo(appRoot, ["run:android", ...args]);

/** Two runs would delete each other's new project. A run that was stopped leaves a lock behind. */
function lock(file) {
  mkdirSync(dirname(file), { recursive: true });
  const pid = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  let running = pid > 0;
  try {
    if (running) process.kill(pid, 0); // only asks whether the process exists
  } catch (error) {
    running = error.code !== "ESRCH";
  }
  if (running)
    throw new Error(
      `Another Android prebuild is running (process ${pid}). Try again when it has finished. If that process is something else, delete ${file}.`,
    );
  rmSync(file, { force: true });
  writeFileSync(file, String(process.pid), { flag: "wx" });
  return () => rmSync(file, { force: true });
}
/** Bring the existing project up to date with the new one, or only report what differs. */
function compare(fresh) {
  // A keystore decides whether an update installs over the current app, so an existing one always
  // stays (ADR 0010). A missing one comes from the new project.
  const isKey = (file) => /^(app\/)?[^/]+\.(keystore|jks)$/.test(file);
  const wanted = files(fresh);
  const unknown = files(nativeRoot).filter((file) => !isKey(file) && !wanted.includes(file));
  if (unknown.length)
    throw new Error(
      `The Android project has files that the current configuration does not generate. Move or delete them, then run this again:\n${unknown.join("\n")}`,
    );
  const changed = wanted.filter((file) => {
    const existing = join(nativeRoot, file);
    if (!existsSync(existing)) return true;
    return !isKey(file) && !readFileSync(join(fresh, file)).equals(readFileSync(existing));
  });
  if (action === "check" && changed.length)
    throw new Error(
      `The Android project does not match the current configuration. Run without -SkipPrebuild. Out of date:\n${changed.join("\n")}`,
    );
  for (const file of changed) {
    mkdirSync(dirname(join(nativeRoot, file)), { recursive: true });
    cpSync(join(fresh, file), join(nativeRoot, file));
  }
  if (changed.length) console.log(`Updated in the Android project:\n${changed.join("\n")}`);
}
/** The project's files, without build output, the local SDK path and what a crashed Java left. */
function files(root) {
  const local =
    /^((app\/)?(build|\.gradle|\.cxx|\.kotlin|\.idea)\/|(local\.properties|(hs_err|replay)_pid\d+\.log)$)/;
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter((file) => !local.test(file));
}
