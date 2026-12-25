import { beforeEach, describe, expect, it, vi } from "vitest";

const shareMock = vi.fn();
const openURLMock = vi.fn();
const files = vi.hoisted(() => ({
  saved: {} as Record<string, string>,
  create: vi.fn(),
  share: vi.fn(),
}));
vi.mock("./nativeSharing", () => ({ shareFile: files.share }));
vi.mock("expo-file-system", () => {
  class Directory {
    path: string;
    constructor(...parts: string[]) {
      this.path = parts.join("/");
    }
    create = files.create;
  }
  class File {
    contentUri: string;
    constructor(folder: Directory, name: string) {
      this.contentUri = `content://app/${folder.path}/${name}`;
    }
    write = async (content: string) => void (files.saved[this.contentUri] = content);
  }
  return { Directory, File, Paths: { cache: "cache" } };
});

vi.mock("react-native", () => ({
  Share: {
    share: (...args: unknown[]) => shareMock(...args),
    sharedAction: "sharedAction",
    dismissedAction: "dismissedAction",
  },
  Linking: {
    openURL: (...args: unknown[]) => openURLMock(...args),
  },
}));

import { outboundShare } from "./outboundShare";

describe("outboundShare native adapter", () => {
  beforeEach(() => {
    shareMock.mockReset();
    openURLMock.mockReset();
  });

  it("passes payloads strictly via message (not url) for Android compatibility", async () => {
    shareMock.mockResolvedValue({ action: "sharedAction" });
    const url = "https://www.google.com/maps/search/?api=1&query=Sydney%20Opera%20House";
    const result = await outboundShare.shareText(url, { dialogTitle: "Share destination" });
    expect(result).toEqual({ outcome: "shared" });
    expect(shareMock).toHaveBeenCalledWith({ message: url }, { dialogTitle: "Share destination" });
    const [contentArg] = shareMock.mock.calls[0];
    expect(contentArg).not.toHaveProperty("url");
  });

  it("treats dismissedAction and AbortError as normal dismissal", async () => {
    shareMock.mockResolvedValueOnce({ action: "dismissedAction" });
    expect(await outboundShare.shareText("123 Main St")).toEqual({ outcome: "dismissed" });

    const abort = Object.assign(new Error("User cancelled"), { name: "AbortError" });
    shareMock.mockRejectedValueOnce(abort);
    expect(await outboundShare.shareText("123 Main St")).toEqual({ outcome: "dismissed" });
  });

  it("rejects empty share payloads and propagates unexpected errors", async () => {
    await expect(outboundShare.shareText("")).rejects.toThrow("Nothing to share");
    shareMock.mockRejectedValueOnce(new Error("Activity failed"));
    await expect(outboundShare.shareText("123 Main St")).rejects.toThrow("Activity failed");
  });

  it("saves a file where the sweep of temporary files finds it, and then shares it", async () => {
    const uri = "content://app/cache/hermes-exports/Travel.md";
    files.share.mockImplementation(() => expect(files.saved[uri]).toBe("# Travel"));
    await outboundShare.shareFile({
      name: "Travel.md",
      mime: "text/markdown",
      content: "# Travel",
    });
    expect(files.share).toHaveBeenCalledExactlyOnceWith(uri, "text/markdown", "Travel.md");
    // The folder is there from the second file on.
    expect(files.create).toHaveBeenCalledWith({ idempotent: true });
  });

  it("opens only allowlisted HTTPS public map links via Linking.openURL", async () => {
    openURLMock.mockResolvedValue(undefined);
    const url = "https://maps.app.goo.gl/AbCdEf123456";
    await outboundShare.openMapsUrl(url);
    expect(openURLMock).toHaveBeenCalledWith(url);

    await expect(outboundShare.openMapsUrl("http://maps.google.com/?q=Sydney")).rejects.toThrow();
    await expect(outboundShare.openMapsUrl("https://example.com/maps")).rejects.toThrow();
    await expect(outboundShare.openMapsUrl("javascript:alert(1)")).rejects.toThrow();
    expect(openURLMock).toHaveBeenCalledTimes(1);
  });
});
