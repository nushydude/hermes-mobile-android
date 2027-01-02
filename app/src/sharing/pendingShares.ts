import { appManager } from "../state";
import { discardShare, getPendingShares, type IncomingShare } from "./nativeSharing";

/**
 * The saved shares that no draft has yet. One that a draft already has is removed here, because the
 * app can stop between the two steps. A failure of that leaves the others usable and is tried again
 * at the next read. Null when `current` says that the answer is no longer wanted.
 */
export async function readPendingShares(current: () => boolean): Promise<IncomingShare[] | null> {
  const shares: IncomingShare[] = [];
  for (const share of await getPendingShares()) {
    if (!current()) return null;
    const owner = Object.entries(appManager.getState().chats).find(([, chat]) =>
      chat.importedShareIds?.includes(share.id),
    );
    if (!owner) {
      shares.push(share);
      continue;
    }
    try {
      // Save the draft again before its source goes, because an earlier save can have failed.
      await appManager.importSharedDraft(owner[0], share.id, "", []);
      if (!current()) return null;
      await discardShare(share.id);
    } catch {
      // The draft has it, so the list does not offer it again.
    }
  }
  return current() ? shares : null;
}
