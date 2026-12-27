import type {
  IncomingShare,
  IncomingShareEvent,
  IncomingShareImage,
  RecentChat,
} from "./nativeSharing";

export type { IncomingShare, IncomingShareEvent, IncomingShareImage, RecentChat };

/** What other apps shared. A browser test adds to it with a `hermes-fixture-share` event. */
let shares: IncomingShare[] = [];
const listeners = new Set<(event: IncomingShareEvent) => void>();
globalThis.addEventListener?.("hermes-fixture-share", (event) => {
  shares = [...shares, (event as CustomEvent<IncomingShare>).detail];
  listeners.forEach((listener) => listener({}));
});

export const getPendingShares = async () => shares;
export const discardShare = async (id: string) => {
  shares = shares.filter((share) => share.id !== id);
};
export const setRecentChats = async (_offered: RecentChat[], _others: RecentChat[]) => true;
export const shareFile = async (_uri: string, _mime: string, _name: string) => {};
export const subscribeIncomingShares = (listener: (event: IncomingShareEvent) => void) => {
  listeners.add(listener);
  return { remove: () => void listeners.delete(listener) };
};
