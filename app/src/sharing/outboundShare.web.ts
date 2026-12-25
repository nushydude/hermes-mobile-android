import { isAllowedPublicMapUrl } from "../components/destinationShare";
import type {
  OutboundFile,
  OutboundShareAdapter,
  OutboundShareOutcome,
  OutboundShareResult,
} from "./outboundShare";

export type { OutboundFile, OutboundShareAdapter, OutboundShareOutcome, OutboundShareResult };

export type WebOutboundShareRecord = {
  kind: "share" | "file" | "open_maps";
  payload: string;
  name?: string;
  mime?: string;
  dialogTitle?: string;
};

type WebOutboundShareStub = {
  shareText?: (
    message: string,
    options?: { dialogTitle?: string },
  ) => Promise<OutboundShareResult> | OutboundShareResult;
  openMapsUrl?: (url: string) => Promise<void> | void;
};

type WebShareGlobal = typeof globalThis & {
  __hermesOutboundShares?: WebOutboundShareRecord[];
  __hermesOutboundShareStub?: WebOutboundShareStub;
};

function recordWebShare(entry: WebOutboundShareRecord) {
  const host = globalThis as WebShareGlobal;
  if (!Array.isArray(host.__hermesOutboundShares)) host.__hermesOutboundShares = [];
  host.__hermesOutboundShares.push(entry);
  if (typeof globalThis.dispatchEvent === "function" && typeof CustomEvent === "function") {
    globalThis.dispatchEvent(new CustomEvent("hermes-outbound-share", { detail: entry }));
  }
}

// Deterministic browser-preview adapter: never triggers external navigation or depends on navigator.share.
export const outboundShare: OutboundShareAdapter = {
  shareText: async (message, options) => {
    if (!message) throw new Error("Nothing to share");
    recordWebShare({ kind: "share", payload: message, dialogTitle: options?.dialogTitle });
    const stub = (globalThis as WebShareGlobal).__hermesOutboundShareStub;
    if (stub?.shareText) return await stub.shareText(message, options);
    return { outcome: "shared" };
  },
  shareFile: async ({ name, mime, content }) =>
    recordWebShare({ kind: "file", payload: content, name, mime }),
  openMapsUrl: async (url) => {
    if (!isAllowedPublicMapUrl(url)) {
      throw new Error("Only public HTTPS map links can be opened.");
    }
    recordWebShare({ kind: "open_maps", payload: url });
    const stub = (globalThis as WebShareGlobal).__hermesOutboundShareStub;
    if (stub?.openMapsUrl) {
      await stub.openMapsUrl(url);
    }
  },
};
