import { Linking, Share } from "react-native";
import { isAllowedPublicMapUrl } from "../components/destinationShare";

export type OutboundShareOutcome = "shared" | "dismissed";
export type OutboundShareResult = { outcome: OutboundShareOutcome };

export type OutboundShareAdapter = {
  shareText(message: string, options?: { dialogTitle?: string }): Promise<OutboundShareResult>;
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
  openMapsUrl: async (url) => {
    if (!isAllowedPublicMapUrl(url)) {
      throw new Error("Only public HTTPS map links can be opened.");
    }
    await Linking.openURL(url);
  },
};
