import { sessionUrl } from "../notificationCore";
import {
  getWidgetShowTitles,
  isWidgetShowTitlesKnown,
  subscribeWidgetShowTitles,
} from "../preferences";
import { appManager, isProvisionalSessionId, type SessionRow } from "../state";
import { setRecentChats, type RecentChat } from "./nativeSharing";

/** Launchers show about four, and the inbox and Ops are two of them. The share sheet can show all. */
const OFFERED = 4;
/** Any of these can be on the home screen, from a time when it was offered. */
const KNOWN = 200;
const MAX_TITLE = 100;

const usedAt = (row: SessionRow) => {
  const value = row.last_active_at;
  return (typeof value === "string" ? Date.parse(value) / 1000 : value) || 0;
};

/** The chats to offer, last used first, and the other ones that can be named. */
export function recentChats(sessions: readonly SessionRow[]) {
  const chats: RecentChat[] = sessions
    .filter(
      (row) =>
        !!row.title?.trim() &&
        !row.session_unavailable &&
        row.source !== "cron" &&
        !isProvisionalSessionId(row.id),
    )
    .sort((a, b) => usedAt(b) - usedAt(a))
    .slice(0, KNOWN)
    .map((row) => ({
      id: row.id,
      title: row.title!.trim().slice(0, MAX_TITLE),
      url: sessionUrl(row.id),
    }));
  // In a fixed order: which of them was used last changes nothing.
  const others = chats.slice(OFFERED).sort((a, b) => (a.id < b.id ? -1 : 1));
  return { offered: chats.slice(0, OFFERED), others };
}
const NONE: ReturnType<typeof recentChats> = { offered: [], others: [] };

/** Offers the recent chats on the app icon and in Android's share sheet, if the owner wants that. */
export function watchLauncherChats(): () => void {
  let origin: string | null = null;
  let shown = "";
  let seen: { sessions: readonly SessionRow[]; wanted: boolean } | null = null;
  const show = (chats: typeof NONE, key = JSON.stringify(chats)) => {
    shown = key;
    const failed = () => {
      // Tried again when the list changes the next time.
      if (shown === key) shown = "";
    };
    void setRecentChats(chats.offered, chats.others).then((done) => done || failed(), failed);
  };
  const update = () => {
    const { started, credentialsConfigured, sessions } = appManager.getState();
    // Until then nobody knows whether there is a gateway, or what the owner wants.
    if (!started || !isWidgetShowTitlesKnown()) return;
    const wanted = credentialsConfigured && getWidgetShowTitles();
    if (seen?.sessions === sessions && seen.wanted === wanted) return;
    seen = { sessions, wanted };
    const gateway = appManager.getConfiguredOrigin();
    // Chats of another gateway that are on the home screen cannot be opened any more.
    if (wanted && origin && gateway !== origin) show(NONE);
    if (gateway) origin = gateway;
    const chats = wanted ? recentChats(sessions) : NONE;
    const key = JSON.stringify(chats);
    if (key !== shown) show(chats, key);
  };
  const stop = [appManager.subscribe(update), subscribeWidgetShowTitles(update)];
  update();
  return () => stop.forEach((end) => end());
}
