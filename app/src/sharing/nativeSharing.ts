import { requireNativeModule, type EventSubscription } from "expo-modules-core";

export type IncomingShareImage = { uri: string; name: string; mime: string; size: number };
export type IncomingShare = {
  id: string;
  text: string;
  images: IncomingShareImage[];
  createdAt: number;
  error?: string;
  /** The chat that was chosen in Android's share sheet. Another app can have made it up. */
  chat?: string;
};
export type RecentChat = { id: string; title: string; url: string };
export type IncomingShareEvent = { error?: string | null };

type NativeSharingModule = {
  getPendingShares(): Promise<IncomingShare[]>;
  discardShare(id: string): Promise<void>;
  shareFile(uri: string, mime: string, name: string): Promise<void>;
  setRecentChats(offered: RecentChat[], others: RecentChat[]): Promise<boolean>;
  addListener(
    name: "onSharesChanged",
    listener: (event: IncomingShareEvent) => void,
  ): EventSubscription;
};

const nativeSharing = requireNativeModule<NativeSharingModule>("HermesSharing");
export const getPendingShares = () => nativeSharing.getPendingShares();
export const discardShare = (id: string) => nativeSharing.discardShare(id);
/**
 * Replaces the chats that Android offers on the app icon and in its share sheet. The others are named
 * only where the owner put one on the home screen before. False if Android refused.
 */
export const setRecentChats = (offered: RecentChat[], others: RecentChat[]) =>
  nativeSharing.setRecentChats(offered, others);
/** Opens Android's share sheet. The address must be a content address of this app's own file. */
export const shareFile = (uri: string, mime: string, name: string) =>
  nativeSharing.shareFile(uri, mime, name);
export const subscribeIncomingShares = (listener: (event: IncomingShareEvent) => void) =>
  nativeSharing.addListener("onSharesChanged", listener);
