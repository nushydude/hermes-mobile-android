import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const baseURL = "http://127.0.0.1:4173";

export default defineConfig({
  testDir: ".",
  outputDir: resolve(root, ".artifacts/web-test-results"),
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    ...devices["Pixel 7"],
    baseURL,
    actionTimeout: 8_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command: "node tools/web/expo.mjs export && node tools/web/serve.mjs",
    cwd: root,
    url: baseURL,
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
