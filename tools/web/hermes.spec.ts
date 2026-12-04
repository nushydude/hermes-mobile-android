import { expect, test as base } from "@playwright/test";

const test = base.extend<{ offlineOnly: void }>({
  offlineOnly: [
    async ({ context, page, baseURL }, use) => {
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(error.stack ?? error.message));
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      await context.route("**/*", (route) => {
        const url = route.request().url();
        if (new URL(url).origin === baseURL) return route.continue();
        problems.push(`Unexpected network request: ${url}`);
        return route.abort();
      });
      await context.routeWebSocket("**/*", (socket) => {
        problems.push(`Unexpected WebSocket: ${socket.url()}`);
        void socket.close();
      });
      await use();
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

test("filters text and image drafts and finds failed work", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Drafts, 2 sessions" }).click();
  await expect(page.getByRole("button", { name: /Open Design review.*draft saved/ })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Open Travel planning.*draft saved/ }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Release notes/ })).toHaveCount(0);

  await page.getByRole("radio", { name: "Needs you, 1 sessions" }).click();
  await expect(page.getByRole("button", { name: /Open Release notes.*needs you/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Design review/ })).toHaveCount(0);
});

test("keeps an edited chat draft when navigating to Home and back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(message).toHaveValue("Review the proposed layout");
  await message.fill("Review the preview on a narrow screen");
  await page.getByRole("button", { name: "Back to sessions" }).click();
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(message).toHaveValue("Review the preview on a narrow screen");
});

test("omits earlier history controls in a short conversation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(page.getByText("What would you like to review?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load earlier" })).toHaveCount(0);
  await expect(page.getByTestId("history-header")).toHaveCount(0);
});

test("removes earlier history controls after the final page and preserves the reconnect warning", async ({
  page,
}) => {
  await page.goto("/?scenario=transcript-history");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const earlier = page.getByRole("button", { name: "Load earlier" });
  await expect(earlier).toBeVisible();
  await earlier.click();
  await expect(page.getByText("The original brief.")).toBeVisible();
  await expect(earlier).toHaveCount(0);
  await expect(page.getByTestId("history-header")).toHaveCount(0);

  await page.getByRole("button", { name: "Back to sessions" }).click();
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  await expect(page.getByText("Some live text is unavailable after reconnecting.")).toBeVisible();
  await expect(earlier).toHaveCount(0);
});

test("controls typed reply playback without disturbing the composer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const strip = page.getByTestId("typed-reply-audio");
  const stop = page.getByRole("button", { name: "Stop reply audio" });
  await expect(strip).toHaveCount(0);
  await input.fill("Read this reply");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Preparing reply audio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause reply audio" })).toHaveCount(0);
  await expect(stop).toBeVisible();
  const preparingStopBounds = await stop.boundingBox();

  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-audio", { detail: "ready" })),
  );
  await expect(page.getByText("Reading reply aloud")).toBeVisible();
  const pause = page.getByRole("button", { name: "Pause reply audio" });
  const rowBounds = await strip.boundingBox();
  const pauseBounds = await pause.boundingBox();
  const stopBounds = await stop.boundingBox();
  expect(rowBounds?.height).toBe(48);
  expect(pauseBounds?.width).toBeGreaterThanOrEqual(48);
  expect(pauseBounds?.height).toBeGreaterThanOrEqual(48);
  expect(stopBounds?.width).toBeGreaterThanOrEqual(48);
  expect(stopBounds?.height).toBeGreaterThanOrEqual(48);
  expect(pauseBounds!.x + pauseBounds!.width).toBeLessThanOrEqual(stopBounds!.x);
  expect(stopBounds!.x + stopBounds!.width).toBeLessThanOrEqual(320);
  expect(stopBounds!.x).toBe(preparingStopBounds!.x);

  const playingStatus = page.getByText("Reading reply aloud");
  await playingStatus.evaluate((label) => (label.style.fontSize = "48px"));
  expect((await strip.boundingBox())!.height).toBeGreaterThan(48);
  expect((await stop.boundingBox())!.x).toBe(stopBounds!.x);
  await playingStatus.evaluate((label) => label.style.removeProperty("font-size"));

  await input.fill("Unsent draft");
  await input.focus();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-audio", { detail: "finish" })),
  );
  await expect(strip).toHaveCount(0);
  await expect(input).toHaveValue("Unsent draft");
  await expect(input).toBeFocused();

  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Preparing reply audio")).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-audio", { detail: "ready" })),
  );
  await pause.click();
  await expect(page.getByText("Reply audio paused")).toBeVisible();
  expect((await stop.boundingBox())!.x).toBe(stopBounds!.x);
  const resume = page.getByRole("button", { name: "Resume reply audio" });
  await expect(resume).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Reading reply aloud")).toBeVisible();
  await stop.focus();
  await page.keyboard.press("Enter");
  await expect(strip).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add image" })).toBeFocused();
});

test("drops stopped, failed and unowned typed reply audio", async ({ page }) => {
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const strip = page.getByTestId("typed-reply-audio");
  const send = async () => {
    await input.fill("Synthetic message");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText("Preparing reply audio")).toBeVisible();
  };
  const audio = async (detail: string) =>
    page.evaluate(
      (action) => window.dispatchEvent(new CustomEvent("hermes-fixture-audio", { detail: action })),
      detail,
    );

  await send();
  await page.getByRole("button", { name: "Stop reply audio" }).click();
  await audio("ready");
  await expect(strip).toHaveCount(0);
  await send();
  await audio("fail");
  await expect(strip).toHaveCount(0);
  await send();
  await audio("ready");
  await page.getByRole("button", { name: "Pause reply audio" }).click();
  await expect(page.getByText("Reply audio paused")).toBeVisible();
  await page.getByRole("button", { name: "Stop reply audio" }).click();
  await expect(strip).toHaveCount(0);

  await send();
  const visibility = (value: "hidden" | "visible") =>
    page.evaluate((state) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  await visibility("hidden");
  await expect(strip).toHaveCount(0);
  await visibility("visible");
  await audio("ready");
  await expect(strip).toHaveCount(0);

  await send();
  await page.getByRole("button", { name: "Read this reply aloud" }).click();
  const voiceSheet = page.getByRole("dialog");
  await expect(voiceSheet.getByRole("heading", { name: "Read this reply" })).toBeVisible();
  await expect(strip).toHaveCount(0);
  await voiceSheet.getByRole("button", { name: "End voice" }).last().click();
  await expect(voiceSheet).toHaveCount(0);
  await audio("ready");
  await expect(strip).toHaveCount(0);

  await send();
  await page.getByRole("button", { name: "Back to sessions" }).click();
  await audio("ready");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(strip).toHaveCount(0);
});

test("does not read typed replies when the preference is off", async ({ page }) => {
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  await page.getByRole("switch", { name: "Read typed replies aloud" }).click();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("Silent reply");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
  await expect(page.getByTestId("typed-reply-audio")).toHaveCount(0);
});

test("shows a stored Desktop pin in filtered results and opens the saved turns", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Search sessions" }).fill("Design review");
  const pinned = page.getByRole("button", { name: /Open Design review, pinned/ });
  await expect(pinned.getByText("Pinned", { exact: true })).toBeVisible();
  await pinned.click();
  await expect(page.getByText(/^Let['’]s review the design\.$/)).toBeVisible();
  await expect(page.getByText("What would you like to review?", { exact: true })).toBeVisible();
});

test("keeps out-of-inventory local work visible and opens it for recovery", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?scenario=recovery");
  await page.getByRole("radio", { name: "Drafts, 4 sessions" }).click();
  const localDrafts = page.getByRole("button", { name: /Open Local work.*draft saved/ });
  await expect(localDrafts).toHaveCount(2);
  await expect(localDrafts.filter({ hasText: "1 image" })).toHaveCount(1);
  await localDrafts.filter({ hasText: "A saved local draft" }).click();
  await expect(page.getByText(/its session is not in the loaded gateway list/)).toBeVisible();
  await page.getByRole("button", { name: "Copy draft" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("A saved local draft");
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
  await page.getByRole("button", { name: "Back to sessions" }).click();
  await page.getByRole("radio", { name: "Needs you, 2 sessions" }).click();
  await expect(page.getByRole("button", { name: /Open Local work.*needs you/ })).toBeVisible();
});

test("opens all Settings tabs at a narrow phone width and returns to chats", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  for (const name of ["Connection", "Place visits", "About", "Chats"]) {
    const tab = page.getByRole("tab", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(page.getByRole("textbox", { name: "Search sessions" })).toBeVisible();
});

test("shows pending automatic readings and clears the recovery state after retry", async ({
  page,
}) => {
  await page.goto("/?scenario=places&recovery=sync");
  await expect(page.getByText("Recording needs attention", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry readings upload" })).toBeVisible();
  await page.getByRole("button", { name: "Retry readings upload" }).click();
  await expect(page.getByRole("button", { name: "Check reading status" })).toBeVisible();
  await expect(page.getByText("Recording needs attention", { exact: true })).toHaveCount(0);
});

test("honors cancel before pausing and allows explicit re-enabling", async ({ page }) => {
  await page.goto("/?scenario=places");
  const pause = page.getByRole("button", { name: "Pause automatic stops" });
  const enable = page.getByRole("button", { name: "Enable automatic stops" });

  page.once("dialog", (dialog) => dialog.dismiss());
  await pause.click();
  await expect(pause).toBeVisible();
  await expect(enable).toHaveCount(0);

  page.once("dialog", (dialog) => dialog.accept());
  await pause.click();
  await expect(enable).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await enable.click();
  await expect(pause).toBeVisible();
});

test("shows pairing recovery and gates recording when Dashboard is unpaired", async ({ page }) => {
  await page.goto("/?scenario=places&recovery=pairing");
  await expect(page.getByText("Pair Home Dashboard to enable automatic stops.")).toBeVisible();
  await expect(page.getByText(/^Paired(?: ·|$)/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Enable automatic stops" })).toHaveCount(0);
  await page.getByRole("button", { name: "Pair again", exact: true }).click();
  await expect(page.getByText("Pairing is unavailable in the browser preview.")).toBeVisible();
});

test("requires both location grants and a separate recording consent", async ({ page }) => {
  await page.goto("/?scenario=places&recovery=permission");
  const automatic = page.getByRole("heading", { name: "Automatic stops" }).locator("xpath=../..");
  const enable = automatic.getByRole("button", { name: "Enable automatic stops" });
  await expect(enable).toHaveCount(0);
  await automatic.getByRole("button", { name: "Allow precise location" }).click();
  await expect(enable).toHaveCount(0);

  page.once("dialog", (dialog) => dialog.accept());
  await automatic.getByRole("button", { name: "Allow background location" }).click();
  await expect(enable).toBeVisible();
  await expect(automatic.getByText("Recording off", { exact: true })).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await enable.click();
  await expect(automatic.getByText("Recording on", { exact: true })).toBeVisible();
});

test("reports capture recovery separately from upload and retains recording consent", async ({
  page,
}) => {
  await page.goto("/?scenario=places&recovery=capture");
  await expect(page.getByText("Recording needs attention", { exact: true })).toBeVisible();
  await expect(page.getByText(/Location capture did not start/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry readings upload" })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry location capture" }).click();
  await expect(page.getByRole("button", { name: "Retry location capture" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pause automatic stops" })).toBeVisible();
});

test("explains terminal TLS upload failure and displays an explicit retry", async ({ page }) => {
  await page.goto("/?scenario=places&recovery=tls");
  await expect(
    page.getByText(/secure connection to Home Dashboard could not be verified/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry location capture" })).toHaveCount(0);
  await page.getByRole("button", { name: "Retry readings upload" }).click();
  await expect(
    page.getByText(/secure connection to Home Dashboard could not be verified/),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check reading status" })).toBeVisible();
});

test("keeps Settings touch targets at least 48 pixels at a narrow phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=places");
  const placeAction = page.getByRole("button", { name: "Pause automatic stops" });
  const back = page.getByRole("button", { name: "Back to chats" });
  for (const control of [placeAction, back]) {
    await expect(control).toBeVisible();
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(48);
    expect(bounds.height).toBeGreaterThanOrEqual(48);
  }
  await page.getByRole("tab", { name: "Connection" }).click();
  const modes = page
    .getByRole("radiogroup", { name: "Background monitor mode" })
    .getByRole("radio");
  await expect(modes).toHaveCount(3);
  for (const control of await modes.all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(48);
    expect(bounds.height).toBeGreaterThanOrEqual(48);
    await control.click();
    await expect(control).toHaveAttribute("aria-checked", "true");
  }
});
