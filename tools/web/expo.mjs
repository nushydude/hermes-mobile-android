import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const app = new URL("../../app/", import.meta.url);
const require = createRequire(new URL("package.json", app));
const [command, ...extra] = process.argv.slice(2);
const commands = {
  start: ["start", "--web", "--localhost"],
  export: ["export", "--platform", "web", "--output-dir", "../.artifacts/web"],
  android: ["export", "--platform", "android", "--output-dir", "../.artifacts/bundle"],
};

if (!Object.hasOwn(commands, command)) {
  throw new Error("Expected start, export, or android");
}

const result = spawnSync(
  process.execPath,
  [require.resolve("expo/bin/cli"), ...commands[command], ...extra],
  {
    cwd: fileURLToPath(app),
    env: { ...process.env, EXPO_OFFLINE: "1", EXPO_NO_DOTENV: "1", EXPO_NO_CLIENT_ENV_VARS: "1" },
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
