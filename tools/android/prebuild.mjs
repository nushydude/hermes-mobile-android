import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const appRoot = fileURLToPath(new URL("../../app/", import.meta.url));
const require = createRequire(resolve(appRoot, "package.json"));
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
if (existsSync(resolve(appRoot, "android"))) {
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
if (action !== "check") {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name.toUpperCase() !== "HERMES_PREVIEW_KEYSTORE",
    ),
  );
  const command =
    action === "prebuild"
      ? ["prebuild", "--platform", "android", "--no-install", "--no-clean", ...args]
      : ["run:android", ...args];
  const result = spawnSync(process.execPath, [require.resolve("expo/bin/cli"), ...command], {
    cwd: appRoot,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
