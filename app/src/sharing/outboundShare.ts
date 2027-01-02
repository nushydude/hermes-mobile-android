import { Directory, File, Paths } from "expo-file-system";
import { Linking, Share } from "react-native";
import { isAllowedPublicMapUrl } from "../components/destinationShare";
import { shareFile } from "./nativeSharing";

export type OutboundShareOutcome = "shared" | "dismissed";
export type OutboundShareResult = { outcome: OutboundShareOutcome };
export type OutboundFile = { name: string; mime: string; content: string };

export type OutboundShareAdapter = {
  shareText(message: string, options?: { dialogTitle?: string }): Promise<OutboundShareResult>;
  shareFile(file: OutboundFile): Promise<void>;
  openMapsUrl(url: string): Promise<void>;
};

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export const outboundShare: OutboundShareAdapter = {
  shareText: async (message, options) => {
    if (!message) throw new Error("Nothing to share");
    try {
      // Android drops Share.share({ url }); always pass text and URLs via message (EXTRA_TEXT).
      const result = await Share.share(
        { message },
        options?.dialogTitle ? { dialogTitle: options.dialogTitle } : undefined,
      );
      return {
        outcome: result.action === Share.dismissedAction ? "dismissed" : "shared",
      };
    } catch (error) {
      if (isAbortError(error)) return { outcome: "dismissed" };
      throw error;
    }
  },
  shareFile: async ({ name, mime, content }) => {
    // The sweep of temporary files deletes it after an hour, when the other app has read it.
    const folder = new Directory(Paths.cache, "hermes-exports");
    folder.create({ idempotent: true });
    const file = new File(folder, name);
    await file.write(content);
    await shareFile(file.contentUri, mime, name);
  },
  openMapsUrl: async (url) => {
    if (!isAllowedPublicMapUrl(url)) {
      throw new Error("Only public HTTPS map links can be opened.");
    }
    await Linking.openURL(url);
  },
};
