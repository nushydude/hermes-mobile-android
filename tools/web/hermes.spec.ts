import { expect, test as base, type Locator, type Page } from "@playwright/test";

const test = base.extend<{ offlineOnly: void }>({
  offlineOnly: [
    async ({ context, page, baseURL }, use) => {
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(error.stack ?? error.message));
      page.on("console", (message) => {
        // The `broken-chat` fixture throws this on purpose.
        if (message.text().includes("Synthetic rendering error")) return;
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
  await page.getByRole("radio", { name: "Drafts, 2 chats" }).click();
  await expect(page.getByRole("button", { name: /Open Design review.*draft: / })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Travel planning.*draft: / })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Release notes/ })).toHaveCount(0);

  await page.getByRole("radio", { name: "Needs you, 1 chat" }).click();
  await expect(page.getByRole("button", { name: /Open Release notes.*needs you/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Open Design review/ })).toHaveCount(0);
});

test("keeps an edited chat draft when navigating to Home and back", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(message).toHaveValue("Review the proposed layout");
  await message.fill("Review the preview on a narrow screen");
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(message).toHaveValue("Review the preview on a narrow screen");
});

test("copies a chat into a new one from Context X-Ray", async ({ page }) => {
  await page.goto("/?offline");
  await openDesign(page);
  await page.getByRole("button", { name: "Context X-Ray" }).click();
  const branch = page.getByRole("button", { name: "Branch into a new chat" });
  await branch.click();
  const failed = page.getByRole("dialog").filter({ hasText: "Could not branch this chat" });
  await expect(failed).toContainText("the new chat may be there already");
  await failed.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("heading", { name: "Context X-Ray" })).toBeVisible();
  await afterDoubleTapTime(page);
  await doubleTapSpot(page, branch);
  await expect(
    page.getByRole("button", { name: /^Chat settings for Design review #2/ }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(page.getByRole("button", { name: /^Open Design review/ })).toHaveCount(2);
});

test("shares a chat as a file, without passwords unless the owner says so", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).asked = [];
    addEventListener("hermes-fixture-export", (event) =>
      (window as any).asked.push((event as CustomEvent).detail),
    );
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?offline");
  await openDesign(page);
  await page.getByRole("button", { name: /^Chat settings for Design review/ }).click();
  const sheet = page.getByRole("dialog");
  const share = sheet.getByRole("button", { name: "Share as a file" });
  await share.click();
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await share.click();
  await expect(sheet.getByText("Hermes is not reachable")).toHaveCount(0);
  await sheet.getByRole("switch", { name: "Replace passwords and keys" }).click();
  await expect(sheet.getByText(/^Passwords and keys from this chat will be/)).toBeVisible();
  await share.click(); // the connection drops again
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await share.click();
  const read = (name: string) => page.evaluate((key) => (window as any)[key], name);
  const file = {
    kind: "file",
    name: expect.stringMatching(/^Design review \d{4}-.*\.md$/),
    mime: "text/markdown",
    payload: "The whole chat",
  };
  await expect.poll(() => read("__hermesOutboundShares")).toEqual([file, file]);
  expect(await read("asked")).toEqual([
    { session_id: "design", format: "md", redact: true },
    { session_id: "design", format: "md", redact: false },
  ]);
  await expectUsableControls(page);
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

  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  await expect(page.getByText("Some live text is unavailable after reconnecting.")).toBeVisible();
  await expect(earlier).toHaveCount(0);
});

/** A deliberate tap comes later than the second tap of a double tap, which the app ignores. */
const afterDoubleTapTime = (page: Page) => page.waitForTimeout(650);
/** Two taps on one spot, far enough apart for another button to take the first one's place. */
async function doubleTapSpot(page: Page, button: Locator) {
  const box = (await button.boundingBox())!;
  const spot = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await page.mouse.click(...spot);
  await page.waitForTimeout(150);
  await page.mouse.click(...spot);
}

test("controls typed reply playback without disturbing the composer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const strip = page.getByTestId("typed-reply-audio");
  const stop = page.getByRole("button", { name: "Stop reply audio" });
  await expect(strip).toHaveCount(0);
  await input.fill("Read this reply");
  // Voice takes the place of Send, so the second tap must do nothing.
  await doubleTapSpot(page, page.getByRole("button", { name: "Send message" }));
  await expect(page.getByText("Preparing reply audio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Talk in this chat" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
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

  await afterDoubleTapTime(page);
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
  await expect(page.getByRole("button", { name: "Add to message" })).toBeFocused();
});

test("keeps the screen on only while a reply is read aloud", async ({ page }) => {
  await page.addInitScript(() => {
    const locks = { held: 0 };
    Object.assign(window, { locks });
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async () => {
          locks.held++;
          return { release: async () => locks.held-- };
        },
      },
    });
  });
  const held = () => page.evaluate(() => (window as any).locks.held);
  const audio = (detail: string) =>
    page.evaluate(
      (value) => window.dispatchEvent(new CustomEvent("hermes-fixture-audio", { detail: value })),
      detail,
    );
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  expect(await held()).toBe(0);
  for (const end of ["finish", "stop"]) {
    await afterDoubleTapTime(page);
    await input.fill("Read this reply");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect.poll(held).toBe(1);
    await audio("ready");
    await page.getByRole("button", { name: "Pause reply audio" }).click();
    await expect.poll(held).toBe(0);
    await page.getByRole("button", { name: "Resume reply audio" }).click();
    await expect.poll(held).toBe(1);
    if (end === "stop") await page.getByRole("button", { name: "Stop reply audio" }).click();
    else await audio("finish");
    await expect.poll(held).toBe(0);
  }

  const sheet = page.getByRole("dialog");
  await page.getByRole("button", { name: "Read this reply aloud" }).last().click();
  await expect(sheet.getByRole("heading", { name: "Read this reply" })).toBeVisible();
  expect(await held()).toBe(0);
  await sheet.getByRole("button", { name: "Read reply", exact: true }).click();
  await expect.poll(held).toBe(1);
  await sheet.getByRole("button", { name: "End voice" }).last().click();
  await expect.poll(held).toBe(0);

  // With this setting, Android can turn the screen off and the reading goes on.
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  await page.getByRole("switch", { name: "Keep reading when screen locks" }).click();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await input.fill("Read this reply");
  await page.getByRole("button", { name: "Send message" }).click();
  await audio("ready");
  await expect(page.getByRole("button", { name: "Pause reply audio" })).toBeVisible();
  expect(await held()).toBe(0);
});

test("drops stopped, failed and unowned typed reply audio", async ({ page }) => {
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const strip = page.getByTestId("typed-reply-audio");
  const send = async () => {
    await input.fill("Synthetic message");
    await afterDoubleTapTime(page);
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
  await page.getByRole("button", { name: "Back to chats" }).click();
  await audio("ready");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(strip).toHaveCount(0);
});

test("does not read typed replies when the preference is off", async ({ page }) => {
  await page.goto("/?scenario=typed-audio");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  const names = page.getByRole("switch", { name: "Show chat names" });
  await expect(names).not.toBeChecked();
  await names.click();
  await expect(names).toBeChecked();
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
  await page.getByRole("textbox", { name: "Search chats" }).fill("Design review");
  const pinned = page.getByRole("button", { name: /Open Design review,.* pinned/ });
  await expect(pinned.getByText("Pinned", { exact: true })).toBeVisible();
  await pinned.click();
  await expect(page.getByText(/^Let['’]s review the design\.$/)).toBeVisible();
  await expect(page.getByText("What would you like to review?", { exact: true })).toBeVisible();
});

test("keeps out-of-inventory local work visible and opens it for recovery", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?scenario=recovery");
  await page.getByRole("radio", { name: "Drafts, 4 chats" }).click();
  const localDrafts = page.getByRole("button", { name: /Open Local work.*draft: / });
  await expect(localDrafts).toHaveCount(2);
  await expect(localDrafts.filter({ hasText: "1 image" })).toHaveCount(1);
  await localDrafts.filter({ hasText: "A saved local draft" }).click();
  await expect(page.getByText(/Hermes does not list its chat/)).toBeVisible();
  await page.getByRole("button", { name: "Copy draft" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("A saved local draft");
  await expect(page.getByRole("button", { name: "Send message" })).toBeDisabled();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("radio", { name: "Needs you, 2 chats" }).click();
  await expect(page.getByRole("button", { name: /Open Local work.*needs you/ })).toBeVisible();
});

test("opens a chat's actions from a button and names all that its row shows", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", {
      name: "Open Design review, draft: Review the proposed layout, pinned, hermes",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Actions for Design review" }).click();
  await expect(page.getByRole("button", { name: "Rename" })).toBeVisible();
});

/** Fails for a control without a role or a label, or smaller than a finger needs. */
async function expectUsableControls(page: Page) {
  const problems = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("body *")]
        .filter(
          (el) =>
            el.checkVisibility() &&
            (el.tabIndex === 0 ||
              el.getAttribute("aria-disabled") === "true" ||
              // Text that can be pressed gets only this. A switch has it around its control.
              (getComputedStyle(el).cursor === "pointer" &&
                !el.querySelector("input, [role]") &&
                getComputedStyle(el.parentElement!).cursor !== "pointer")),
        )
        // The browser version of a dialog marks its start and end with these.
        .filter((el) => el.getAttribute("role") !== "presentation")
        // A message is one stop for a screen reader and has its own buttons. A link in a sentence is as
        // high as its line.
        .filter(
          (el) => !el.querySelector('[aria-label="Copy message"], [aria-label="Copy sent text"]'),
        )
        .filter(
          (el) => el.getAttribute("role") !== "link" || getComputedStyle(el).display !== "inline",
        )
        .map((el) => {
          const { width, height } = el.getBoundingClientRect();
          const field = /^(INPUT|TEXTAREA)$/.test(el.tagName);
          const label = el.getAttribute("aria-label") ?? el.innerText.trim();
          return {
            label: label || el.outerHTML.slice(0, 200),
            small:
              width < 47.5 || height < 47.5 ? `${Math.round(width)}x${Math.round(height)}` : "",
            unnamed: !label,
            noRole: !field && !el.getAttribute("role"),
          };
        })
        .filter(({ small, unnamed, noRole }) => small || unnamed || noRole),
    );
  await expect.poll(problems).toEqual([]);
}
/** How a drawn colour stands out from the surface behind it, as WCAG measures it. */
const drawnContrast = (target: Locator, property: "color" | "borderTopColor") =>
  target.evaluate((el, property) => {
    const parts = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
    const blend = ([r, g, b, a = 1]: number[], back: number[]) =>
      [r, g, b].map((part, at) => part * a + back[at] * (1 - a));
    const layers: Element[] = [];
    for (let at: Element | null = property === "color" ? el : el.parentElement; at;)
      (layers.unshift(at), (at = at.parentElement));
    const back = layers.reduce(
      (below, at) => blend(parts(getComputedStyle(at).backgroundColor), below),
      [255, 255, 255],
    );
    const [r, g, b, a = 1] = parts(getComputedStyle(el)[property]);
    const front = blend([r, g, b, a * Number(getComputedStyle(el).opacity)], back);
    const [dark, light] = [front, back]
      .map((color) => {
        const [r, g, b] = color
          .map((part) => part / 255)
          .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      })
      .sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  }, property);
const openDesign = (page: Page) =>
  page.getByRole("button", { name: /^Open Design review/ }).click();

test("gives every control on Home and its sheets a role, a label and room for a finger", async ({
  page,
}) => {
  await page.goto("/?scenario=approvals");
  await expectUsableControls(page);
  await page.getByRole("button", { name: /Open attention inbox/ }).click();
  await expect(page.getByRole("button", { name: "Open chat for Travel planning" })).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Design review" }).click();
  await expect(page.getByRole("button", { name: "Rename" })).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("button", { name: "Rename" }).click();
  await expectUsableControls(page);

  await page.goto("/?scenario=since-you-left");
  await page.getByRole("button", { name: "Open catch-up briefing" }).click();
  await expect(page.getByRole("button", { name: "Mark reviewed" })).toBeVisible();
  await expectUsableControls(page);

  await page.clock.install();
  await page.goto("/?scenario=token-rejected");
  await expect(page.getByRole("button", { name: /Open Design review/ })).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(page.getByRole("button", { name: "Open connection setup" })).toBeVisible();
  await expectUsableControls(page);
  await page.clock.resume();

  await page.goto("/");
  await page.getByRole("button", { name: "New chat" }).click();
  await page.getByRole("button", { name: /^Model/ }).click();
  await expect(page.getByRole("radio", { name: /Gateway default model/ })).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/");
  await page.getByRole("button", { name: "Open Ops" }).click();
  await expect(page.getByRole("button", { name: "Refresh ops" })).toBeVisible();
  await expectUsableControls(page);
});

test("gives every control in a chat a role, a label and room for a finger", async ({ page }) => {
  await page.goto("/?scenario=queued-edit");
  await openDesign(page);
  await expect(page.getByRole("button", { name: "Cancel. Draft the agenda" })).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("textbox", { name: "Message", exact: true }).fill("/");
  await expect(page.getByRole("button", { name: "/help" })).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/?scenario=approvals");
  await openDesign(page);
  await expect(page.getByRole("button", { name: /^Needs your response/ })).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/?scenario=long-output");
  await openDesign(page);
  await expect(page.getByRole("button", { name: "Copy code" }).first()).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("button", { name: "Changes" }).click();
  await expect(page.getByRole("button", { name: "Copy diff" })).toBeVisible();
  await expectUsableControls(page);
  // Line numbers stand on the colours of added, removed and unchanged lines.
  const lineNumbers = page.getByRole("dialog").getByText(/^\s*\d+(\s+\d+)?\s*$/);
  await expect(lineNumbers.first()).toBeVisible();
  const measured = await Promise.all(
    (await lineNumbers.all()).slice(0, 40).map(async (number) => ({
      row: await number.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor),
      contrast: await drawnContrast(number, "color"),
    })),
  );
  expect(new Set(measured.map(({ row }) => row)).size).toBe(3);
  expect(Math.min(...measured.map(({ contrast }) => contrast))).toBeGreaterThan(4.5);

  await page.goto("/?scenario=review-cue");
  await openDesign(page);
  await page.getByRole("button", { name: "3 skills updated. Show details" }).click();
  await expectUsableControls(page);
  await page.getByRole("button", { name: "Context X-Ray" }).click();
  await expect(page.getByRole("heading", { name: "Context X-Ray" })).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/?scenario=markdown-images");
  await openDesign(page);
  await expect(page.getByRole("button", { name: /^Load external image/ }).first()).toBeVisible();
  await expectUsableControls(page);

  await page.goto("/");
  await openDesign(page);
  await page.getByRole("button", { name: /^Chat settings for/ }).click();
  await expect(page.getByRole("switch", { name: /^Show reasoning/ })).toBeVisible();
  await expectUsableControls(page);
  const field = page.getByRole("textbox", { name: "Chat title" });
  expect(await drawnContrast(field, "borderTopColor")).toBeGreaterThan(3);
});

test("keeps a chat that did not start on Home until it is empty and discarded", async ({
  page,
}) => {
  await page.goto("/?scenario=not-started");
  const row = page.getByRole("button", {
    name: /^Open New chat, not started, needs you, draft: Plan the release, saved on this phone/,
  });
  await expect(row).toContainText("Not started");
  await expect(row).toContainText("Plan the release");
  await row.click();
  await expect(page.getByText("Could not start this chat: Gateway busy")).toBeVisible();
  // A message cannot be queued for a chat that the gateway does not know.
  await expect(page.getByRole("button", { name: "Talk in this chat" })).toBeDisabled();
  await page.getByRole("button", { name: "Back to chats" }).click();

  await row.click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("Plan the release");
  // The preview has no native confirmation, which Discard shows while the chat holds text.
  await page.getByRole("textbox", { name: "Message" }).fill("");
  await page.getByRole("button", { name: "Discard chat" }).click();
  await expect(page.getByRole("textbox", { name: "Search chats" })).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("Stop is beside the message box, in view on a small screen, and one tap stops once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 420 });
  await page.goto("/?scenario=steer");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  const stop = page.getByRole("button", { name: "Stop turn" });
  const at = async (target: Locator) => (await target.boundingBox())!;
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(stop).toBeInViewport({ ratio: 1 });
  const [stopAt, inputAt] = [await at(stop), await at(input)];
  expect(stopAt.x + stopAt.width).toBeLessThanOrEqual(inputAt.x);
  expect(inputAt.width).toBeGreaterThan(120);
  // Suggestions, which take the space above the message box, leave it where it is.
  await input.fill("/");
  await expect(page.getByRole("button", { name: "/help" })).toBeVisible();
  await expect(stop).toBeInViewport({ ratio: 1 });
  expect(await at(stop)).toEqual(stopAt);
  await input.fill("");
  await afterDoubleTapTime(page);
  await stop.click();
  await expect(stop).toHaveCount(0);
});

test("Stop stays in view and ignores a double tap while a queued message is edited", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 420 });
  await page.goto("/?scenario=queued-edit");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  await page.getByRole("button", { name: /^Edit/ }).last().click();
  const stop = page.getByRole("button", { name: "Stop turn" });
  await expect(stop).toBeInViewport({ ratio: 1 });
  const cancel = page.getByRole("button", { name: "Cancel edit" });
  await afterDoubleTapTime(page);
  await cancel.click();
  await stop.click(); // the second tap of a double tap
  await expect(cancel).toHaveCount(0);
  await expect(stop).toBeVisible();
  await afterDoubleTapTime(page);
  await stop.click();
  await expect(stop).toHaveCount(0);
});

test("takes back or repeats the last turn from a message or with a command", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const answer = page.getByText("What would you like to review?");
  const sheet = page.getByRole("dialog");
  await answer.click({ delay: 700 });
  // The button that confirms comes up in the same place.
  await afterDoubleTapTime(page);
  await doubleTapSpot(page, sheet.getByRole("button", { name: "Undo last turn…" }));
  await expect(sheet.getByRole("button", { name: "Undo turn" })).toBeEnabled();
  await expect(answer).toBeVisible();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Try again…" }).click();
  await expect(sheet.getByText("Let's review the design.")).toBeVisible();
  await expect(sheet.getByText(/may do a step twice/)).toBeVisible();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Send again" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(answer).toHaveCount(0);
  const second = page.getByText("Synthetic second answer.");
  await expect(second).toBeVisible();

  await input.fill("Also check the colours.");
  await second.click({ delay: 700 });
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Undo last turn…" }).click();
  // Hermes begins to work, and then the answer to that is there.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-wake", { detail: "Task done." })),
  );
  await expect(sheet.getByText(/^Not possible now/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Undo turn" })).toBeDisabled();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Undo last turn…" }).click();
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Undo turn" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await expect(input).toHaveValue("Let's review the design.\n\nAlso check the colours.");
});

test("typed /undo puts the last message in place of the command", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("/undo");
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(input).toHaveValue("Let's review the design.");
  await expect(page.getByText("What would you like to review?")).toHaveCount(0);
});

test("offers no undo while Hermes works", async ({ page }) => {
  await page.goto("/?scenario=steer");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  await page.getByText("Looking at the layout now").click({ delay: 700 });
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Undo|Try again/ })).toHaveCount(0);
});

test("the result of a slash command shows from its first line, also with little space", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 592 }); // a phone with its keyboard open
  await page.goto("/?scenario=steer");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("/status");
  await expect(page.getByRole("button", { name: "/help" })).toBeVisible();
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: /^Send|^Queue/ }).click();
  const title = page.getByText("/status", { exact: true });
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Tokens  1,200")).toBeInViewport();
  await expect(input).not.toBeFocused();
  // What belongs to the message box is at the end, and shows again when the owner types.
  await input.fill("/");
  await expect(page.getByRole("button", { name: "/help" })).toBeInViewport();
});

test("the result of a slash command stays in its chat until it is dismissed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const run = async (command: string) => {
    await input.fill(command);
    await afterDoubleTapTime(page);
    await page.getByRole("button", { name: "Send message" }).click();
  };
  await run("/status");
  await expect(page.getByText("Tokens  1,200")).toContainText("Restart Hermes to use it.");
  await expect(input).toHaveValue("");
  await run("/status");
  await expect(page.getByRole("button", { name: "Dismiss /status" })).toHaveCount(1);
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /^Open Design review/ }).click();
  await page.getByRole("button", { name: "Dismiss /status" }).click();
  await expect(page.getByText("Tokens  1,200")).toHaveCount(0);

  await run("/unknown");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Could not send" })).toBeVisible();
  await expect(dialog.getByText("Unavailable in the browser preview")).toBeVisible();
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(input).toHaveValue("/unknown");
});

test("finds a command by what it does and keeps what is typed", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?offline");
  await openDesign(page);
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const sheet = page.getByRole("dialog");
  await input.fill("Oslo in May");
  await page.getByRole("button", { name: "Add to message" }).click();
  await expect(sheet.getByRole("heading", { name: "Add to message" })).toBeVisible();
  await expectUsableControls(page);
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: /^Command or skill/ }).click();
  // The connection drops for a moment.
  await expect(sheet.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect(sheet.getByRole("button", { name: /^\/status\. Show session/ })).toBeVisible();
  // Hermes refuses this one from a phone.
  await expect(sheet.getByRole("button", { name: /^\/clear/ })).toHaveCount(0);
  const search = sheet.getByRole("textbox", { name: "Search commands" });
  await search.fill("nothing like this");
  await expect(sheet.getByText("No command matches.")).toBeVisible();
  await search.fill("plan a trip");
  await expect(sheet.getByRole("button", { name: /^\// })).toHaveCount(1);
  await expectUsableControls(page);
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: /^\/trip-planner/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(input).toHaveValue("/trip-planner Oslo in May");
  await expect(input).toBeFocused();

  // A slash alone leads to the same list, and Back returns to the chat.
  await input.fill("/");
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "All commands" }).click();
  await expect(sheet.getByRole("heading", { name: "Commands" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(input).toHaveValue("/");
});

test("adds a file of the chat's folder with @", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await openDesign(page);
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await input.fill("Compare this");
  await page.getByRole("button", { name: "Add to message" }).click();
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: /^File or folder on the PC/ }).click();
  await expect(input).toHaveValue("Compare this @");
  await expect(input).toBeFocused();
  await expect(page.getByRole("button", { name: "README.md" })).toBeVisible();
  await expect(page.getByRole("button", { name: "@diff. git diff" })).toBeVisible();
  // Only the desktop app can use these.
  await expect(page.getByRole("button", { name: /^@hermes/ })).toHaveCount(0);
  await expectUsableControls(page);
  await page.keyboard.type("do");
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "docs/. dir" }).click();
  await expect(input).toHaveValue("Compare this @folder:docs/");
  await expect(page.getByRole("button", { name: "This folder. docs/" })).toBeVisible();
  await page.getByRole("button", { name: "Trip notes.md" }).click();
  await expect(input).toHaveValue("Compare this @file:`docs/Trip notes.md` ");
  await expect(page.getByRole("button", { name: "This folder. docs/" })).toHaveCount(0);

  // In the middle of a text, and not in a mail address.
  await input.fill("Ask me@do");
  await page.waitForTimeout(400);
  await expect(page.getByRole("button", { name: "docs.ts. src" })).toHaveCount(0);
  await input.fill("Read  first");
  await input.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(5, 5));
  await page.keyboard.type("@doc");
  await page.getByRole("button", { name: "docs.ts. src" }).click();
  await expect(input).toHaveValue("Read @file:src/docs.ts first");
});

test("saves a prompt, changes it, uses it and deletes it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await openDesign(page);
  const input = page.getByRole("textbox", { name: "Message", exact: true });
  const sheet = page.getByRole("dialog");
  const openPrompts = async () => {
    await afterDoubleTapTime(page);
    await page.getByRole("button", { name: "Add to message" }).click();
    await afterDoubleTapTime(page);
    await sheet.getByRole("button", { name: /^Saved prompt/ }).click();
    await expect(sheet.getByRole("heading", { name: "Saved prompts" })).toBeVisible();
    await afterDoubleTapTime(page);
  };
  await input.fill("Summarize my mail");
  await openPrompts();
  await expect(sheet.getByText(/^Save here what you often ask/)).toBeVisible();
  await expectUsableControls(page);
  await sheet.getByRole("button", { name: "Save what is typed now" }).click();
  const field = sheet.getByRole("textbox", { name: "Prompt" });
  await expect(field).toHaveValue("Summarize my mail");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Save what is typed now" })).toHaveCount(0);

  // Leaving a changed text asks first.
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Edit: Summarize my mail" }).click();
  await field.fill("Summarize my mail in five lines");
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog").filter({ hasText: "Discard this text?" });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(field).toHaveValue("Summarize my mail in five lines");
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expectUsableControls(page);
  await afterDoubleTapTime(page);
  await sheet.getByRole("button", { name: "Summarize my mail in five lines", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(input).toHaveValue("Summarize my mail\nSummarize my mail in five lines");
  await expect(input).toBeFocused();

  await openPrompts();
  await sheet.getByRole("button", { name: /^Edit: / }).click();
  await sheet.getByRole("button", { name: "Delete" }).click();
  await page
    .getByRole("dialog")
    .filter({ hasText: "Delete this prompt?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(sheet.getByText(/^Save here what you often ask/)).toBeVisible();
});

test("keeps an unfinished prompt when a notification opens another chat", async ({ page }) => {
  await page.goto("/?scenario=destination-share");
  await openDesign(page);
  const sheet = page.getByRole("dialog");
  const field = sheet.getByRole("textbox", { name: "Prompt" });
  const openPrompts = async () => {
    await afterDoubleTapTime(page);
    await page.getByRole("button", { name: "Add to message" }).click();
    await afterDoubleTapTime(page);
    await sheet.getByRole("button", { name: /^Saved prompt/ }).click();
    await afterDoubleTapTime(page);
  };
  await openPrompts();
  await sheet.getByRole("button", { name: "Save what is typed now" }).click();
  await field.fill("Compare both layouts");
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-switch-session", { detail: "travel" })),
  );
  await expect(sheet).toHaveCount(0);
  // It stays when the menu closes from another page, and when the chat closes.
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Add to message" }).click();
  await afterDoubleTapTime(page);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  await openPrompts();
  await expect(field).toHaveValue("Compare both layouts");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    sheet.getByRole("button", { name: "Compare both layouts", exact: true }),
  ).toBeVisible();
});

test("Home marks a chat that gets no updates", async ({ page }) => {
  await page.goto("/?scenario=no-updates");
  await expect(
    page.getByRole("button", { name: /^Open Travel planning, no live updates/ }),
  ).toContainText("No live updates");
  await expect(page.getByText("No live updates", { exact: true })).toHaveCount(1);
});

test("a rejected token offers Retry and connection setup on Home and in a chat", async ({
  page,
}) => {
  await page.clock.install();
  const openSetup = async () => {
    await page.getByRole("button", { name: "Open connection setup" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/^Connection setup is unavailable/)).toBeVisible();
    await dialog.getByRole("button", { name: "OK" }).click();
  };
  await page.goto("/?scenario=token-rejected");
  await expect(page.getByRole("button", { name: /Open Design review/ })).toBeVisible();
  // Connection problems stay hidden for the first ten seconds.
  await page.clock.fastForward(10_000);
  await expect(page.getByText(/^Token rejected\. Retry, or set up/)).toBeVisible();
  await openSetup();

  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(page.getByText("Token rejected", { exact: true })).toBeVisible();
  await openSetup();
  await page.getByRole("button", { name: "Retry connection" }).click();
  await expect(page.getByText("Token rejected", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open connection setup" })).toHaveCount(0);
});

test("lists what was not sent before a gateway is replaced or erased", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/?scenario=setup");
  await expect(page.getByText("Connected to preview.invalid")).toBeVisible();

  await page.getByRole("textbox", { name: "Gateway HTTPS address" }).fill("https://new-pc.invalid");
  await page.getByRole("textbox", { name: "Gateway token" }).fill("wrong");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByRole("heading", { name: "Replace preview.invalid?" })).toBeVisible();
  await expect(page.getByText("Draft: Review the proposed layout")).toBeVisible();
  await expect(page.getByText("Travel planning")).toBeVisible();
  await expect(page.getByRole("button", { name: "Keep and connect" })).toBeDisabled();
  await page.getByRole("button", { name: "Erase and connect" }).click();
  await expect(page.getByText("The gateway rejected this token.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("Connected to preview.invalid")).toBeVisible();

  await page.getByRole("button", { name: "Erase. old-pc.invalid" }).click();
  await expect(page.getByText(/^Not sent/)).toHaveCount(0);
  await page.getByRole("button", { name: "Erase", exact: true }).click();
  await expect(page.getByText("Saved from other gateways")).toHaveCount(0);

  await page.getByRole("button", { name: "Disconnect and erase…" }).click();
  await expect(page.getByText("Draft: Review the proposed layout")).toBeVisible();
  await page.getByRole("button", { name: "Disconnect and erase", exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);

  await page.getByRole("textbox", { name: "Gateway HTTPS address" }).fill("https://new-pc.invalid");
  await page.getByRole("textbox", { name: "Gateway token" }).fill("good");
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
});

test("checks what is entered, and asks before a scanned code connects", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=setup");
  const problem = (text: string) => page.getByRole("dialog").filter({ hasText: text });
  const close = (text: string, button = "OK") =>
    problem(text).getByRole("button", { name: button, exact: true }).click();
  const address = page.getByRole("textbox", { name: "Gateway HTTPS address" });
  const token = page.getByRole("textbox", { name: "Gateway token" });
  const test = page.getByRole("button", { name: "Test connection" });
  await test.click();
  await close("Check connection details");
  await address.fill("http://preview.invalid");
  await token.fill("good");
  await test.click();
  await close("Check connection details");
  await expect(token).toHaveValue("good");

  const scan = async (code: unknown) => {
    await page.getByRole("button", { name: "Scan setup QR code" }).click();
    await expect(page.getByRole("button", { name: "Cancel scan" })).toBeVisible();
    await page.evaluate(
      (text) =>
        void globalThis.dispatchEvent(new CustomEvent("hermes-fixture-scan", { detail: text })),
      typeof code === "string" ? code : JSON.stringify(code),
    );
    await expect(page.getByRole("button", { name: "Cancel scan" })).toHaveCount(0);
  };
  const code = { version: 1, baseUrl: "https://preview.invalid", token: "wrong" };
  await scan("https://preview.invalid");
  await close("Invalid setup code");
  await scan(code);
  await expectUsableControls(page);
  await close("Connect to this PC?preview.invalid", "Cancel");
  // Connecting with this token fails at once and says so.
  await page.waitForTimeout(300);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await scan(code);
  await close("Connect to this PC?preview.invalid", "Connect");
  await close("The gateway rejected this token.");

  // The question for another PC has its name too, and is the only one.
  await scan({ ...code, baseUrl: "https://new-pc.invalid" });
  await expect(page.getByRole("heading", { name: "Replace preview.invalid?" })).toBeVisible();
  await expect(page.getByText(/^You are about to connect to new-pc.invalid/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await scan({ ...code, token: "good" });
  await close("Connect to this PC?preview.invalid", "Connect");
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
});

test("scrolls wide tables and code sideways, and shows long tool output in parts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/?scenario=long-output");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  /** The nearest box around the text that scrolls sideways. */
  const scroller = (text: string) =>
    page.getByText(text, { exact: true }).evaluate((element) => {
      let box: HTMLElement | null = element as HTMLElement;
      while (box && !["auto", "scroll"].includes(getComputedStyle(box).overflowX))
        box = box.parentElement;
      return box && { width: box.clientWidth, content: box.scrollWidth };
    });
  const wide = (await scroller("Slowest request"))!;
  expect(wide.width).toBeLessThan(330);
  expect(wide.content).toBeGreaterThan(wide.width + 100);
  // The cells of a column line up, and a word is not broken.
  const left = async (text: string) =>
    (await page.getByText(text, { exact: true }).boundingBox())!.x;
  expect(await left("Owner")).toBeCloseTo(await left("Platform"), 0);
  expect(await left("Owner")).toBeCloseTo(await left("Web"), 0);
  const height = async (text: string) =>
    (await page.getByText(text, { exact: true }).boundingBox())!.height;
  expect(await height("Region")).toBe(await height("Errors"));
  const narrow = (await scroller("2"))!;
  expect(narrow.content).toBe(narrow.width);

  const code = page.getByText(/^const report/);
  const wrapped = (await code.boundingBox())!.height;
  await expect(page.getByRole("button", { name: "Copy code" })).toHaveCount(2);
  await page.getByRole("button", { name: "Scroll long lines" }).click();
  expect((await code.boundingBox())!.height).toBeLessThan(wrapped / 2);
  await page.getByRole("button", { name: "Wrap long lines" }).click();
  expect((await code.boundingBox())!.height).toBe(wrapped);

  await expect(page.getByText(/__line 59__/)).toHaveCount(1);
  await expect(page.getByText(/__line 60__/)).toHaveCount(0);
  await page.getByRole("button", { name: "Show more (4,940 lines not shown)" }).click();
  await expect(page.getByText(/__line 459__/)).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Show more (4,540 lines not shown)" })).toHaveCount(
    1,
  );
  // Find shows the part that has the match, and not all before it. The part stays afterwards.
  await page.getByRole("button", { name: "Find in chat" }).click();
  await page.getByRole("textbox", { name: "Find in loaded messages" }).fill("line 1234_");
  await expect(page.getByText("line 1234_", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(page.getByText(/__line 1234__/)).toHaveCount(1);
  await expect(page.getByText(/__line 800__/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Show more/ })).toHaveText([
    "Show more (400 lines not shown)",
    "Show more (3,740 lines not shown)",
  ]);
  await page.getByRole("button", { name: "Show more (400 lines not shown)" }).click();
  await expect(page.getByText(/__line 800__/)).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^Show more/ })).toHaveCount(1);
});

test("lists every file of a long diff and draws its lines in parts", async ({ page }) => {
  await page.goto("/");
  await page.getByText("Travel planning", { exact: true }).click();
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByText("6 files, 1,800 lines added, 1,800 removed.")).toBeVisible();
  await expect(page.getByText(/first 5,424 of 5,464 lines/)).toBeVisible();
  const file = (index: number, action: string) =>
    page.getByRole("button", {
      name: `${action} diff for src/file${index}.ts, 300 added, 300 removed`,
    });
  for (const index of [0, 1]) await expect(file(index, "Collapse")).toHaveCount(1);
  for (const index of [2, 3, 4, 5]) await expect(file(index, "Expand")).toHaveCount(1);
  await expect(page.getByText("row 0", { exact: true })).toHaveCount(6);

  await file(1, "Collapse").click();
  await expect(page.getByText("row 0", { exact: true })).toHaveCount(3);
  await expect(page.getByText("row 200", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Show 500 more lines (701 not shown). src/file0.ts" })
    .click();
  await expect(page.getByText("row 200", { exact: true })).toHaveCount(3);
  await expect(page.getByText("row 299", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Show the last 201 lines. src/file0.ts" }).click();
  await expect(page.getByText("row 299", { exact: true })).toHaveCount(3);
  await expect(page.getByRole("button", { name: /^Show / })).toHaveCount(0);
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
  await expect(page.getByRole("textbox", { name: "Search chats" })).toBeVisible();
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

  const answer = (name: string) => page.getByRole("dialog").getByRole("button", { name }).click();

  await pause.click();
  await answer("Cancel");
  await expect(pause).toBeVisible();
  await expect(enable).toHaveCount(0);

  await pause.click();
  await answer("Pause");
  await expect(enable).toBeVisible();

  await enable.click();
  await answer("Enable");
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

  const answer = (name: string) => page.getByRole("dialog").getByRole("button", { name }).click();
  await automatic.getByRole("button", { name: "Allow background location" }).click();
  await answer("Continue");
  await expect(enable).toBeVisible();
  await expect(automatic.getByText("Recording off", { exact: true })).toBeVisible();

  await enable.click();
  await answer("Enable");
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

test("tells on Home that location uploads stopped, until solved or dismissed", async ({ page }) => {
  await page.goto("/?recovery=sync");
  const automatic = page.getByText("Automatic stops: uploads stopped");
  const places = page.getByText("Saved places: uploads stopped");
  await expect(automatic).toBeVisible();
  await expect(places).toBeVisible();
  await page
    .getByRole("button", { name: "Dismiss. Saved places: uploads stopped", exact: true })
    .click();
  await expect(places).toHaveCount(0);
  await page.getByRole("button", { name: "Open Place Visits" }).click();
  await page.getByRole("button", { name: "Retry readings upload" }).click();
  await expect(page.getByRole("button", { name: "Check reading status" })).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(automatic).toHaveCount(0);
  // The other problem is still there, and stays dismissed.
  await expect(places).toHaveCount(0);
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

async function longPress(
  page: import("@playwright/test").Page,
  locator: import("@playwright/test").Locator,
) {
  const box = (await locator.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
}

test("shares a selected destination without surrounding commentary and keeps edits temporary", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=destination-share");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(composer).toHaveValue("Review the proposed layout");

  // Long-press the prose message and select only the address substring.
  const proseMessage = page.getByText(/Great coffee spot: Café de Flore/);
  await longPress(page, proseMessage);
  await expect(page.getByRole("heading", { name: "Message" })).toBeVisible();

  // Existing message Share still works unchanged.
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __hermesOutboundShares?: unknown[] }).__hermesOutboundShares,
      ),
    )
    .toEqual([
      {
        kind: "share",
        payload:
          "Great coffee spot: Café de Flore, 172 Bd Saint-Germain, 75006 Paris before our review!",
      },
    ]);

  // Reopen, go to Select text, highlight only the address, and open Share destination…
  await longPress(page, proseMessage);
  await page.getByRole("button", { name: "Select text", exact: true }).click();
  const selectBox = page.getByRole("textbox", { name: "Message text to select" });
  const address = "Café de Flore, 172 Bd Saint-Germain, 75006 Paris";
  await selectBox.focus();
  await selectBox.evaluate((el, target) => {
    const input = el as HTMLTextAreaElement;
    const start = input.value.indexOf(target);
    input.setSelectionRange(start, start + target.length);
    document.dispatchEvent(new Event("selectionchange"));
  }, address);

  await page.getByRole("button", { name: "Share destination…" }).click();
  await expect(page.getByRole("heading", { name: "Share destination" })).toBeVisible();

  const expectedMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  const preview = page.getByTestId("destination-share-preview");
  await expect(preview).toHaveText(expectedMapUrl);

  // Confirm narrow-width fit and 48px touch targets.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const label of ["Share", "Copy", "Open in Maps", "Cancel"]) {
    const bounds = (await page.getByRole("button", { name: label, exact: true }).boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(48);
  }

  // Copy copies the exact preview.
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expectedMapUrl);

  // Switch to Address text and edit temporarily; preview updates byte-for-byte.
  await page.getByRole("radio", { name: "Address text" }).click();
  await expect(preview).toHaveText(address);
  await page.getByRole("textbox", { name: "Destination to share" }).fill(`${address}, France`);
  await expect(preview).toHaveText(`${address}, France`);

  // Simulate dismissal (user cancelled share sheet) -> stays open, no error, no false delivery claim.
  await page.evaluate(() => {
    (
      window as unknown as {
        __hermesOutboundShareStub?: { shareText: () => Promise<{ outcome: "dismissed" }> };
      }
    ).__hermesOutboundShareStub = {
      shareText: async () => ({ outcome: "dismissed" }),
    };
  });
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Share destination" })).toBeVisible();
  await expect(page.getByTestId("destination-share-error")).toHaveCount(0);

  // Wait past the rapid-tap cooldown, then verify rapid double-tap only launches once.
  await page.waitForTimeout(650);
  await page.evaluate(() => {
    let resolveShare!: (value: { outcome: "shared" }) => void;
    (
      window as unknown as {
        __resolveTestShare?: () => void;
        __hermesOutboundShareStub?: { shareText: () => Promise<{ outcome: "shared" }> };
      }
    ).__hermesOutboundShareStub = {
      shareText: () =>
        new Promise((resolve) => {
          resolveShare = resolve;
        }),
    };
    (window as unknown as { __resolveTestShare?: () => void }).__resolveTestShare = () =>
      resolveShare({ outcome: "shared" });
  });

  const shareButton = page.getByRole("button", { name: "Share", exact: true });
  await shareButton.click();
  await shareButton.click({ force: true }).catch(() => {});
  await page.evaluate(() =>
    (window as unknown as { __resolveTestShare?: () => void }).__resolveTestShare?.(),
  );
  await expect(page.getByRole("heading", { name: "Share destination" })).toHaveCount(0);

  const shares = await page.evaluate(
    () =>
      (
        window as unknown as {
          __hermesOutboundShares?: Array<{ kind: string; payload: string; dialogTitle?: string }>;
        }
      ).__hermesOutboundShares ?? [],
  );
  // 1 existing Share + 1 dismissed Share destination + 1 completed Share destination (rapid second tap ignored).
  expect(shares).toHaveLength(3);
  expect(shares[2]).toEqual({
    kind: "share",
    payload: `${address}, France`,
    dialogTitle: "Share destination",
  });

  // Composer draft and original message remain untouched.
  await expect(composer).toHaveValue("Review the proposed layout");
  await expect(proseMessage).toBeVisible();
});

test("requires choosing among multiple locations, supports Open in Maps, and blocks stale shares on chat switch", async ({
  page,
}) => {
  await page.goto("/?scenario=destination-share");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  const multiMessage = page.getByText(/Two options for dinner:/);
  await longPress(page, multiMessage);
  await page.getByRole("button", { name: "Share destination…" }).click();

  // Share is disabled until one of the multiple locations is explicitly chosen.
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
  await expect(page.getByTestId("destination-share-error")).toContainText(
    "Choose one of the detected locations",
  );

  // Choosing the supplied public map link shares it as-is without a format toggle.
  await page.getByRole("radio", { name: /Opera House/ }).click();
  await expect(page.getByTestId("destination-share-preview")).toHaveText(
    "https://maps.app.goo.gl/opera123",
  );
  await expect(page.getByText("Public map link — shared as-is.")).toBeVisible();

  // Choosing explicit coordinates restores the format toggle and supports Open in Maps.
  await page.getByRole("radio", { name: "-33.8568, 151.2153" }).click();
  const expectedCoordUrl = "https://www.google.com/maps/search/?api=1&query=-33.8568%2C151.2153";
  await expect(page.getByTestId("destination-share-preview")).toHaveText(expectedCoordUrl);
  await page.getByRole("button", { name: "Open in Maps", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Share destination" })).toHaveCount(0);

  const records = await page.evaluate(
    () =>
      (window as unknown as { __hermesOutboundShares?: Array<{ kind: string; payload: string }> })
        .__hermesOutboundShares ?? [],
  );
  expect(records).toEqual([{ kind: "open_maps", payload: expectedCoordUrl }]);

  // Changing conversations while the destination sheet is open closes it and prevents stale sharing.
  const directLinkMessage = page.getByText(/Direct link:/);
  await longPress(page, directLinkMessage);
  await page.getByRole("button", { name: "Share destination…" }).click();
  await expect(page.getByTestId("destination-share-preview")).toHaveText(
    "https://maps.app.goo.gl/direct999",
  );
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-switch-session", { detail: "travel" })),
  );
  await expect(page.getByRole("heading", { name: "Share destination" })).toHaveCount(0);
});

test("renders dark-theme markdown blockquotes, inline code, links, and tables with readable contrast", async ({
  page,
}) => {
  await page.goto("/?scenario=markdown");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  const quotedText = page.getByText("Use the ");
  await expect(quotedText).toBeVisible();
  // A command can stand in plain text, and it is copied as it is drawn.
  await expect(
    page.getByText('Run git checkout -- it\'s.md, then say "done" (c)...'),
  ).toBeVisible();
  await expect(page.getByText("https://pc.invalid/it's--here", { exact: true })).toBeVisible();

  const assistantColors = await quotedText.evaluate((el) => {
    const textColor = getComputedStyle(el).color;
    let node: HTMLElement | null = el.parentElement;
    let blockquoteBg = "";
    let blockquoteBorderLeft = "";
    while (node) {
      const style = getComputedStyle(node);
      if (parseFloat(style.borderLeftWidth) >= 3) {
        blockquoteBg = style.backgroundColor;
        blockquoteBorderLeft = style.borderLeftColor;
        break;
      }
      node = node.parentElement;
    }
    return { textColor, blockquoteBg, blockquoteBorderLeft };
  });

  // Assistant blockquote must use dark recessed surface (#141B1F) and accent border (#B7E8CB), not #F5F5F5.
  expect(assistantColors.blockquoteBg).toBe("rgb(20, 27, 31)");
  expect(assistantColors.blockquoteBorderLeft).toBe("rgb(183, 232, 203)");
  expect(assistantColors.textColor).toBe("rgb(243, 244, 236)");

  const inlineCodeColors = await page
    .getByText("agent-message-board", { exact: true })
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return { color: style.color, backgroundColor: style.backgroundColor };
    });
  expect(inlineCodeColors.color).toBe("rgb(183, 232, 203)");
  expect(inlineCodeColors.backgroundColor).toBe("rgb(43, 56, 62)");

  const linkColor = await page
    .getByText("Board guide", { exact: true })
    .evaluate((el) => getComputedStyle(el).color);
  expect(linkColor).toBe("rgb(183, 232, 203)");

  const userQuotedText = page.getByText("Quoted user note with ");
  await expect(userQuotedText).toBeVisible();
  const userColors = await userQuotedText.evaluate((el) => {
    const textColor = getComputedStyle(el).color;
    let node: HTMLElement | null = el.parentElement;
    let blockquoteBg = "";
    while (node) {
      const style = getComputedStyle(node);
      if (parseFloat(style.borderLeftWidth) >= 3) {
        blockquoteBg = style.backgroundColor;
        break;
      }
      node = node.parentElement;
    }
    return { textColor, blockquoteBg };
  });
  expect(userColors.blockquoteBg).toBe("rgb(179, 220, 208)");
  expect(userColors.textColor).toBe("rgb(26, 55, 41)");
});

test("opens a link only when its text says where it leads, or after asking", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (globalThis as any).opened = opened;
    globalThis.open = ((url: string) => (opened.push(url), null)) as typeof globalThis.open;
  });
  const opened = () => page.evaluate(() => (globalThis as any).opened as string[]);
  await page.goto("/?scenario=markdown");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  await page.getByRole("link", { name: "example.invalid/board", exact: true }).click();
  expect(await opened()).toEqual(["https://example.invalid/board"]);
  await page.waitForTimeout(650); // a second tap this soon does nothing

  // An address on its own is a link, and the name of a file is not.
  await page.getByRole("link", { name: "https://pc.invalid/a_b_c", exact: true }).click();
  expect((await opened()).splice(1)).toEqual(["https://pc.invalid/a_b_c"]);
  await page.evaluate(() => void (globalThis as any).opened.splice(1));
  await expect(page.getByText(/README\.md/)).toBeVisible();
  await expect(page.getByRole("link", { name: /README/ })).toHaveCount(0);
  // Decoded, this would say "аpple" with a Cyrillic letter.
  const written = page.getByRole("link", { name: "https://xn--pple-43d.invalid/a%20b" });
  await expect(written).toHaveText("https://xn--pple-43d.invalid/a%20b");
  await page.waitForTimeout(650);

  const bank = page.getByRole("link", { name: "your bank" });
  await bank.dblclick();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("other.invalid", { exact: true })).toBeVisible();
  await expect(sheet.getByText("https://user@other.invalid/login")).toBeVisible();
  expect(await opened()).toHaveLength(1);
  await page.waitForTimeout(650);
  await sheet.getByRole("button", { name: "Open link" }).click();
  await expect(sheet).toHaveCount(0);
  expect((await opened())[1]).toBe("https://user@other.invalid/login");

  await page.getByRole("link", { name: "the notes" }).click();
  await expect(sheet.getByText("docs/my notes.md")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Copy address" })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Open/ })).toHaveCount(0);
  expect(await opened()).toHaveLength(2);
});

test("Home says when the ntfy server on the PC does not answer for a while", async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?alerts=down");
  await expect(page.getByRole("button", { name: /Open Design review/ })).toBeVisible();
  const notice = page.getByRole("heading", { name: "PC alerts are not arriving" });
  await page.clock.fastForward(100_000);
  await expect(notice).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(notice).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("button", { name: /^Open connection settings/ }).click();
  await expect(page.getByText("PC alerts (ntfy)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /^Dismiss/ }).click();
  await expect(notice).toHaveCount(0);

  // Without Hermes, the alerts are not the problem to solve.
  await page.goto("/?alerts=down&scenario=token-rejected");
  await expect(page.getByRole("button", { name: /Open Design review/ })).toBeVisible();
  await page.clock.fastForward(200_000);
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await page.getByRole("button", { name: "Retry connection" }).click();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(notice).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(notice).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(notice).toBeVisible();
});

/** The browser has no text size setting that the app follows. Later text needs another call. */
const doubleText = (page: Page) =>
  page.evaluate(() => {
    const sizes = [...document.querySelectorAll<HTMLElement>("*:not([data-doubled])")].map((el) => {
      const { fontSize, lineHeight } = getComputedStyle(el);
      return [el, parseFloat(fontSize) * 2, parseFloat(lineHeight) * 2] as const;
    });
    for (const [el, size, line] of sizes) {
      el.dataset.doubled = "";
      el.style.fontSize = `${size}px`;
      if (line) el.style.lineHeight = `${line}px`;
    }
  });

test("keeps a third of the space for messages with a long queue, large text and a keyboard", async ({
  page,
}) => {
  const height = 592; // what is left of a 412 x 892 phone above the keyboard
  await page.setViewportSize({ width: 412, height });
  await page.goto("/?scenario=queued-edit&many=1");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  const queue = page.getByRole("button", { name: /5 queued messages/ });
  await expect(queue).toBeVisible();
  await expect(page.getByText(/^Queued: /)).toHaveCount(0);
  await queue.click();
  await expect(page.getByText(/^Queued: /)).toHaveCount(5);
  const banner = page.getByText("Browser preview · synthetic data"); // not on a phone
  await banner.evaluate((el) => (el.style.display = "none"));
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  const list = page.getByTestId("chat-messages");
  const expectSpace = async (input: Locator) => {
    await expect.poll(async () => (await box(list)).height).toBeGreaterThan(height / 3);
    const { y, height: inputHeight } = await box(input);
    expect(y + inputHeight).toBeLessThanOrEqual(height);
  };
  await doubleText(page);
  await expectSpace(page.getByRole("textbox", { name: "Message" }));
  // The queue scrolls in what is left. Its last message shows, not only the button that opened it.
  await expect(page.getByText("Queued: Print the plan")).toBeInViewport();

  await page.getByRole("button", { name: /^Edit/ }).last().click();
  const edit = page.getByRole("textbox", { name: "Queued message" });
  await doubleText(page);
  await expectSpace(edit);
  await edit.fill(Array.from({ length: 8 }, (_, n) => `Line ${n + 1}`).join("\n"));
  await doubleText(page);
  await expectSpace(edit);
  await expect(page.getByRole("button", { name: "Cancel edit" })).toBeInViewport();
});

test("keeps a third of the space for messages below a tall notice with large text", async ({
  page,
}) => {
  const height = 592;
  await page.setViewportSize({ width: 412, height });
  await page.goto("/?scenario=not-started");
  await page.getByRole("button", { name: /^Open New chat, not started/ }).click();
  await page
    .getByText("Browser preview · synthetic data")
    .evaluate((el) => (el.style.display = "none"));
  await doubleText(page);
  const list = page.getByTestId("chat-messages");
  await expect.poll(async () => (await list.boundingBox())!.height).toBeGreaterThan(height / 3);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeInViewport({ ratio: 1 });
  // The rest of the notice is a scroll away.
  const discard = page.getByRole("button", { name: "Discard chat" });
  await expect(discard).not.toBeInViewport({ ratio: 1 });
  await discard.scrollIntoViewIfNeeded();
  await expect(discard).toBeInViewport({ ratio: 1 });
});

test("Back closes one step at a time in Chat, Home, Settings and Ops", async ({ page }) => {
  const back = () =>
    page.evaluate(() => void globalThis.dispatchEvent(new Event("hermes-fixture-back")));
  const sheet = page.getByRole("dialog");
  const longPress = (name: RegExp) =>
    page.getByRole("button", { name }).click({ button: "left", delay: 700 });

  await page.goto("/?scenario=approvals");
  const search = page.getByRole("textbox", { name: "Search chats" });
  await search.fill("design");
  await back();
  await expect(search).toHaveValue("");

  // Chat: a confirmation, Find, and a step inside the message sheet.
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await afterDoubleTapTime(page); // the last check arrives and can move the answers
  await page.getByRole("button", { name: "Always allow…" }).click();
  await page.getByRole("button", { name: "Find in chat" }).click();
  const find = page.getByRole("textbox", { name: "Find in loaded messages" });
  await expect(find).toBeVisible();
  await back();
  await expect(find).toHaveCount(0);
  await expect(page.getByText("Always allow commands like this?")).toBeVisible();
  await back();
  await expect(page.getByText("Always allow commands like this?")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await back();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveCount(0);

  await page.goto("/");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await page.getByText("What would you like to review?").click({ delay: 700 });
  await sheet.getByRole("button", { name: "Select text" }).click();
  await expect(sheet.getByRole("heading", { name: "Select text" })).toBeVisible();
  // While a sheet is open, Android tells the sheet and not the app. Escape does the same here.
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("heading", { name: "Message" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await back();

  // Home: steps inside two sheets.
  await page.getByRole("button", { name: "New chat" }).click();
  await sheet.getByRole("button", { name: /Workspace/ }).click();
  await expect(sheet.getByRole("heading", { name: "Choose workspace" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("heading", { name: "New chat" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await longPress(/Open Travel planning/);
  await sheet.getByRole("button", { name: "Rename" }).click();
  await sheet.getByRole("textbox", { name: "Chat title" }).fill("Trip");
  await sheet.getByRole("button", { name: "Save" }).click();
  // The preview refuses it, and the sheet opens again at that step.
  await expect(sheet.getByText("Unavailable in the browser preview")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet.getByRole("heading", { name: "Chat options" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  for (const [open, title] of [
    ["Settings", "Settings"],
    ["Open Ops", "Ops"],
  ]) {
    await page.getByRole("button", { name: open, exact: true }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await back();
    await expect(search).toBeVisible();
  }

  await page.goto("/?scenario=places");
  await page.getByRole("button", { name: "Add my current place" }).click();
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeVisible();
  await back();
  await expect(cancel).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add my current place" })).toBeVisible();
  await back();
  await expect(search).toBeVisible();

  await page.goto("/?scenario=steer");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await page.getByRole("button", { name: "Enter steer mode" }).click();
  await back();
  await expect(page.getByRole("button", { name: "Enter steer mode" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
});

test("supports hybrid action-first and type-first Steer UX without empty-params errors", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=steer");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  const input = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", "Message Hermes…");

  const enterSteer = page.getByRole("button", { name: "Enter steer mode" });
  await expect(enterSteer).toBeVisible();
  await enterSteer.click();

  const cancelSteer = page.getByRole("button", { name: "Cancel steer mode" });
  await expect(cancelSteer).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("placeholder", "Steer current turn…");

  await input.fill("Keep the response concise");
  const composerSteer = page.getByRole("button", { name: "Steer current turn" });
  await expect(composerSteer).toBeVisible();
  await composerSteer.click();

  await expect(page.getByText("Steered: Keep the response concise")).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", "Message Hermes…");
  await expect(page.getByRole("button", { name: "Enter steer mode" })).toBeVisible();

  await input.fill("Focus on accessibility");
  const quickSteer = page.getByRole("button", { name: "Steer current turn" });
  await expect(quickSteer).toBeVisible();
  await afterDoubleTapTime(page);
  await quickSteer.click();

  await expect(page.getByText("Steered: Focus on accessibility")).toBeVisible();
  await expect(input).toHaveValue("");

  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Enter steer mode" }).click();
  await input.fill("Keep this draft");
  await page.getByRole("button", { name: "Cancel steer mode" }).click();
  await expect(input).toHaveValue("Keep this draft");
  await expect(input).toHaveAttribute("placeholder", "Message Hermes…");
  await expect(page.getByRole("button", { name: "Queue message" })).toBeVisible();

  await input.fill("");
  await page.getByRole("button", { name: "Enter steer mode" }).click();
  await input.fill("Turn finished draft");
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("hermes-fixture-steer", { detail: "complete" })),
  );
  await expect(input).toHaveValue("Turn finished draft");
  await expect(input).toHaveAttribute("placeholder", "Message Hermes…");
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
});

test("editing a queued message replaces it and keeps the draft", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=queued-edit");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  const message = page.getByRole("textbox", { name: "Message", exact: true });
  const edited = page.getByRole("textbox", { name: "Queued message", exact: true });
  const send = page.getByRole("button", { name: "Send edited message" });
  await expect(message).toHaveValue("Keep this draft");
  await expect(page.getByRole("button", { name: /^Edit\. / })).toHaveCount(2);

  // Cancel leaves the queue and the draft as they were.
  await page
    .getByRole("button", { name: /^Edit\. / })
    .first()
    .click();
  await expect(page.getByText("Editing queued message")).toBeVisible();
  await expect(edited).toBeFocused();
  await expect(edited).toHaveValue("Draft the agenda");
  await expect(page.getByRole("button", { name: /^Edit\. / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /steer/i })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Queue message" })).toHaveCount(0);
  await edited.fill("Something else");
  await page.getByRole("button", { name: "Cancel edit" }).click();
  await expect(message).toHaveValue("Keep this draft");
  await expect(page.getByText("Queued: Draft the agenda")).toBeVisible();
  await afterDoubleTapTime(page);

  // Sending replaces the message, once, and refuses empty text.
  await page
    .getByRole("button", { name: /^Edit\. / })
    .first()
    .click();
  await edited.fill("  ");
  await expect(send).toBeDisabled();
  await edited.fill("Draft a short agenda");
  await doubleTapSpot(page, send);
  await expect(message).toHaveValue("Keep this draft");
  await expect(page.getByText(/^Queued: /)).toHaveText([
    "Queued: Book the room",
    "Queued: Draft a short agenda",
  ]);

  // The original starts during the edit. Nothing is sent until the owner chooses to.
  await afterDoubleTapTime(page);
  await page
    .getByRole("button", { name: /^Edit\. / })
    .first()
    .click();
  await edited.fill("Book the large room");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("hermes-fixture-queue-start")));
  await expect(page.getByText("This message has already left the queue")).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(edited).toHaveValue("Book the large room");
  await expect(page.getByText(/^Queued: /)).toHaveText(["Queued: Draft a short agenda"]);
  await page.getByRole("button", { name: "Send as new message" }).click();
  await expect(page.getByText(/^Queued: /)).toHaveText([
    "Queued: Draft a short agenda",
    "Queued: Book the large room",
  ]);
  await expect(message).toHaveValue("Keep this draft");

  // With an empty draft, voice takes the place of the edit's Send button.
  await message.fill("");
  await afterDoubleTapTime(page);
  await page
    .getByRole("button", { name: /^Edit\. / })
    .first()
    .click();
  await edited.fill("Draft a long agenda");
  await doubleTapSpot(page, send);
  await expect(message).toHaveValue("");
  await expect(page.getByText("Queued: Draft a long agenda")).toBeVisible();
  // Give the voice sheet time to open.
  await page.waitForTimeout(500);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Stop pauses the queue, and one tap resumes it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=queued-edit&offline&unsaved");
  await openDesign(page);
  const resume = page.getByRole("button", { name: "Resume queue" });
  const dialog = page.getByRole("dialog");
  await expect(page.getByText("Queued: Draft the agenda")).toBeVisible();
  await expect(resume).toHaveCount(0);
  await page.getByRole("button", { name: "Stop turn" }).click();
  await expect(dialog).toContainText("If it restarts on the PC, the queued messages run.");
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText(/^The queue is paused after a Stop\. These messages/)).toBeVisible();
  await expect(page.getByText("Queued: Draft the agenda")).toBeVisible();

  await afterDoubleTapTime(page);
  await resume.click();
  await expect(dialog.getByRole("heading", { name: "Could not resume" })).toBeVisible();
  await dialog.getByRole("button", { name: "OK" }).click();
  await afterDoubleTapTime(page);
  await resume.click();
  await expect(resume).toHaveCount(0);
  await expect(page.getByText("Queued: Draft the agenda")).toHaveCount(0);
  await expect(page.getByText("Queued: Book the room")).toBeVisible();
});

test("cancels, steers and discards queued messages", async ({ page }) => {
  const resolved: unknown[] = [];
  await page.exposeFunction("recordResolve", (detail: unknown) => resolved.push(detail));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-resolve", (event) =>
      (window as any).recordResolve((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=queued-edit&many&unknown&offline");
  await openDesign(page);
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");

  await page.getByRole("button", { name: "5 queued messages" }).click();

  // A failed cancel leaves the message in the queue and says so.
  await action("Cancel. Book the room").click();
  await expect(dialog.getByRole("heading", { name: "Could not cancel" })).toBeVisible();
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Queued: Book the room")).toBeVisible();
  await action("Cancel. Book the room").click();
  await expect(page.getByText("Queued: Book the room")).toHaveCount(0);
  await expect(page.getByText("Queued: Draft the agenda")).toBeVisible();

  await action("Steer. Invite the team").click();
  await expect(page.getByText("Steered: Invite the team")).toBeVisible();
  await expect(page.getByText("Queued: Invite the team")).toHaveCount(0);
  await expect(page.getByText("Queued: Draft the agenda")).toBeVisible();

  // Hermes may have started this one, so it is only removed after a second look.
  await expect(page.getByText("Delivery uncertain: Tell the team")).toBeVisible();
  const discard = action("Discard unknown. Tell the team");
  await discard.click();
  await expect(
    dialog.getByText("Hermes may already have started it.", { exact: false }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(discard).toBeVisible();
  expect(resolved).toEqual([]);
  await discard.click();
  await dialog.getByRole("button", { name: "Discard" }).click();
  await expect(discard).toHaveCount(0);
  expect(resolved).toEqual([{ session_id: "design", admission_id: "q9", execution_generation: 2 }]);

  // Hermes took this one just before the second try.
  await action("Cancel. Draft the agenda").click();
  await dialog.getByRole("button", { name: "OK" }).click();
  await action("Cancel. Draft the agenda").click();
  await expect(
    dialog.getByText("This message had just left the queue", { exact: false }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
    "Keep this draft",
  );
});

test("a code request shows what is typed and accepts a pasted code", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-secret", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.goto("/?scenario=secure-requests&code");
  await expect(page.getByRole("heading", { name: "2FA code requested" })).toBeVisible();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("example.test")).toBeVisible();
  await expect(dialog.getByText("Sent by text message.")).toBeVisible();
  await expect(dialog.getByText(/more waiting/)).toHaveCount(0);
  const code = page.getByLabel("2FA code requested for Design review");
  await expect(code).not.toHaveAttribute("type", "password");
  await page.evaluate(() => navigator.clipboard.writeText("  123 456\n"));
  await page.getByRole("button", { name: "Paste code" }).click();
  await expect(code).toHaveValue("123 456");
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([{ id: 3, value: "123 456" }]);
});

test("a withdrawn request does not pass its typing or taps to the next one", async ({ page }) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-secret", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.goto("/?scenario=secure-requests");
  const password = page.getByLabel("PC password requested for Design review");
  await expect(password).toBeFocused();
  await page.keyboard.type("first half");
  await page.evaluate(() => dispatchEvent(new Event("hermes-fixture-withdraw-secret")));
  await page.keyboard.type("second half");
  const secret = page.getByLabel("Secret requested for Travel planning");
  await expect(secret).toBeVisible();
  await expect(page.getByText(/^The earlier request was withdrawn/)).toBeVisible();
  await expect(secret).not.toBeFocused();
  await expect(secret).toHaveValue("");

  // The second tap of a double tap must not decline a request that has only just appeared.
  await page.goto("/?scenario=secure-requests");
  const decline = page.getByRole("button", { name: "Decline", exact: true });
  await expect(decline).toBeEnabled();
  await decline.dblclick();
  await expect(secret).toBeVisible();
  await expect(page.getByText(/^The earlier request was withdrawn/)).toHaveCount(0);
  await expect(decline).toBeEnabled();
  expect(answers).toEqual([{ id: 1, value: "" }]);
});

test("answers overlapping password and secret requests in order and names their chats", async ({
  page,
}) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-secret", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?scenario=secure-requests");
  await expect(page.getByRole("heading", { name: "PC password requested" })).toBeVisible();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Design review")).toBeVisible();
  await expect(dialog.getByText("sudo apt-get install --yes graphviz")).toBeVisible();
  await expect(dialog.getByText("1 more waiting")).toBeVisible();
  const password = page.getByLabel("PC password requested for Design review");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("type", "password");
  const submit = page.getByRole("button", { name: "Submit" });
  await expect(submit).toBeDisabled();
  await password.fill("not a real password");
  await submit.click();

  await expect(page.getByRole("heading", { name: "Secret requested" })).toBeVisible();
  await expect(dialog.getByText("Travel planning")).toBeVisible();
  await expect(dialog.getByText("MAPS_API_KEY")).toBeVisible();
  await expect(dialog.getByText("Needed to look up train times.")).toBeVisible();
  await expect(dialog.getByText(/more waiting/)).toHaveCount(0);
  const secret = page.getByLabel("Secret requested for Travel planning");
  await expect(secret).toHaveValue("");
  await expect(secret).toBeFocused();
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "Decline" }).click();
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([
    { id: 1, value: "not a real password" },
    { id: 2, value: "" },
  ]);
});

test("puts a password request aside to look at its chat, and declines all", async ({ page }) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-secret", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?scenario=secure-requests");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Decline all" })).toBeEnabled();
  await expectUsableControls(page);
  await dialog.getByRole("button", { name: "Show the chat" }).click();
  await expect(dialog).toHaveCount(0);
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Which package is this?");
  const waiting = page.getByText("PC password requested, 1 more waiting");
  await expect(waiting).toBeVisible();
  await expectUsableControls(page);
  // A sheet hides the screen behind it, so it shows the request too.
  await page.getByRole("button", { name: "Context X-Ray" }).click();
  await expect(dialog.getByText("PC password requested, 1 more waiting")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).last().click();
  // The owner may leave the app and come back for the request.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(dialog.getByText("sudo apt-get install --yes graphviz")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Show the chat" })).toBeEnabled();
  await afterDoubleTapTime(page);
  await dialog.getByRole("button", { name: "Show the chat" }).click();
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(dialog.getByText("sudo apt-get install --yes graphviz")).toBeVisible();
  expect(answers).toEqual([]);

  // Back does the same. The next request covers the app again.
  await afterDoubleTapTime(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => dispatchEvent(new Event("hermes-fixture-withdraw-secret")));
  await expect(dialog.getByText("MAPS_API_KEY")).toBeVisible();
  await expect(message).toHaveValue("Which package is this?");

  await page.goto("/?scenario=secure-requests");
  await afterDoubleTapTime(page);
  await dialog.getByRole("button", { name: "Decline all" }).click();
  await expect(dialog).toHaveCount(0);
  expect(answers).toEqual([
    { id: 1, value: "" },
    { id: 2, value: "" },
  ]);
});

test("condenses background skill updates into a subtle, dismissible cue", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=review-cue");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  // Collapsed subtle cue deduplicates skills and omits the old loud "Turn review" card.
  await expect(page.getByText("Turn review")).toHaveCount(0);
  const toggle = page.getByRole("button", { name: "3 skills updated. Show details" });
  await expect(toggle).toBeVisible();
  await expect(
    page.getByText("Skill 'blocked-page-recovery' patched", { exact: false }),
  ).toHaveCount(0);

  // Verify dark quiet border/surface instead of lavender card and zero horizontal overflow at 320px.
  const cueMetrics = await toggle.evaluate((el) => {
    let card: HTMLElement | null = el.parentElement;
    while (card && getComputedStyle(card).borderTopWidth === "0px") {
      card = card.parentElement;
    }
    const rect = (card ?? el).getBoundingClientRect();
    const bg = card ? getComputedStyle(card).backgroundColor : "";
    return { bg, right: rect.right, width: document.documentElement.clientWidth };
  });
  expect(cueMetrics.bg).toBe("rgb(20, 27, 31)");
  expect(cueMetrics.right).toBeLessThanOrEqual(cueMetrics.width);

  // Expanding reveals details and allows dismissing an individual entry.
  await toggle.click();
  await expect(page.getByRole("button", { name: "3 skills updated. Hide details" })).toBeVisible();
  const firstDetail = page.getByText(
    "Skill 'personal-computer-upgrade-assessment' patched · Skill 'blocked-page-recovery' patched",
  );
  await expect(firstDetail).toBeVisible();

  await page
    .getByRole("button", {
      name: "Dismiss Skill 'personal-computer-upgrade-assessment' patched · Skill 'blocked-page-recovery' patched",
    })
    .click();
  await expect(firstDetail).toHaveCount(0);
  await expect(page.getByRole("button", { name: "2 skills updated. Hide details" })).toBeVisible();

  // Dismissing the whole notice clears the cue completely.
  await page.getByRole("button", { name: "Dismiss skill update notice" }).click();
  await expect(page.getByRole("button", { name: /skills updated/ })).toHaveCount(0);

  // A subsequent update starts collapsed again as a single-skill subtle cue.
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("hermes-fixture-review-cue", {
        detail: "💾 Self-improvement review: Skill 'debian-install' patched",
      }),
    ),
  );
  await expect(
    page.getByRole("button", { name: "Skill updated: debian-install. Show details" }),
  ).toBeVisible();
});

test("blocks passive off-origin markdown images in messages and blockquotes with accessible placeholders", async ({
  page,
}) => {
  await page.goto("/?scenario=markdown-images");
  await page.getByRole("button", { name: /Open Design review/ }).click();

  await expect(
    page.getByText("External image hidden · offorigin.invalid", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("External image hidden · assets.offorigin.invalid", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("External image hidden · tracker.offorigin.invalid", { exact: true }),
  ).toBeVisible();

  await expect(page.getByText("Alt: Architecture diagram", { exact: true })).toBeVisible();
  await expect(page.getByText("Alt: Tracker pixel", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Load external image from offorigin.invalid",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Load external image from assets.offorigin.invalid",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Load external image from tracker.offorigin.invalid",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Open image link on assets.offorigin.invalid",
    }),
  ).toBeVisible();
  await expect(page.locator("img")).toHaveCount(0);
});

test("renders only the composer while typing, and only the live text while it streams", async ({
  page,
}) => {
  await page.goto("/?scenario=streaming");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(page.getByText("The design", { exact: true })).toBeVisible();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.click();
  const renders = () =>
    page.evaluate(() => (globalThis as any).hermesFixtureRenders() as Record<string, number>);
  const start = await renders();
  await input.pressSequentially("hello");
  const typed = await renders();
  expect(typed).toEqual({
    ...start,
    composer: start.composer + 5,
    message_input: typed.message_input,
  });

  const delta = (text: string) =>
    page.evaluate(
      (detail) => globalThis.dispatchEvent(new CustomEvent("hermes-fixture-delta", { detail })),
      text,
    );
  for (const word of [" has", " three", " parts."]) await delta(word);
  await expect(page.getByText("The design has three parts.", { exact: true })).toBeVisible();
  // The text field measures itself again shortly after typing.
  expect(await renders()).toEqual({
    ...typed,
    live_message: typed.live_message + 3,
    message_input: expect.any(Number),
  });

  // A reasoning or tool card is a row, and what then arrives for it draws that card only.
  const activity = (type: string, payload: object) =>
    page.evaluate(
      (detail) => globalThis.dispatchEvent(new CustomEvent("hermes-fixture-activity", { detail })),
      { type, session_id: "design", payload: { turn_id: "t1", ...payload } },
    );
  await activity("reasoning.delta", { text: "First the colours" });
  await activity("tool.start", { tool_call_id: "c1", name: "read_file" });
  expect((await renders()).timeline_item).toBe(typed.timeline_item); // hidden unless switched on
  await page.getByRole("button", { name: /^Chat settings for/ }).click();
  await page.getByRole("switch", { name: "Show reasoning and tool activity" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /reasoning/ }).click();
  await expect(page.getByText("First the colours", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // The list scrolls to its new end after it has grown, which draws the screen once more.
  let cards = await renders();
  await expect(async () => {
    const before = cards;
    await page.waitForTimeout(250);
    cards = await renders();
    expect(cards).toEqual(before);
  }).toPass();
  expect(cards.timeline_item).toBeGreaterThan(typed.timeline_item);
  await activity("reasoning.delta", { text: ", then the text." });
  await activity("tool.progress", { tool_call_id: "c1", message: "Reading", percent: 40 });
  await expect(page.getByText("First the colours, then the text.", { exact: true })).toBeVisible();
  await expect(page.getByText("40%")).toBeVisible();
  expect(await renders()).toEqual({ ...cards, message_input: expect.any(Number) });
  // What else changes on the screen leaves the messages as they are.
  await page.getByRole("button", { name: /^Background tasks/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const opened = await renders();
  expect(opened.chat_screen).toBeGreaterThan(cards.chat_screen);
  expect(opened.timeline_item).toBe(cards.timeline_item);
  await page.keyboard.press("Escape");

  // Home was mounted all along. It shows what was typed when it is back.
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(page.getByRole("button", { name: /Open Design review/ })).toContainText("hello");
  expect((await renders()).home).toBeGreaterThan(typed.home);
  await page.getByRole("button", { name: /Open Design review/ }).click();

  // Find also searches the text that is still streaming.
  await page.getByRole("button", { name: "Find in chat" }).click();
  await page.getByRole("textbox", { name: "Find in loaded messages" }).fill("appendix");
  await expect(page.getByText("No matches in loaded messages.")).toBeVisible();
  await delta(" See the appendix.");
  await expect(page.getByText(/^1 matching message/)).toBeVisible();
});

test("changes streamed code in place and colours it when it is complete", async ({ page }) => {
  await page.goto("/?scenario=streaming");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(page.getByText("The design", { exact: true })).toBeVisible();
  const delta = (text: string) =>
    page.evaluate(
      (detail) => globalThis.dispatchEvent(new CustomEvent("hermes-fixture-delta", { detail })),
      text,
    );
  await delta("\n\nLike this:\n\n```js\nconst parts = 1;");
  const code = page.getByText(/const parts = 1;/);
  await expect(code).toBeVisible();
  const first = await code.elementHandle();
  for (let line = 2; line < 40; line++) await delta(`\nconst parts${line} = ${line};`);
  await expect(code).toContainText("const parts39 = 39;");
  // One element holds all the code, and it is still the same one.
  expect(await first!.evaluate((el) => [el.isConnected, el.childElementCount])).toEqual([true, 0]);
  await delta("\n```\n\nThat is all.");
  await expect(page.getByText("That is all.")).toBeVisible();
  // It is coloured now, with one element for each change of colour.
  expect(await first!.evaluate((el) => [el.isConnected, el.childElementCount])).toEqual([
    true,
    39 * 4,
  ]);
  await expect(page.getByText("const", { exact: true }).first()).toHaveCSS(
    "color",
    "rgb(201, 167, 236)",
  );
});

test("says that chats are loading until Hermes has answered", async ({ page }) => {
  await page.goto("/?scenario=no-list");
  await expect(page.getByText("Loading your chats…")).toBeVisible();
  // Saved chats that a search hides are not still loading.
  await page.goto("/?scenario=no-list&saved=1");
  await expect(page.getByRole("button", { name: /Open Design review/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Search chats" }).fill("nothing like this");
  await expect(page.getByText("No chats match this filter.")).toBeVisible();
});

test("a chat that cannot be drawn offers a way back, and one bad message stays alone", async ({
  page,
}) => {
  await page.goto("/?scenario=broken-chat");
  const open = page.getByRole("button", { name: /Open Design review/ });
  await open.click();
  await expect(page.getByText("This chat stopped working")).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await open.click();
  await page.evaluate(() => ((globalThis as any).hermesFixtureRepaired = true));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Here is the summary.")).toBeVisible();
  await expect(page.getByText(/^This message could not be shown/)).toHaveCount(1);
});

test("scrolls to the last of 450 chats and finds one that is not loaded", async ({ page }) => {
  await page.goto("/?scenario=many-chats");
  const last = page.getByRole("button", { name: "Open The very first chat" });
  const search = page.getByRole("textbox", { name: "Search chats" });
  await expect(page.getByRole("button", { name: "Open Chat 1", exact: true })).toBeVisible();
  await search.fill("very fir");
  await expect(page.getByText("Also found in Hermes")).toBeVisible();
  await expect(last).toBeVisible();
  const more = page.getByText("Type more to find the others.", { exact: false });
  await expect(more).toHaveCount(0);
  await search.fill("chat 3");
  await expect(more).toBeVisible();
  // All that the search gave is loaded already.
  await search.fill("chat");
  await expect(page.getByText("The first matches are all in the list above.")).toBeVisible();
  await expect(more).toBeVisible();
  await search.fill("nothing like this");
  await expect(page.getByText("No older chats match.")).toBeVisible();
  await expect(more).toHaveCount(0);
  await search.fill("");
  await expect(last).toHaveCount(0);
  await page.getByRole("button", { name: "Open Chat 1", exact: true }).hover();
  await expect(async () => {
    await page.mouse.wheel(0, 20_000);
    await expect(last).toBeVisible({ timeout: 50 });
  }).toPass({ timeout: 20_000, intervals: [50] });
  await expect(page.getByRole("radio", { name: "All, 450 chats" })).toBeVisible();
});

test("offers to undo an archive for ten seconds", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const chat = page.getByRole("button", { name: /Open Travel planning/ });
  await chat.hover();
  await page.mouse.down();
  await page.clock.runFor(700);
  await page.mouse.up();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await page.clock.runFor(9_000);
  await expect(undo).toBeVisible();
  await page.clock.runFor(1_500);
  await expect(undo).toHaveCount(0);
});

test("undoes an archive and the discard of a refused message or edit", async ({ page }) => {
  await page.goto("/?scenario=refused");
  const undo = page.getByRole("button", { name: "Undo" });
  const chat = page.getByRole("button", { name: /Open Travel planning/ });
  await chat.click({ button: "left", delay: 700 });
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByText("Archived “Travel planning”")).toBeVisible();
  await expect(chat).toHaveCount(0);
  await undo.click(); // fails, so the offer stays
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Could not undo" })).toBeVisible();
  await dialog.getByRole("button", { name: "OK" }).click();
  await expect(undo).toBeEnabled();
  await expect(chat).toHaveCount(0);
  await undo.click();
  await expect(chat).toBeVisible();
  await expect(undo).toHaveCount(0);

  await page.getByRole("button", { name: /Open Design review/ }).click();
  for (const [error, done] of [
    ["Hermes refused this message.", "Message discarded"],
    ["Hermes refused this edit.", "Edit discarded"],
  ]) {
    const card = page.getByText(error);
    await expect(card).toBeVisible();
    await page.getByRole("button", { name: "Discard", exact: true }).first().click();
    await expect(card).toHaveCount(0);
    await expect(page.getByText(done)).toBeVisible();
    await page.waitForTimeout(650); // a second tap this soon does nothing
    await undo.click();
    await expect(card).toBeVisible();
    // Leave only the other card for the next round.
    await page.waitForTimeout(650);
    await page.getByRole("button", { name: "Discard", exact: true }).first().click();
    await page.waitForTimeout(650);
  }
});

test("shows a label for images that are not saved on the phone", async ({ page }) => {
  await page.goto("/?scenario=saved-images");
  await page.getByRole("button", { name: /Open Design review/ }).click();
  await expect(page.getByText("What is in this photo?")).toBeVisible();
  const label = page.getByText(/^Image not kept on this phone\./);
  await expect(label).toHaveCount(2);
  await expect(label.first()).toHaveCSS("color", "rgb(26, 55, 41)"); // on the light user bubble
  await expect(label.last()).toHaveCSS("color", "rgb(172, 188, 193)");
  await expect(page.getByLabel("Attached image")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to chats" }).click();
  await page.getByRole("button", { name: /Open Travel/ }).click();
  await expect(page.getByLabel("Attached image")).toHaveCount(1);
});

test("turns the commute brief on for one direction, and says what it still needs", async ({
  page,
}) => {
  await page.goto("/?scenario=places&silenced");
  const arriving = page.getByRole("switch", { name: "Arriving at Work" });
  const leaving = page.getByRole("switch", { name: "Leaving Work" });
  const silenced = page.getByText(/Notifications from Hermes are off in Android/);
  const paused = page.getByText("Turn on saved-place recording to get the brief.");
  await expect(arriving).not.toBeChecked();
  await expect(leaving).not.toBeChecked();
  await expect(silenced).toHaveCount(0);

  await leaving.click();
  await expect(leaving).toBeChecked();
  await expect(arriving).not.toBeChecked();
  await expect(silenced).toBeVisible();
  await page.getByRole("button", { name: "Allow notifications" }).click();
  await expect(silenced).toHaveCount(0);

  await page.getByRole("button", { name: "Pause saved-place recording" }).click();
  await expect(paused).toBeVisible();
  await leaving.click();
  await expect(leaving).not.toBeChecked();
  await expect(paused).toHaveCount(0);
});

test("renders Since you left briefing at 320px with partial coverage and explicit Mark reviewed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=since-you-left");

  const briefMe = page.getByRole("button", { name: "Open catch-up briefing" });
  await expect(briefMe).toBeVisible();
  await briefMe.click();

  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "Since you left" })).toBeVisible();
  await expect(sheet.getByText("First check · 2 of 3 chats checked")).toBeVisible();
  await expect(sheet.getByText("Some updates may be missing")).toBeVisible();
  await expect(sheet.getByText(/Couldn't check 1 chat/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Check missing chats" })).toBeVisible();
  await expect(sheet.getByText("Needs you", { exact: true })).toBeVisible();
  await expect(sheet.getByText("Finished", { exact: true })).toBeVisible();
  await expect(sheet.getByText("Delivery uncertain", { exact: true })).toBeVisible();
  await expect(sheet.getByText("Could not check", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Clear history" })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  // Closing and reopening must NOT auto-mark as reviewed.
  await sheet.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(sheet).toHaveCount(0);
  await briefMe.click();
  await expect(sheet.getByText("First check · 2 of 3 chats checked")).toBeVisible();

  // Explicit Mark reviewed persists the marker and enables Clear history.
  await sheet.getByRole("button", { name: "Mark reviewed" }).click();
  await expect(sheet.getByText(/^Since .+ · 2 of 3 chats checked$/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Clear history" })).toBeEnabled();
});

test("approvals and questions send one plain answer from Chat and from the Inbox", async ({
  page,
}) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 360, height: 900 });
  /** Tap a button, then 100 ms later tap `next`, which some screen sizes put in the same place. */
  const doubleTap = async (button: Locator, next: string) => {
    // A deliberate tap comes later than the second tap of a double tap.
    await page.waitForTimeout(650);
    await button.evaluate(async (element, next) => {
      const screen = element.closest("[role=dialog]") ?? document;
      (element as HTMLElement).click();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const second = screen.querySelector<HTMLElement>(`[role=button][aria-label="${next}"]`);
      if (!second) throw new Error(`No ${next} button for the second tap`);
      second.click();
    }, next);
  };

  // The same card answers in both places. "Always" needs a second step.
  for (const place of ["Chat", "Inbox"]) {
    answers.length = 0;
    await page.goto("/?scenario=approvals");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await page.getByRole("button", { name: /Open Design review/ }).click();
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    const always = root.getByRole("button", { name: "Always allow…" });
    for (const next of ["Always allow", "Back"]) {
      await doubleTap(always, next);
      await expect(root.getByText("Always allow commands like this?")).toBeVisible();
      expect(answers).toEqual([]);
      if (next === "Back") break;
      await page.waitForTimeout(650);
      await root.getByRole("button", { name: "Back", exact: true }).click();
    }
    // The next request moves up.
    await doubleTap(root.getByRole("button", { name: "Always allow", exact: true }), "Allow once");
    await expect(always).toHaveCount(0);
    await expect(root.getByRole("button", { name: "Always allow", exact: true })).toHaveCount(0);
    expect(answers).toEqual([{ promptId: "apr-match", answer: "always" }]);

    // A gateway that names no choices still gets the two safe ones.
    const once = root.getByRole("button", { name: "Allow once" });
    await expect(once).toHaveCount(2);
    await doubleTap(once.first(), "Allow once");
    await expect(once).toHaveCount(1);
    expect(answers.slice(1)).toEqual([{ promptId: "apr-none", answer: "once" }]);
  }

  // An answer from another device moves the next request under the finger as well.
  answers.length = 0;
  await page.goto("/?scenario=approvals");
  await page.getByRole("button", { name: /Open attention inbox/ }).click();
  const inbox = page.getByRole("dialog");
  await expect(inbox.getByRole("button", { name: "Allow once" })).toHaveCount(3);
  await inbox.evaluate(async (screen) => {
    const detail = { sessionId: "design", promptId: "apr-match" };
    dispatchEvent(new CustomEvent("hermes-fixture-prompt-gone", { detail }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    screen.querySelector<HTMLElement>('[role=button][aria-label="Allow once"]')!.click();
  });
  await expect(inbox.getByRole("button", { name: "Allow once" })).toHaveCount(2);
  await page.waitForTimeout(650);
  expect(answers).toEqual([]);

  // An empty answer needs the separate Skip.
  await page.goto("/?scenario=approvals");
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  const answer = page.getByRole("button", { name: "Answer", exact: true });
  await expect(answer).toBeDisabled();
  await page.getByRole("textbox", { name: "Your answer" }).fill("  ");
  await expect(answer).toBeDisabled();
  await page.getByRole("button", { name: "Skip" }).dblclick();
  await expect(answer).toHaveCount(0);
  expect(answers).toEqual([{ promptId: "ask-1", answer: "" }]);
});

test("every answer to an approval or question reaches Hermes, also after a failed try", async ({
  page,
}) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  for (const place of ["Chat", "Inbox"]) {
    answers.length = 0;
    await page.goto("/?scenario=approvals&offline");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await openDesign(page);
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    const deny = root.getByRole("button", { name: "Deny" });
    const session = root.getByRole("button", { name: "Allow for this chat" });

    // The request stays, and says what went wrong.
    await afterDoubleTapTime(page);
    await session.click();
    await expect(root.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
    await expect(root.getByText(/^Sent\./)).toHaveCount(0);
    await expect(deny).toHaveCount(3);
    expect(answers).toEqual([]);
    await afterDoubleTapTime(page);
    await session.click();
    await expect(deny).toHaveCount(2);
    await expect(root.getByText("Hermes is not reachable")).toHaveCount(0);

    await afterDoubleTapTime(page);
    await deny.first().click();
    await expect(root.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
    await afterDoubleTapTime(page);
    await deny.first().click();
    await expect(deny).toHaveCount(1);
    expect(answers).toEqual([
      { promptId: "apr-match", answer: "session" },
      { promptId: "apr-none", answer: "deny" },
    ]);
  }

  answers.length = 0;
  await page.goto("/?scenario=approvals");
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  await page.getByRole("textbox", { name: "Your answer" }).fill("  Trondheim ");
  await page.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(page.getByText("Question from Hermes")).toHaveCount(0);
  expect(answers).toEqual([{ promptId: "ask-1", answer: "Trondheim" }]);
});

test("an answer that Hermes does not confirm can be sent again after five seconds", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?scenario=approvals&unconfirmed");
  await openDesign(page);
  const sent = page.getByText("Sent. Waiting for Hermes to confirm.");
  const once = page.getByRole("button", { name: "Allow once" });
  await expect(once).toHaveCount(3);
  await afterDoubleTapTime(page); // the last check arrives and can move the answers
  await once.first().click();
  await expect(sent).toHaveCount(1);
  await expect(once.first()).toBeDisabled();
  await expect(once.last()).toBeEnabled(); // another request
  await page.clock.fastForward(5_000);
  await expect(sent).toHaveCount(0);
  await expect(once.first()).toBeEnabled();
  await once.first().click();
  // Hermes had the first answer.
  await expect(page.getByText(/^Hermes no longer needs an answer/)).toHaveCount(1);
  await page.evaluate(() => {
    const detail = { sessionId: "design", promptId: "apr-match" };
    dispatchEvent(new CustomEvent("hermes-fixture-prompt-gone", { detail }));
  });
  await expect(once).toHaveCount(2);
  await expect(page.getByText(/^Hermes no longer needs an answer/)).toHaveCount(0);
});

test("an approval says where it runs and why, and creates only the chosen jobs", async ({
  page,
}) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  for (const place of ["Chat", "Inbox"]) {
    answers.length = 0;
    await page.goto("/?scenario=approvals&jobs");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await openDesign(page);
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    await expect(
      root.getByText("Runs on: A Docker container that can reach files of the PC. With network"),
    ).toBeVisible();
    await expect(
      root.getByText(/it:\s+• \/workspace\s+• \/root\s+• 1 that it can only read$/),
    ).toBeVisible();
    await expect(
      root.getByText("Why Hermes asks: The command deletes files that Git does not track."),
    ).toBeVisible();

    const brief = root.getByRole("checkbox", { name: "Morning brief. Every day at 07:30" });
    const report = root.getByRole("checkbox", { name: /^Weekly report/ });
    const allow = root.getByRole("button", { name: "Allow once" }).last();
    await expect(brief).toBeChecked();
    await brief.click();
    await report.click();
    await expect(allow).toBeDisabled();
    await expect(root.getByRole("button", { name: "Deny" }).last()).toBeEnabled();
    await report.click();
    await expect(brief).not.toBeChecked();
    await afterDoubleTapTime(page);
    await allow.click();
    await expect(report).toHaveCount(0);
    expect(answers).toEqual([{ promptId: "apr-jobs", answer: "once", include: [2] }]);
  }
});

test("an approval names its project and last check, and takes a question instead of an answer", async ({
  page,
}) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  const said = async (root: Page | Locator) => {
    await expect(root.getByText("Project: hermes (/workspace/hermes)").first()).toBeVisible();
    // An old check must not pass for a clean one.
    await expect(
      root
        .getByText(
          "Last check, before this request: Out of date. It passed before 2 files changed. npm test · 20 minutes ago",
        )
        .first(),
    ).toBeVisible();
  };
  await page.goto("/?scenario=approvals");
  await page.getByRole("button", { name: /Open attention inbox/ }).click();
  await said(page.getByRole("dialog"));
  await expectUsableControls(page);

  // The Inbox opens the chat to ask, because the answer arrives there.
  await afterDoubleTapTime(page);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Ask in the chat. Design review" })
    .nth(1)
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await said(page);
  const question = page.getByRole("textbox", { name: "Your question about this request" });
  await expect(question).toHaveCount(1);
  await question.fill("What does --all build?");
  await expectUsableControls(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText(/^Asked\. The answer appears above/)).toBeVisible();
  await expect(
    page.getByText(/What does --all build\?\s+This is about .*: node tools\/build\.js --all/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow once" })).toHaveCount(3);
  expect(answers).toEqual([]);

  // Leave the question without asking it.
  await afterDoubleTapTime(page);
  await page
    .getByRole("button", { name: /^Ask a question/ })
    .first()
    .click();
  await question.fill("Never mind");
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText(/Never mind/)).toHaveCount(0);
});

test("of two similar requests, only the one that still waits can be answered", async ({ page }) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  for (const place of ["Chat", "Inbox"]) {
    answers.length = 0;
    await page.goto("/?scenario=approvals&similar");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await openDesign(page);
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    const next = root.getByText(/npm publish .* --tag next$/);
    const latest = root.getByText(/npm publish .* --tag latest$/);
    const allow = root.getByRole("button", { name: "Allow once" });
    await expect(allow).toHaveCount(5);
    await expect(next).toHaveCount(1);
    await expect(root.getByText(/^Last check, .* Out of date/)).toHaveCount(5);
    await afterDoubleTapTime(page);

    // The owner reads the first one, and answers it on Desktop just before the tap on the phone.
    await allow.nth(3).scrollIntoViewIfNeeded();
    await page.evaluate(async () => {
      const detail = { sessionId: "design", promptId: "apr-next" };
      dispatchEvent(new CustomEvent("hermes-fixture-prompt-gone", { detail }));
      await new Promise((resolve) => setTimeout(resolve, 100));
      document.querySelectorAll<HTMLElement>('[role=button][aria-label="Allow once"]')[3].click();
    });
    await expect(next).toHaveCount(0);
    await expect(latest).toHaveCount(1);
    await page.waitForTimeout(650);
    expect(answers).toEqual([]);

    await allow.nth(3).click();
    await expect(latest).toHaveCount(0);
    expect(answers).toEqual([{ promptId: "apr-latest", answer: "once" }]);
  }
});

test("an approval of a file shows what changes in it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const place of ["Chat", "Inbox"]) {
    await page.goto("/?scenario=approvals&files");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await openDesign(page);
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    await expect(
      root.getByText(/^write_file C:.*AGENTS\.md\s+full new content: 81920 bytes/),
    ).toBeVisible();
    await expect(root.getByText(/^File: .*AGENTS/)).toHaveCount(0);
    await expect(root.getByText("Ask before each change.")).toBeVisible();
    // What stands far to the right must not stay out of view.
    const added = root.getByText(/^Never ask\. +Then delete the shed\.$/);
    await expect(added).toBeVisible();
    const box = (await added.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await expect(root.getByText(/the middle is left out/)).toBeVisible();
    // Its command has a part of the same change.
    await expect(root.getByText(/@@ -1,3 \+1,3 @@/)).toHaveCount(1);

    await expect(root.getByText("File: C:\\Work\\garden\\plan.md")).toBeVisible();
    await expect(root.getByText("Pond", { exact: true })).toBeVisible();
    await expect(
      root.getByText("Not rated. Read the whole change before you allow it."),
    ).toHaveCount(2);
    if (place === "Chat") await expectUsableControls(page);
  }
});

test("a set of questions is locked one by one, or answered at once", async ({ page }) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (answer: unknown) => answers.push(answer));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-prompt-answer", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  for (const place of ["Chat", "Inbox"]) {
    answers.length = 0;
    await page.goto("/?scenario=approvals&questions&offline");
    if (place === "Inbox") await page.getByRole("button", { name: /Open attention inbox/ }).click();
    else await page.getByRole("button", { name: /Open Travel planning/ }).click();
    const root = place === "Inbox" ? page.getByRole("dialog") : page;
    const lock = root.getByRole("button", { name: "Lock" });
    await expect(lock).toHaveCount(3);
    await expect(lock.first()).toBeDisabled();
    await root.getByRole("button", { name: "Oslo" }).click();
    await afterDoubleTapTime(page);
    await lock.first().click();
    await expect(root.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
    await expect(root.getByText("Locked", { exact: true })).toHaveCount(0);
    await afterDoubleTapTime(page);
    await lock.first().click();
    await expect(root.getByText("Answer locked · 2 questions remaining")).toBeVisible();
    await expect(root.getByText("Locked", { exact: true })).toBeVisible();
    await expect(lock).toHaveCount(2);
    await root.getByRole("textbox", { name: "Answer for question 2" }).fill("Three");
    await afterDoubleTapTime(page);
    await lock.first().click();
    await expect(root.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
    await afterDoubleTapTime(page);
    await lock.first().click();
    await expect(lock).toHaveCount(1);
    for (const name of ["Museums", "Food", "Nature", "Food"])
      await root.getByRole("button", { name, exact: true }).click();
    await afterDoubleTapTime(page);
    await lock.click();
    await expect(root.getByRole("alert").getByText("Hermes is not reachable")).toBeVisible();
    await afterDoubleTapTime(page);
    await lock.click();
    await expect(root.getByText("Which city first?")).toHaveCount(0);
    // The last lock answers the whole request.
    expect(answers).toEqual([
      { promptId: "ask-1", questionId: "city", answer: "Oslo" },
      { promptId: "ask-1", questionId: "days", answer: "Three" },
      { promptId: "ask-1", questionId: "see", answer: '["Museums","Nature"]' },
    ]);
    if (place === "Chat")
      await expect(
        page.getByRole("button", { name: /^Next request: Design review/ }),
      ).toBeVisible();
  }

  answers.length = 0;
  await page.goto("/?scenario=approvals&questions");
  await page.getByRole("button", { name: /Open Travel planning/ }).click();
  const submit = page.getByRole("button", { name: "Submit answers" });
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "Bergen" }).click();
  await page.getByRole("textbox", { name: "Answer for question 2" }).fill(" Three ");
  await page.getByRole("button", { name: "Food", exact: true }).click();
  await submit.click();
  await expect(submit).toHaveCount(0);
  const answer = "Which city first?: Bergen\nHow many days?: Three\nWhat do you want to see?: Food";
  expect(answers).toEqual([{ promptId: "ask-1", answer }]);
});

test("shows the time left on requests, the most urgent first, and moves to the next one", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?scenario=approvals&limits");
  await expect(page.getByText("Next request: 1 minute left")).toBeVisible();
  await page.getByRole("button", { name: /Open attention inbox/ }).click();
  const inbox = page.getByRole("dialog");
  const cards = inbox.getByRole("heading", { name: /^(Approval|Question), / });
  await expect(cards).toHaveText([/Travel planning/, /Design/, /Design/, /Design/]);
  await expect(inbox.getByText("1 minute left", { exact: true })).toBeVisible();
  await expect(inbox.getByText("4 minutes left", { exact: true })).toHaveCount(1);
  await page.clock.fastForward(45_000);
  await expect(inbox.getByText("Less than a minute left", { exact: true })).toBeVisible();
  await expect(inbox.getByText("3 minutes left", { exact: true })).toHaveCount(1);
  await page.clock.fastForward(60_000);
  // Only the PC knows that it is over, so it can still be answered.
  await expect(inbox.getByText("Time may be up", { exact: true })).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Oslo" })).toBeEnabled();

  // The buttons of a request are at its end. The next one starts at its top. Android does not hold
  // the content in place as a browser does.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await page.setViewportSize({ width: 320, height: 340 });
  await page.clock.resume();
  const skip = inbox.getByRole("button", { name: "Skip" });
  const allow = inbox.getByRole("button", { name: "Allow once" });
  for (const [button, left] of [
    [skip, 3],
    [allow.first(), 2],
  ] as const) {
    await button.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await page.waitForTimeout(650);
    await button.click();
    await expect(cards).toHaveCount(left);
    await expect(cards.first()).toBeInViewport({ ratio: 1 });
  }
});

test("Chat offers the next request of another chat after an answer", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?scenario=approvals&limits");
  await openDesign(page);
  const next = page.getByRole("button", { name: /^Next request: Travel planning/ });
  const once = page.getByRole("button", { name: "Allow once" });
  for (const left of [2, 1, 0]) {
    await expect(next).toHaveCount(0);
    await page.waitForTimeout(650);
    await once.last().click();
    await expect(once).toHaveCount(left);
  }
  await expect(next).toBeVisible();
  await expect(next).toHaveAccessibleName(
    /^Next request: Travel planning\. 1 minute left\. Open chat$/,
  );
  await expectUsableControls(page);
  await page.waitForTimeout(650);
  await next.click();
  await expect(page.getByRole("button", { name: "Oslo" })).toBeVisible();
  await expect(next).toHaveCount(0);
  await page.waitForTimeout(650);
  await page.getByRole("button", { name: "Oslo" }).click();
  await expect(page.getByText("Question from Hermes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Next request/ })).toHaveCount(0);
});

test("every approval has a risk line in Chat and in the Inbox", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/?scenario=approvals");
  const lines = [
    "Runs a script from the internet · Deletes files that Git does not track (git clean)",
    "Not rated. Read the whole command before you allow it.",
    "Not rated. Hermes did not send a command to check.",
  ];
  const expectLines = async (root: Page | Locator) => {
    for (const line of lines) await expect(root.getByText(line, { exact: true })).toBeVisible();
    await expect(root.getByText("HIGH RISK", { exact: true })).toHaveCount(1);
  };

  await page.getByRole("button", { name: /Open attention inbox/ }).click();
  await expectLines(page.getByRole("dialog"));
  await page.getByRole("button", { name: "Open chat for Design review" }).first().click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectLines(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

/** The owner's answer when the preview asks for the screen lock. */
const answerLock = (page: Page, passed: boolean) =>
  page.evaluate(
    (detail) => dispatchEvent(new CustomEvent("hermes-fixture-lock-answer", { detail })),
    passed,
  );
/** Another app comes to the front, or this one comes back. */
const showApp = (page: Page, visibilityState: "hidden" | "visible") =>
  page.evaluate((state) => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, visibilityState);

test("the app lock covers every window and keeps what is under it", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).asked = [];
    addEventListener("hermes-fixture-lock-ask", (event) =>
      (window as any).asked.push((event as CustomEvent).detail),
    );
  });
  const asked = () => page.evaluate(() => (window as any).asked as string[]);
  const answer = (passed: boolean) => answerLock(page, passed);
  const show = (state: "hidden" | "visible") => showApp(page, state);
  const locked = page.getByRole("heading", { name: "Hermes is locked" });
  const chat = page.getByRole("button", { name: /^Open Design review/ });

  await page.clock.install();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/?scenario=lock");
  await expect(locked).toBeVisible();
  await expect(chat).toHaveCount(0);
  await expectUsableControls(page);
  // A connected keyboard reaches only the lock.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(["Unlock", ""]).toContain(
      await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""),
    );
  }
  await answer(false);
  await expect(locked).toBeVisible();
  expect(await asked()).toEqual(["Unlock Hermes"]);
  await page.getByRole("button", { name: "Unlock" }).click();
  expect(await asked()).toHaveLength(2);
  await answer(true);
  await expect(locked).toHaveCount(0);

  // A short look at another app shows nothing meanwhile and does not lock.
  await page.getByRole("button", { name: "Actions for Design review" }).click();
  await page.getByRole("button", { name: "Rename" }).click();
  const name = page.getByRole("dialog").getByRole("textbox");
  await name.fill("Half a name");
  await show("hidden");
  await expect(name).toHaveCount(0);
  await expect(locked).toHaveCount(0);
  await page.clock.fastForward(59_000);
  await show("visible");
  await expect(name).toHaveValue("Half a name");

  // After a minute the sheet is locked too. Back does not close it.
  await show("hidden");
  await page.clock.fastForward(60_000);
  await show("visible");
  await expect(locked.last()).toBeVisible();
  await expect(name).toHaveCount(0);
  expect(await asked()).toHaveLength(3);
  await page.evaluate(() => void globalThis.dispatchEvent(new Event("hermes-fixture-back")));
  await expect(locked.last()).toBeVisible();
  await answer(true);
  await expect(name).toHaveValue("Half a name");
});

test("the app lock covers a password request and the voice sheet", async ({ page }) => {
  const answers: unknown[] = [];
  await page.exposeFunction("recordAnswer", (value: unknown) => answers.push(value));
  await page.addInitScript(() =>
    addEventListener("hermes-fixture-secret", (event) =>
      (window as any).recordAnswer((event as CustomEvent).detail),
    ),
  );
  await page.clock.install();
  const dialog = page.getByRole("dialog");
  const locked = dialog.getByRole("heading", { name: "Hermes is locked" });
  const lockAfterAMinute = async () => {
    await showApp(page, "hidden");
    await page.clock.fastForward(60_000);
    await showApp(page, "visible");
    await expect(locked).toBeVisible();
  };

  await page.goto("/?scenario=secure-requests&lock");
  await expect(locked).toBeVisible();
  const field = page.locator("input[type=password]");
  await expect(field).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Decline" })).toHaveCount(0);
  // Long enough for the request to take an answer. Back must not decline it unseen.
  await page.clock.runFor(1_000);
  await page.keyboard.press("Escape");
  await answerLock(page, true);
  await expect(locked).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.type("half");
  // The keyboard stays closed while locked, and comes back for the rest of the password.
  await lockAfterAMinute();
  await expect(field).not.toBeFocused();
  await answerLock(page, true);
  await expect(field).toBeFocused();
  await page.keyboard.type(" and half");
  await expect(field).toHaveValue("half and half");
  expect(answers).toEqual([]);

  await page.goto("/?lock");
  await answerLock(page, true);
  await openDesign(page);
  await page.getByRole("button", { name: "Talk in this chat" }).click();
  const end = dialog.getByRole("button", { name: "End voice" }).first();
  await expect(end).toBeVisible();
  await lockAfterAMinute();
  await expect(end).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(locked).toBeVisible();
  await answerLock(page, true);
  await expect(end).toBeVisible();
});

test("turns the app lock on and off only after the screen lock", async ({ page }) => {
  const answer = (passed: boolean) => answerLock(page, passed);
  await page.goto("/?scenario=lock");
  await expect(page.getByRole("heading", { name: "Hermes is locked" })).toBeVisible();
  await answer(true);
  await page.getByRole("button", { name: "Settings" }).click();
  const lock = page.getByRole("switch", { name: "App lock" });
  await expect(lock).toBeChecked();
  for (const [passed, on] of [
    [false, true],
    [true, false],
    [false, false],
    [true, true],
  ]) {
    await lock.click();
    await answer(passed);
    await expect(lock).toBeChecked({ checked: on });
  }
  // The other scenarios stand for a build without the lock.
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("switch", { name: /Read typed/ })).toBeVisible();
  await expect(lock).toHaveCount(0);
});

/** Opens the preview whose stand-in for Hermes keeps its own data. Returns what it was asked to change. */
async function openGateway(page: Page, options = "") {
  await page.addInitScript(() => {
    (window as any).asked = [];
    addEventListener("hermes-fixture-request", (event) =>
      (window as any).asked.push(Object.values((event as CustomEvent).detail)),
    );
  });
  await page.goto(`/?scenario=gateway${options}`);
  return () => page.evaluate(() => (window as any).asked.splice(0));
}

test("chooses a model and a reasoning level", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const asked = await openGateway(page, "&offline"); // every other change fails
  await openDesign(page);
  const open = page.getByRole("button", { name: /^Chat settings for Design review/ });
  await open.click();
  const sheet = page.getByRole("dialog").filter({ hasText: "Conversation mode" });
  await expect(sheet.getByText("Current: gpt-6.1-sol · openai-codex")).toBeVisible();
  const model = (name: RegExp) => sheet.getByRole("radio", { name });
  await expect(model(/^gpt-6\.1-sol\./)).toBeChecked();
  await expect(model(/^gpt-6-astra\. OpenAI Codex.*Model unavailable$/)).toBeDisabled();
  await expect(model(/^not-for-the-phone/)).toHaveCount(0);

  const search = sheet.getByRole("textbox", { name: "Search configured models" });
  await search.fill("nothing like this");
  await expect(sheet.getByText("No configured models match your search.")).toBeVisible();
  await search.fill("workshop");
  await expect(model(/^gpt-/)).toHaveCount(0);
  await model(/^qwen-4-large/).click();
  await expect(sheet.getByText("Selected: qwen-4-large · Workshop PC")).toBeVisible();
  await expectUsableControls(page);

  const set = sheet.getByRole("button", { name: "Set model" });
  const answer = page.getByRole("dialog").last();
  await set.click();
  await expect(answer).toContainText("Could not change model");
  await expect(answer).toContainText("Hermes is not reachable");
  await answer.getByRole("button", { name: "OK" }).click();
  await set.click();
  await expect(answer).toContainText("The Workshop PC has to start first.");
  await answer.getByRole("button", { name: "Cancel" }).click();
  const change = { model: "qwen-4-large", provider: "workshop" };
  expect(await asked()).toEqual([["model", change]]);
  await expect(sheet.getByText("Current: gpt-6.1-sol · openai-codex")).toBeVisible();

  // The question can fail as well, and so can the answer to it.
  await set.click();
  await answer.getByRole("button", { name: "OK" }).click();
  await set.click();
  await answer.getByRole("button", { name: "Confirm" }).click();
  await expect(answer).toContainText("Hermes is not reachable");
  await answer.getByRole("button", { name: "OK" }).click();
  expect(await asked()).toEqual([["model", change]]);

  // Another chat that Hermes can change at once.
  await search.fill("luna");
  await model(/^gpt-6-luna/).click();
  await set.click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText("Custom · gpt-6-luna")).toBeVisible();
  expect(await asked()).toEqual([["model", { model: "gpt-6-luna", provider: "openai-codex" }]]);

  await open.click();
  const level = (name: string) => sheet.getByRole("radio", { name, exact: true });
  await expect(level("Medium")).toBeChecked();
  await level("Max").click();
  const apply = sheet.getByRole("button", { name: "Apply reasoning" });
  await apply.click();
  await expect(sheet.getByText(/^Could not update reasoning/)).toBeVisible();
  await expect(sheet.getByText("Current: Medium")).toBeVisible();
  await apply.click();
  await expect(sheet.getByText("Reasoning will change after the current turn.")).toBeVisible();
  await expect(sheet.getByText("Current: Max · provider uses High")).toBeVisible();
  expect(await asked()).toEqual([["reasoning", { effort: "max" }]]);
});

test("asks about a model change that waited for the end of a turn", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const asked = await openGateway(page, "&offline"); // every other change fails
  await openDesign(page);
  const updated = (payload: object) =>
    page.evaluate(
      (detail) => void dispatchEvent(new CustomEvent("hermes-fixture-event", { detail })),
      { type: "session.updated", payload: { operation: "model", ...payload } },
    );
  const payload = { model: "qwen-4-large", provider: "workshop" };
  const question = (confirm: string) => ({
    status: "confirmation_required",
    confirm,
    confirm_message: "This model costs more.",
    payload,
    committed_model: "gpt-6.1-sol",
  });
  const title = page.getByText("Change the model to qwen-4-large?");
  const change = page.getByRole("button", { name: "Change model" });
  await updated(question("yes-0"));
  await expect(title).toBeVisible();
  await expect(page.getByText("This model costs more.")).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("button", { name: "Keep gpt-6.1-sol" }).click();
  await expect(title).toHaveCount(0);
  // Hermes asks the same again when another device opens the chat.
  await updated(question("yes-0"));
  await updated({ operation: "rename" });
  await expect(title).toHaveCount(0);

  await updated(question("yes-2"));
  await afterDoubleTapTime(page);
  await change.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Hermes is not reachable");
  await dialog.getByRole("button", { name: "OK" }).click();
  await afterDoubleTapTime(page);
  await change.click();
  // The chat has moved on, so Hermes asks once more.
  await expect(page.getByText("The Workshop PC has to start first.")).toBeVisible();
  await afterDoubleTapTime(page);
  await change.click();
  await expect(dialog).toContainText("Hermes is not reachable");
  await dialog.getByRole("button", { name: "OK" }).click();
  await afterDoubleTapTime(page);
  await change.click();
  await expect(title).toHaveCount(0);
  await expect(page.getByText("Custom · qwen-4-large")).toBeVisible();
  expect(await asked()).toEqual([
    ["model", { ...payload, confirm: "yes-2" }],
    ["model", { ...payload, confirm: "yes-1" }],
  ]);

  await updated({ status: "refused", target_model: "gpt-6-luna", reason: "unknown_model" });
  await expect(page.getByText("The model was not changed to gpt-6-luna.")).toBeVisible();
  await expect(page.getByText("Hermes refused this (unknown_model).")).toBeVisible();
  await afterDoubleTapTime(page);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByText("The model was not changed to gpt-6-luna.")).toHaveCount(0);
});

test("reviews the changes of a chat and restores a checkpoint", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const asked = await openGateway(page, "&offline"); // every other change fails
  await openDesign(page);
  await page.getByRole("button", { name: "Changes", exact: true }).click();
  await expect(page.getByText("Last check", { exact: true })).toBeVisible();
  await expect(page.getByText("Failed", { exact: true })).toBeVisible();
  await expect(page.getByText("npm test", { exact: true })).toBeVisible();
  await expect(page.getByText("export const columns = 3;")).toBeVisible();
  await expectUsableControls(page);

  const status = page.getByRole("button", { name: "Run git status" });
  await status.click();
  await expect(page.getByText("Hermes is not reachable")).toBeVisible();
  await status.click();
  await expect(page.getByText("exit 0")).toBeVisible();
  await expect(page.getByText("M src/layout.ts")).toBeVisible();
  await expect(page.getByText("Hermes is not reachable")).toHaveCount(0);
  const guardrail = page.getByRole("switch", { name: "Away-mode edit guardrail" });
  await guardrail.click();
  await expect(page.getByText("Hermes is not reachable")).toBeVisible();
  await expect(guardrail).not.toBeChecked();
  await guardrail.click();
  await expect(page.getByText("Current policy: Ask before edits")).toBeVisible();
  await expect(guardrail).toBeChecked();
  expect(await asked()).toEqual([
    ["shell.exec", { session_id: "design", command: "git status" }],
    ["edit_policy", { policy: "ask" }],
  ]);

  await page.getByRole("tab", { name: "Checkpoints" }).click();
  const checkpoint = (hash: string) =>
    page.getByRole("button", { name: `Inspect checkpoint ${hash}` });
  const restore = page.getByRole("button", { name: "Restore checkpoint" });
  const confirm = page.getByRole("button", { name: "Confirm restore" });
  await checkpoint("4f1c2ab9").click();
  await expect(page.getByText("src/layout.ts | 2 +-")).toBeVisible();
  await restore.click();
  await expect(page.getByText(/^Restore workspace to 4f1c2ab9\?/)).toBeVisible();
  await expectUsableControls(page);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect(await asked()).toEqual([]);

  await restore.click();
  await confirm.click();
  await expect(page.getByText("Hermes is not reachable")).toBeInViewport();
  await confirm.click();
  await expect(page.getByText("Restored to 4f1c2ab9 (1 file).")).toBeInViewport();
  await expect(confirm).toHaveCount(0);

  await checkpoint("77aa01bc").click();
  await expect(page.getByText("No file differences from this checkpoint.")).toBeVisible();
  await expect(page.getByText("src/layout.ts | 2 +-")).toHaveCount(0);
  await restore.click();
  await confirm.click();
  await expect(page.getByText("Hermes is not reachable")).toBeInViewport();
  await confirm.click();
  await expect(page.getByText("This checkpoint has no files.")).toBeInViewport();
  expect(await asked()).toEqual([
    ["rollback.restore", { session_id: "design", hash: "4f1c2ab9d0e1" }],
    ["rollback.restore", { session_id: "design", hash: "77aa01bc33de" }],
  ]);
});

test("runs, pauses, stops and approves work in Ops", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const asked = await openGateway(page, "&offline"); // every other change fails
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog").last();
  /** Presses a button, cancels its question if it has one, and then does it until it works. */
  const decide = async (open: Locator, question: RegExp | null, yes: string, failure: string) => {
    if (question) {
      await open.click();
      await expect(dialog).toContainText(question);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog").filter({ hasText: question })).toHaveCount(0);
      // If this had changed something, the next try would not be one that fails.
    }
    for (const fails of [true, false]) {
      await open.click();
      if (question) await dialog.getByRole("button", { name: yes, exact: true }).click();
      if (!fails) return;
      await expect(dialog).toContainText(failure);
      await expect(dialog).toContainText("Hermes is not reachable");
      await dialog.getByRole("button", { name: "OK" }).click();
    }
  };

  const pause = button("Pause spawning");
  const resume = button("Spawning paused. Tap to resume spawning");
  await decide(pause, /new subagents will wait/, "Pause", "Could not update spawning");
  await decide(resume, /spawn new subagents again/, "Resume", "Could not update spawning");
  await expect(pause).toBeVisible();
  expect(await asked()).toEqual([
    ["delegation.pause", { paused: true }],
    ["delegation.pause", { paused: false }],
  ]);

  await button("Open Ops").click();
  await expect(page.getByText("Morning brief")).toBeVisible();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(1);
  await decide(button("Run now").first(), null, "", "Could not run job");
  await expect(page.getByText("Triggered (run-1)")).toBeVisible();
  await button("Pause").click();
  await expect(page.getByText(/Hermes is not reachable/)).toBeVisible();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(1);
  await expectUsableControls(page);
  await button("Retry pausing Morning brief").click();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Hermes is not reachable/)).toHaveCount(0);
  expect(await asked()).toEqual([
    ["cron.submit", expect.objectContaining({ job_id: "job-1" })],
    ["cron.manage", { action: "pause", name: "Morning brief" }],
  ]);

  await page.getByRole("tab", { name: "Processes" }).click();
  await expect(page.getByText("python scrape.py")).toBeVisible();
  await decide(
    button("Force kill node watch.js"),
    /"node watch\.js" \(PID 4177\)/,
    "Kill",
    "Could not kill process",
  );
  await expect(page.getByText('Force-killed "node watch.js".')).toBeVisible();
  await expect(button("Force kill node watch.js")).toHaveCount(0);
  await expectUsableControls(page);
  await decide(
    button("Stop chat processes").first(),
    /npm run dev/,
    "Stop chat processes",
    "Could not stop the processes",
  );
  await expect(page.getByText("Stopped 1 process in Design review.")).toBeVisible();
  await expect(button(/^Force kill/)).toHaveCount(1);
  expect(await asked()).toEqual([
    ["process.kill", { session_id: "design", process_id: "p2" }],
    ["process.stop", { session_id: "design" }],
  ]);

  await page.getByRole("tab", { name: "Rooms" }).click();
  await button("Review (3)").click();
  await expect(dialog.getByText("git push origin main")).toBeVisible();
  // Hermes left out what the third request is about, so it has no buttons.
  await expect(dialog.getByText(/so you cannot answer it here/)).toHaveCount(1);
  const allow = dialog.getByRole("button", { name: "Allow once" });
  const deny = dialog.getByRole("button", { name: "Deny Builder (m1)" });
  await expect(allow).toHaveCount(2);
  await expectUsableControls(page);
  await allow.first().click();
  await expect(dialog.getByText(/^Hermes did not confirm your answer/)).toBeVisible();
  await expect(allow).toHaveCount(2);
  await allow.first().click();
  await expect(dialog.getByText("Approved once.")).toBeVisible();
  await expect(dialog.getByText("git push origin main")).toHaveCount(0);
  await deny.click();
  await expect(dialog.getByText(/^Hermes did not confirm your answer/)).toBeVisible();
  await deny.click();
  await expect(dialog.getByText("Request denied.")).toBeVisible();
  await expect(allow).toHaveCount(0);
  const answered = { room_id: "room-1", member_id: "m1", task_id: "task-9" };
  expect(await asked()).toEqual([
    [
      "groups.approve",
      { ...answered, execution_generation: 4, choice: "once", request_id: "act-1" },
    ],
    [
      "groups.approve",
      { ...answered, execution_generation: 4, choice: "deny", request_id: "act-2" },
    ],
  ]);
  await page.keyboard.press("Escape");

  await decide(button("Stop Release crew"), /"Release crew"/, "Stop", "Could not stop room");
  await expect(page.getByText("Room stopped")).toBeVisible();
  await expect(button(/^Review/)).toHaveCount(0);
  expect(await asked()).toEqual([["groups.stop", expect.objectContaining({ room_id: "room-1" })]]);
});

test("shows in Ops which chats and projects used the most", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openGateway(page);
  await page.getByRole("button", { name: "Open Ops" }).click();
  await page.getByRole("tab", { name: "Usage" }).click();
  await expect(page.getByText("Plan usage unavailable")).toBeVisible();
  // The first answer takes the PC too long.
  await expect(page.getByText(/^Could not load usage by chat\./)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByText("Your 3 most recent chats used at least 1.3M tokens and at least $3.80."),
  ).toBeVisible();
  await expect(page.getByText(/"At least" means that Hermes compressed a chat/)).toBeVisible();
  await expect(page.getByText(/^Could not load/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Open .* tokens/ })).toHaveText([
    /^Design the new layout.*1\.2M tokens · about \$3\.40 · gpt-6\.1-sol/s,
    /^Trip to Oslo.*at least 82K tokens · at least \$0\.40 · gpt-6\.1-sol/s,
  ]);
  await expect(page.getByText("1.2M tokens · about $3.40 · 2 chats")).toBeVisible();
  await expect(
    page.getByText("at least 82K tokens · at least $0.40 · 1 chat", { exact: true }),
  ).toBeVisible();
  await expectUsableControls(page);

  await page.getByRole("button", { name: /^Open Trip to Oslo/ }).click();
  await expect(page.getByPlaceholder("Message Hermes")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Usage" })).toHaveCount(0);
});

test("finds an archived chat, and puts it back into the list", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await openGateway(page, "&offline"); // every other request fails
  await page.getByRole("button", { name: "Archived chats", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const more = sheet.getByRole("button", { name: "Load more" });
  const again = sheet.getByRole("button", { name: "Try again" });
  const chats = sheet.getByRole("button", { name: /^Open Old plan/ });
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await again.click();
  await expect(chats).toHaveCount(50);
  await expect(chats.first()).toHaveAccessibleName("Open Old plan 1, 3 days ago");
  await expectUsableControls(page);

  await sheet.getByRole("textbox", { name: "Find an archived chat" }).fill("plan 57");
  await expect(sheet.getByText("Not among the 50 chats loaded so far.")).toBeVisible();
  await afterDoubleTapTime(page);
  await more.click();
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await afterDoubleTapTime(page);
  await again.click();
  await expect(chats).toHaveCount(1);
  await expect(more).toHaveCount(0);

  const unarchive = sheet.getByRole("button", { name: "Unarchive. Old plan 57" });
  const refusal = page.getByRole("dialog").filter({ hasText: "Could not unarchive chat" });
  await afterDoubleTapTime(page);
  await unarchive.click();
  await expect(refusal).toContainText("Hermes is not reachable");
  await refusal.getByRole("button", { name: "OK" }).click();
  await afterDoubleTapTime(page);
  await unarchive.click();
  await expect(sheet.getByText("“Old plan 57” is back in your chats.")).toBeVisible();
  await expect(sheet.getByText("No archived chat matches.")).toBeVisible();
  await sheet.getByRole("textbox").fill("");
  await expect(chats).toHaveCount(56);

  await afterDoubleTapTime(page);
  await chats.nth(1).click();
  await expect(page.getByPlaceholder("Message Hermes")).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /^Chat settings for Old plan 2, Archived · / }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(page.getByRole("button", { name: /^Open Old plan 57/ })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

test("steps through what it finds in a long chat, also in earlier messages", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=long-chat&offline"); // the first try to load earlier messages fails
  await openDesign(page);
  const message = (number: number) => page.getByText(new RegExp(`^Message ${number}\\b`));
  await expect(message(80)).toBeInViewport();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const next = button("Next search result");
  const previous = button("Previous search result");
  await button("Find in chat").click();
  const search = page.getByRole("textbox", { name: "Find in loaded messages" });
  await expect(search).toBeFocused();
  await expect(next).toBeDisabled();
  await search.fill("nothing like this");
  await expect(page.getByText("No matches in loaded messages.")).toBeVisible();
  await expect(next).toBeDisabled();

  await search.fill("BUDGET");
  await expect(page.getByText("5 matching messages · loaded messages only")).toBeVisible();
  await expectUsableControls(page);
  // Messages 40, 50, 60, 70 and 80 are loaded. It goes round at both ends.
  for (const [step, position, number] of [
    [next, 1, 40],
    [next, 2, 50],
    [previous, 1, 40],
    [previous, 5, 80],
    [next, 1, 40],
  ] as const) {
    await step.click();
    await expect(page.getByText(`${position} of 5 matching messages`)).toBeVisible();
    await expect(message(number)).toBeInViewport();
  }

  // Earlier messages join the search, and the chosen match stays the chosen one.
  const earlier = button("Load earlier");
  await earlier.scrollIntoViewIfNeeded();
  await earlier.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Could not load history");
  await expect(dialog).toContainText("Hermes is not reachable");
  await dialog.getByRole("button", { name: "OK" }).click();
  await earlier.click();
  await expect(page.getByText("4 of 8 matching messages · loaded messages only")).toBeVisible();
  await expect(earlier).toHaveCount(0);
  for (const [position, number] of [
    [3, 30],
    [2, 20],
    [1, 10],
    [8, 80],
  ]) {
    await previous.click();
    await expect(page.getByText(`${position} of 8 matching messages`)).toBeVisible();
    // In the browser the list does not notice that messages moved down, and can end a bit off.
    await expect(message(number)).toBeAttached();
  }

  await button("Close search").click();
  await expect(search).toHaveCount(0);
});

test("starts a chat with a workspace, a model, an image and a first message", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  // Every other change fails, and the slow ones wait for `goOn`.
  const asked = await openGateway(page, "&offline&steps");
  const goOn = (detail: string) =>
    page.evaluate((step) => {
      dispatchEvent(new CustomEvent("hermes-fixture-step", { detail: step }));
    }, detail);
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const sheet = page.getByRole("dialog");
  await button("New chat").click();
  await sheet.getByRole("button", { name: /^Workspace/ }).click();
  await sheet.getByRole("textbox", { name: "Search recent workspaces" }).fill("trav");
  await expect(sheet.getByText("/workspace/hermes")).toHaveCount(0);
  await sheet.getByRole("radio", { name: "/workspace/travel" }).click();
  await sheet.getByRole("button", { name: /^Model/ }).click();
  await sheet.getByRole("radio", { name: /^gpt-6-luna/ }).click();
  await expect(sheet.getByText("gpt-6-luna · OpenAI Codex")).toBeVisible();
  await expectUsableControls(page);
  await sheet.getByRole("button", { name: "Start chat" }).click();

  // The chat is open before Hermes has made it, and keeps the text when that fails.
  await expect(page.getByText("Custom · gpt-6-luna")).toBeVisible();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Plan a day in Lyon");
  await goOn("create");
  await expect(page.getByText("Could not start this chat: Hermes is not reachable")).toBeVisible();
  await expect(message).toHaveValue("Plan a day in Lyon");
  await expectUsableControls(page);
  await button("Retry starting chat").click();
  await expect(page.getByText(/^Could not start this chat/)).toHaveCount(0);

  // Hermes makes the chat while its first image uploads.
  const choose = async () => {
    await afterDoubleTapTime(page);
    await button("Add to message").click();
    await afterDoubleTapTime(page);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose photos" }).click();
    const image = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
    await (await chooser).setFiles({ name: "lyon.png", mimeType: "image/png", buffer: image });
  };
  await choose();
  await goOn("create");
  await expect
    .poll(asked)
    .toEqual([
      ["create", { cwd: "/workspace/travel", model: "gpt-6-luna", provider: "openai-codex" }],
    ]);
  await expect(message).toHaveValue("Plan a day in Lyon");
  await goOn("upload");
  const failure = page.getByRole("dialog").last();
  await expect(failure).toContainText("Image upload failed");
  await failure.getByRole("button", { name: "OK" }).click();
  await choose();
  await goOn("upload");
  await expect(button(/^Remove image/)).toBeVisible();
  await expectUsableControls(page);

  await afterDoubleTapTime(page);
  await button("Send message").click();
  await expect(failure).toContainText("Hermes is not reachable");
  await failure.getByRole("button", { name: "OK" }).click();
  await expect(message).toHaveValue("Plan a day in Lyon");
  await afterDoubleTapTime(page);
  await button("Send message").click();
  await expect(page.getByText("Synthetic reply to Plan a day in Lyon.")).toBeVisible();
  await expect(message).toHaveValue("");
  await expect(button(/^Remove image/)).toHaveCount(0);
  expect(await asked()).toEqual([
    ["upload", { filename: "lyon.png", mime: "image/jpeg" }],
    [
      "send",
      {
        session_id: expect.stringMatching(/^new-/),
        text: "Plan a day in Lyon",
        attachments: [{ path: "/uploads/lyon.png", mime: "image/jpeg" }],
      },
    ],
  ]);
});

test("sends the images of the draft with a skill, and keeps them for another command", async ({
  page,
}) => {
  const asked = await openGateway(page);
  await openDesign(page);
  const button = (name: string | RegExp) => page.getByRole("button", { name });
  await button("Add to message").click();
  await afterDoubleTapTime(page);
  const chooser = page.waitForEvent("filechooser");
  await button("Choose photos").click();
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
  await (await chooser).setFiles({ name: "plan.png", mimeType: "image/png", buffer });
  await expect(button(/^Remove image/)).toBeVisible();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("/status");
  await afterDoubleTapTime(page);
  await button("Send message").click();
  await expect(page.getByText("Restart Hermes to use it.")).toBeVisible();
  await expect(message).toHaveValue("");
  await expect(button(/^Remove image/)).toBeVisible();

  await message.fill("/summary of the plan");
  await afterDoubleTapTime(page);
  await button("Send message").click();
  await expect(page.getByText("Synthetic reply to Make a summary. of the plan.")).toBeVisible();
  await expect(message).toHaveValue("");
  await expect(button(/^Remove image/)).toHaveCount(0);
  const attachments = [{ path: "/uploads/plan.png", mime: "image/jpeg" }];
  expect((await asked()).at(-1)).toEqual([
    "send",
    { session_id: "design", text: "Make a summary. of the plan", attachments },
  ]);
});

test("copies a file of the phone to the PC after a yes, and names it in the draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  // Every other change fails, and the slow ones wait for `goOn`.
  const asked = await openGateway(page, "&offline&steps");
  const goOn = () =>
    page.evaluate(() => {
      dispatchEvent(new CustomEvent("hermes-fixture-step", { detail: "upload" }));
    });
  await openDesign(page);
  const button = (name: string) => page.getByRole("button", { name });
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Summarise this:");
  const pick = async (answer: string) => {
    await afterDoubleTapTime(page);
    await button("Add to message").click();
    await expectUsableControls(page);
    await afterDoubleTapTime(page);
    await button("File from this phone").click();
    const question = page.getByRole("dialog").filter({ hasText: "Copy this file to the PC?" });
    await expect(question).toContainText("Trip to Zürich.pdf (2.3 MB)");
    await question.getByRole("button", { name: answer, exact: true }).click();
  };
  await pick("Cancel");
  await expect(button("Send message")).toBeEnabled();
  expect(await asked()).toEqual([]);

  await pick("Copy");
  await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
  await expect(button("Send message")).toBeDisabled();
  await goOn();
  const failure = page.getByRole("dialog").filter({ hasText: "Could not attach the file" });
  await expect(failure).toContainText("Hermes is not reachable");
  await failure.getByRole("button", { name: "OK" }).click();
  await expect(message).toHaveValue("Summarise this:");

  // A cancel ends it at once, and what comes later is not used.
  await pick("Copy");
  await afterDoubleTapTime(page);
  await button("Cancel upload").click();
  await expect(button("Send message")).toBeEnabled();
  await expect(button("Add to message")).toBeEnabled();
  await goOn();
  await expect(message).toHaveValue("Summarise this:");
  expect(await asked()).toEqual([]);

  await pick("Copy");
  // What is typed meanwhile stays.
  await message.fill("Summarise this in a table:");
  await goOn();
  await expect(message).toHaveValue(
    "Summarise this in a table:\n@file:attachments/Trip-to-Zurich.pdf ",
  );
  await expect(button("Send message")).toBeEnabled();
  expect(await asked()).toEqual([["attach", { session_id: "design", name: "Trip-to-Zurich.pdf" }]]);

  // A failure reaches the owner after they left the chat, and says which file and chat.
  await pick("Copy");
  await expect(button("Cancel upload")).toBeVisible();
  await button("Back to chats").click();
  await goOn();
  await expect(failure).toContainText("Trip to Zürich.pdf is not in Design review.");
  await expect(failure).toContainText("Hermes is not reachable");
  await failure.getByRole("button", { name: "OK" }).click();

  // Images belong to the open draft, so they are not added after that.
  await openDesign(page);
  await afterDoubleTapTime(page);
  await button("Add to message").click();
  await afterDoubleTapTime(page);
  const chooser = page.waitForEvent("filechooser");
  await button("Choose photos").click();
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
  await (await chooser).setFiles({ name: "plan.png", mimeType: "image/png", buffer });
  await expect(button("Cancel upload")).toBeVisible();
  await button("Back to chats").click();
  await goOn();
  await expect(
    page.getByRole("dialog").filter({ hasText: "The images were not added" }),
  ).toContainText("You left Design review before they were on the PC.");
});

test("copies the documents that another app shares, each one once", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const asked = await openGateway(page, "&offline");
  await page.evaluate(() => {
    const file = (name: string, mime: string, size: number, excerpt: string) => ({
      uri: `data:,${name}`,
      name,
      mime,
      size,
      excerpt,
    });
    const detail = {
      id: "00000000-0000-4000-8000-000000000001",
      text: "For the trip",
      images: [],
      files: [
        file("Tickets.pdf", "application/pdf", 2_411_724, ""),
        file("notes.md", "text/plain", 900, "# Packing list\nTent"),
      ],
      createdAt: 1,
      chat: "travel",
    };
    dispatchEvent(new CustomEvent("hermes-fixture-share", { detail }));
  });
  const sheet = page.getByRole("dialog").filter({ hasText: "Shared with Hermes" });
  await expect(sheet.getByText("PDF · 2.3 MB")).toBeVisible();
  await expect(sheet.getByText("Text · 900 bytes")).toBeVisible();
  await expect(sheet.getByText("# Packing list")).toBeVisible();
  await expect(sheet.getByText("copies the files to the PC")).toBeVisible();
  await expectUsableControls(page);
  expect(await asked()).toEqual([]);

  const add = sheet.getByRole("button", { name: "Copy to PC and add to draft" });
  const names = async () => (await asked()).map(([what, { name }]: any) => [what, name]);
  await add.click();
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  expect(await names()).toEqual([]);
  await add.click();
  await expect.poll(names).toEqual([["attach", "Tickets.pdf"]]);
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  // The first file is on the PC now, so only the second one is still to do.
  await expect(add).toBeEnabled();
  await add.click();
  await expect(sheet).toHaveCount(0);
  expect(await names()).toEqual([["attach", "notes.md"]]);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
    "For the trip\n@file:attachments/Tickets.pdf\n@file:attachments/notes.md ",
  );
});

test("adds what another app shares to the draft of a chat", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  // Every other change fails, and the slow ones wait for `goOn`.
  const asked = await openGateway(page, "&offline&steps");
  const goOn = (detail: string) =>
    page.evaluate((step) => {
      dispatchEvent(new CustomEvent("hermes-fixture-step", { detail: step }));
    }, detail);
  const png = (await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } })).toString(
    "base64",
  );
  const share = (
    number: number,
    text: string,
    images: string[] = [],
    more: { error?: string; chat?: string } = {},
  ) =>
    page.evaluate(
      (detail) => void dispatchEvent(new CustomEvent("hermes-fixture-share", { detail })),
      {
        id: `00000000-0000-4000-8000-00000000000${number}`,
        text,
        images: images.map((name) => ({
          uri: `data:image/png;name=${name};base64,${png}`,
          name,
          mime: "image/png",
          size: 64,
        })),
        files: [],
        createdAt: number,
        ...more,
      },
    );
  await share(1, "A walk along the river");
  await share(2, "", ["map.png", "harbour.png"]);
  const sheet = page.getByRole("dialog").filter({ hasText: "Shared with Hermes" });
  await expect(sheet.getByRole("heading", { name: "Shared with Hermes (2)" })).toBeVisible();
  await expectUsableControls(page);

  // It can wait, and says so.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Review shared item (2)" }).click();
  const add = sheet.getByRole("button", { name: "Add to draft" });
  await expect(add).toBeDisabled();
  await sheet.getByRole("textbox", { name: "Shared text" }).fill("A walk along the Saône");
  await sheet.getByRole("textbox", { name: "Find a destination chat" }).fill("trav");
  await expect(sheet.getByRole("radio", { name: "Design review" })).toHaveCount(0);
  const travel = sheet.getByRole("radio", { name: "Travel planning" });
  await travel.click();
  await expect(travel).toBeChecked();
  await add.click();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(message).toHaveValue("A walk along the Saône");

  // The second share starts a new chat. Each of its images uploads there, and only once.
  await expect(sheet.getByRole("heading", { name: "Shared with Hermes" })).toBeVisible();
  await expect(sheet.getByRole("img", { name: "map.png" })).toBeVisible();
  await expect(add).toBeDisabled();
  await sheet.getByRole("radio", { name: "New chat · gateway defaults" }).click();
  await add.click();
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await add.click();
  await goOn("upload");
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  // The new chat is there now, so the next try uses it.
  await expect(sheet.getByRole("radio", { name: "Untitled chat" })).toBeChecked();
  await add.click();
  await sheet.getByRole("button", { name: "Cancel preparation" }).click();
  await expect(add).toBeEnabled();
  expect(await asked()).toEqual([["create", {}]]);
  await add.click();
  await goOn("upload");
  await expect.poll(asked).toEqual([["upload", { filename: "map.png", mime: "image/png" }]]);
  await goOn("upload");
  await expect(sheet.getByText("Hermes is not reachable")).toBeVisible();
  await add.click();
  await goOn("upload");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove image 2" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove image 3" })).toHaveCount(0);
  await expect(message).toHaveValue("");
  expect(await asked()).toEqual([["upload", { filename: "harbour.png", mime: "image/png" }]]);

  // A share that came incomplete says so, and goes only after a question.
  await share(3, "Half a page", [], { error: "One image could not be read." });
  await expect(sheet.getByText("One image could not be read.")).toBeVisible();
  const discard = sheet.getByRole("button", { name: "Discard shared item" });
  await discard.click();
  const question = page.getByRole("dialog").filter({ hasText: "Discard shared item?" });
  await question.getByRole("button", { name: "Keep" }).click();
  await expect(sheet.getByRole("textbox", { name: "Shared text" })).toHaveValue("Half a page");
  await discard.click();
  await question.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(sheet).toHaveCount(0);

  // Android's share sheet can name a chat. One that this phone does not list is not used.
  const chosen = sheet.getByRole("radio", { checked: true });
  await share(4, "For nobody", [], { chat: "elsewhere" });
  await expect(add).toBeVisible();
  await expect(chosen).toHaveCount(0);
  await expect(add).toBeDisabled();
  await afterDoubleTapTime(page);
  await discard.click();
  await question.getByRole("button", { name: "Discard", exact: true }).click();
  await share(5, "Pack the tent", [], { chat: "travel" });
  await expect(chosen).toHaveAccessibleName("Travel planning");
  await expect(sheet.getByRole("radio").nth(1)).toHaveAccessibleName("Travel planning");
  await afterDoubleTapTime(page);
  await add.click();
  await expect(sheet).toHaveCount(0);
  await expect(message).toHaveValue(/A walk along the Saône\s+Pack the tent/);
});

/** Steers the clock and what the app hears and speaks. Installs the clock, so call it first. */
async function voiceStage(page: Page) {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.clock.install();
  /** The microphone is read ten times a second, and a gap in that would pause the conversation. */
  const pass = async (ms: number) => {
    for (let at = 0; at < ms; at += 100) await page.clock.runFor(100);
  };
  const tell = (event: string, detail: unknown) =>
    page.evaluate(
      ([name, value]) => {
        dispatchEvent(new CustomEvent(name as string, { detail: value }));
      },
      [event, detail],
    );
  const microphone = (detail: object) => tell("hermes-fixture-microphone", detail);
  const says = async (words: string | null) => {
    await expect(page.getByText("Getting the mic ready")).toBeVisible();
    await pass(1000);
    await expect(page.getByText("I'm listening")).toBeVisible();
    await microphone({ level: -15, words });
    await pass(600);
    await expect(page.getByText("I hear you", { exact: true })).toBeVisible();
    await microphone({ level: -60 });
    await pass(500);
    await expect(page.getByText("Finishing your sentence")).toBeVisible();
    await pass(1200);
  };
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  const status = (text: string | RegExp) => page.getByText(text).first();
  return { pass, tell, microphone, says, button, status };
}

test("holds a conversation by voice, with pauses, a refusal and an interruption", async ({
  page,
}) => {
  const { pass, tell, microphone, says, button, status } = await voiceStage(page);
  const asked = await openGateway(page, "&offline"); // every other message cannot be sent
  await openDesign(page);
  await page.clock.pauseAt(Date.now() + 60_000);

  await microphone({ allowed: false });
  await button("Talk in this chat").click();
  await expect(page.getByText("VOICE CONVERSATION")).toBeVisible();
  await expect(status("Microphone permission is needed.")).toBeVisible();
  await expectUsableControls(page);
  await microphone({ allowed: true });

  // Each problem pauses the conversation and says why. Nothing is sent by itself after that.
  await button("Resume").click();
  await says(null);
  await expect(status("Could not transcribe. Tap Resume to try again.")).toBeVisible();
  await button("Resume").click();
  await says("What is next?");
  await expect(status("Could not save the message. Tap Resume to try again.")).toBeVisible();
  expect(await asked()).toEqual([]);

  await button("Resume").click();
  await says("What is next?");
  await expect(status("Preparing audio")).toBeVisible();
  await tell("hermes-fixture-audio", "ready");
  await expect(status("Hermes is speaking")).toBeVisible();
  await expectUsableControls(page);

  // A tap interrupts the reply. After a reply that ends, it listens again by itself.
  await button("Interrupt and speak").click();
  await says("And after that?");
  await expect(status("Could not save the message. Tap Resume to try again.")).toBeVisible();
  await button("Resume").click();
  await says("And after that?");
  await expect(status("Preparing audio")).toBeVisible();
  await tell("hermes-fixture-audio", "ready");
  await tell("hermes-fixture-audio", "finish");
  await expect(status("Getting ready to listen")).toBeVisible();
  await pass(400);
  await expect(status("Getting the mic ready")).toBeVisible();
  const sent = { session_id: "design", attachments: undefined };
  expect(await asked()).toEqual([
    ["send", { ...sent, text: "What is next?" }],
    ["send", { ...sent, text: "And after that?" }],
  ]);

  // It does not listen to silence for ever.
  for (let round = 0; round < 3; round++) await pass(8500);
  await expect(status("No speech detected. Tap Resume to try again.")).toBeVisible();

  await button("End voice").click();
  const question = page.getByRole("dialog").filter({ hasText: "End voice conversation?" });
  await question.getByRole("button", { name: "Keep open" }).click();
  await expect(page.getByText("VOICE CONVERSATION")).toBeVisible();
  await button("End voice").first().click();
  await question.getByRole("button", { name: "End voice" }).click();
  await expect(page.getByText("VOICE CONVERSATION")).toHaveCount(0);
  await expect(page.getByText("Synthetic reply to And after that?.")).toBeVisible();
  // What was typed before is still there.
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(
    "Review the proposed layout",
  );
});

test("starts to speak while Hermes still writes, and can be interrupted", async ({ page }) => {
  const { pass, tell, says, button, status } = await voiceStage(page);
  await page.addInitScript(() => {
    (window as any).spoken = [];
    addEventListener("hermes-fixture-spoken", (event) =>
      (window as any).spoken.push((event as CustomEvent).detail),
    );
  });
  const spoken = () => page.evaluate(() => (window as any).spoken.splice(0));
  await openGateway(page, "&writes");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Chats", exact: true }).click();
  const early = page.getByRole("switch", { name: "Start speaking early (trial)" });
  await expect(early).not.toBeChecked();
  await early.click();
  await expect(early).toBeChecked();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await openDesign(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  let turn = 0;
  const hermes = (type: string, payload: object) =>
    tell("hermes-fixture-event", { type, admission_id: `fixture-${turn}`, payload });
  const writes = (text: string | null) => hermes("message.delta", { text });

  await button("Talk in this chat").click();
  await says("What broke the build?");
  await expect(status("Waiting for Hermes")).toBeVisible();
  turn = 1;
  // A remark is spoken when it is complete. Then the conversation waits while Hermes works.
  await writes("I will look at ");
  expect(await spoken()).toEqual([]);
  await writes("the logs.");
  await writes(null);
  await hermes("message.interim", { text: "I will look at the logs.", already_streamed: true });
  await expect(status("Preparing audio")).toBeVisible();
  await tell("hermes-fixture-audio", "ready");
  await expect(status("Hermes is speaking")).toBeVisible();
  await tell("hermes-fixture-audio", "finish");
  await expect(status("Waiting for Hermes")).toBeVisible();
  await expect(status("Hermes is working on your message.")).toBeVisible();
  await expect(button(/^(Interrupt and speak|Stop the voice)$/)).toHaveCount(0);

  // The reply starts before it is complete, and nothing of it is spoken twice.
  await writes("The disk of the server was full. I have made some room. Run:\n\n```sh\nnpm test. ");
  expect(await spoken()).toEqual([
    "I will look at the logs.",
    "The disk of the server was full. I have made some room. Run:",
  ]);
  await tell("hermes-fixture-audio", "ready");
  const reply =
    "The disk of the server was full. I have made some room. Run:\n\n```sh\nnpm test. \n```\n\nBye.";
  await hermes("message.complete", { status: "complete", text: reply });
  await pass(100);
  expect(await spoken()).toEqual(["The code is in chat. Bye."]);
  await tell("hermes-fixture-audio", "ready");
  await tell("hermes-fixture-audio", "finish");
  await expect(status("Hermes is speaking")).toBeVisible();
  await tell("hermes-fixture-audio", "finish");
  await expect(status("Getting ready to listen")).toBeVisible();
  await pass(400);

  // After an interruption Hermes finishes its work in silence, and then it listens.
  await says("What else?");
  turn = 2;
  await writes("There is one more thing that you should know about. It");
  await tell("hermes-fixture-audio", "ready");
  await expect(status("Tap the orb to stop the voice.")).toBeVisible();
  await button("Stop the voice").click();
  await expect(status("I will listen as soon as Hermes is done.")).toBeVisible();
  await spoken();
  await writes(" is about the backup of last night, which did not run. ");
  await hermes("message.complete", {
    status: "complete",
    text: "There is one more thing that you should know about. It is about the backup.",
  });
  await pass(500);
  expect(await spoken()).toEqual([]);
  await expect(status("Getting the mic ready")).toBeVisible();

  // A paused conversation says why it cannot go on yet.
  await says("Then tell me.");
  await button("Pause").click();
  await button("Resume").click();
  await expect(status(/^Hermes is still working on your message\./)).toBeVisible();
  turn = 3;
  await hermes("message.complete", { status: "complete", text: "It did not run." });
  await pass(100);
  expect(await spoken()).toEqual([]);
  await button("Resume").click();
  await expect(status("Getting the mic ready")).toBeVisible();

  // It also goes on when only the chat learns that the turn has ended.
  await says("And today?");
  await tell("hermes-fixture-event", { type: "session.replay_gap" });
  await expect(status("Conversation paused because chat events were missed.")).toBeVisible();
  await page.clock.fastForward(118_000);
  await button("Resume").click();
  await expect(status(/^Hermes is still working on your message\./)).toBeVisible();
  await tell("hermes-fixture-event", {
    type: "message.complete",
    session_id: "not for the voice screen",
    admission_id: "fixture-4",
    payload: { status: "complete", text: "It ran." },
  });
  await button("Resume").click();
  await expect(status("Getting the mic ready")).toBeVisible();
  // The two minutes that it would have waited for that turn do not end the new recording.
  await pass(4000);
  await expect(status("I'm listening")).toBeVisible();
});

test("shows what became of each sent message and what is safe to do", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?scenario=deliveries&offline");
  await openDesign(page);
  await page.getByRole("button", { name: "Waiting to send. Delivery history" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Delivery history", { exact: true })).toBeVisible();
  const labels = [
    "Waiting to be sent",
    "Delivery unknown",
    "Delivery unknown",
    "Confirmed by Hermes",
    "Hermes lost track of it",
    "Finished",
  ];
  await expect(sheet.getByText(new RegExp(`^(${labels.join("|")})$`))).toHaveText(labels);
  await expect(sheet.getByText("Saved on this phone")).toHaveCount(5);
  await expect(sheet.getByText("Sent again, as the same message")).toHaveCount(1);
  // Only the message that Hermes can recognise by its ID can be sent again.
  await expect(sheet.getByRole("button", { name: /^Retry/ })).toHaveCount(1);
  await expect(sheet.getByText(/The app does not repeat a steer/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await sheet.getByRole("button", { name: "Retry. Order the paper" }).click();
  await expect(sheet.getByRole("button", { name: /^Retry/ })).toHaveCount(0);
  await expect(sheet.getByText("Confirmed by Hermes", { exact: true })).toHaveCount(2);

  const ask = sheet.getByRole("button", { name: "Ask Hermes about it. Book the room" });
  await afterDoubleTapTime(page);
  await ask.click();
  const failed = page.getByRole("dialog").filter({ hasText: "Could not check this message" });
  await failed.getByRole("button", { name: "OK" }).click();
  await afterDoubleTapTime(page);
  await ask.click();
  await expect(ask).toHaveCount(0);
  await expect(sheet.getByText("Finished", { exact: true })).toHaveCount(2);

  await page.getByRole("button", { name: "Close" }).last().click();
  await page.getByRole("button", { name: /^Chat settings for/ }).click();
  await page.getByRole("button", { name: "Delivery history", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Finished", { exact: true })).toHaveCount(2);
});
