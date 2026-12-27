import { useSyncExternalStore } from "react";
import { readPreference, writePreference } from "./preferenceDatabase";

/**
 * One saved setting, read when it is first used. While storage cannot be read it has its default
 * value, and it is read again later.
 */
export function preference<T>(
  key: string,
  parse: (saved: string | undefined) => T,
  format: (value: T) => string,
) {
  const listeners = new Set<() => void>();
  let value: { current: T } | null = null;
  let known = false;
  const tell = () => listeners.forEach((listener) => listener());
  const get = () => {
    if (known) return value!.current;
    const saved = readPreference(key);
    known = saved !== null;
    // Others still show the default. This can be a render, which must not start another.
    if (known && value) queueMicrotask(tell);
    if (known || !value) value = { current: parse(saved ?? undefined) };
    return value.current;
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    subscribe,
    /** Whether the saved value was read or replaced, so that `get` is not just the default. */
    isKnown: () => {
      get();
      return known;
    },
    /** Throws and changes nothing when the value could not be saved. */
    set(next: T) {
      writePreference(key, format(next));
      value = { current: next };
      known = true;
      tell();
    },
    use: () => useSyncExternalStore(subscribe, get, () => parse(undefined)),
  };
}
const flag = (key: string) =>
  preference(
    key,
    (saved) => saved === "1",
    (value) => (value ? "1" : "0"),
  );

const showActivity = flag("show_activity");
export const setShowActivity = showActivity.set;
export const useShowActivity = showActivity.use;

const appLock = flag("app_lock");
/** Also true while storage cannot be read, because the owner may have turned it on. */
export const isAppLockWanted = () => !appLock.isKnown() || appLock.get();
export const saveAppLockWanted = appLock.set;
export const useAppLockWanted = () =>
  useSyncExternalStore(appLock.subscribe, isAppLockWanted, isAppLockWanted);

const scrollCode = flag("scroll_code");
export const setScrollCode = scrollCode.set;
/** Whether code keeps its long lines and scrolls sideways, instead of wrapping them. */
export const useScrollCode = scrollCode.use;

export type MonitorMode = "off" | "whileturnruns" | "always";
const monitorMode = preference<MonitorMode>(
  "monitor_mode",
  (saved) => (saved === "always" || saved === "whileturnruns" ? saved : "off"),
  (value) => value,
);
export const getMonitorMode = monitorMode.get;
export const subscribeMonitorMode = monitorMode.subscribe;
/** False while storage cannot be read. The mode then reads as off, whatever the owner chose. */
export const isMonitorModeKnown = monitorMode.isKnown;
export const setMonitorMode = monitorMode.set;
export const useMonitorMode = monitorMode.use;

// Only the opt-in choice is stored; the timings themselves stay in memory.
export function getCollectTimings() {
  return readPreference("collect_timings") === "1";
}
export function setCollectTimings(value: boolean) {
  writePreference("collect_timings", value ? "1" : "0");
}

// Unset retains the pre-existing behavior: voice replies spoken, typed replies silent.
const speakReplies = preference<boolean | null>(
  "speak_replies",
  (saved) => (saved === "1" ? true : saved === "0" ? false : null),
  (value) => (value ? "1" : "0"),
);
export const getSpeakReplies = speakReplies.get;
export const subscribeSpeakReplies = speakReplies.subscribe;
export const setSpeakReplies: (value: boolean) => void = speakReplies.set;
export const useSpeakReplies = speakReplies.use;

const backgroundAudio = flag("background_audio");
export const getBackgroundAudio = backgroundAudio.get;
export const subscribeBackgroundAudio = backgroundAudio.subscribe;
export const setBackgroundAudio = backgroundAudio.set;
export const useBackgroundAudio = backgroundAudio.use;

const placeBriefingTriggers = flag("place_briefing_triggers");
export const getPlaceBriefingTriggers = placeBriefingTriggers.get;
export const subscribePlaceBriefingTriggers = placeBriefingTriggers.subscribe;
export const setPlaceBriefingTriggers = placeBriefingTriggers.set;
export const usePlaceBriefingTriggers = placeBriefingTriggers.use;

/** Chat names in the widget, on the app icon and in Android's share sheet. */
const widgetShowTitles = flag("widget_show_titles");
export const getWidgetShowTitles = widgetShowTitles.get;
export const isWidgetShowTitlesKnown = widgetShowTitles.isKnown;
export const subscribeWidgetShowTitles = widgetShowTitles.subscribe;
export const setWidgetShowTitles = widgetShowTitles.set;
export const useWidgetShowTitles = widgetShowTitles.use;

const MAX_REVIEWED_ORIGINS = 32;

function parseReviewedMap(raw: string | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [origin, value] of Object.entries(parsed as Record<string, unknown>)) {
      const key = origin.trim();
      if (!key) continue;
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        out[key] = Math.floor(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

const reviewed = preference("since_you_left_reviewed_v1", parseReviewedMap, JSON.stringify);
export const subscribeSinceYouLeft = reviewed.subscribe;

function normalizeOriginKey(origin: string): string {
  return typeof origin === "string" ? origin.trim() : "";
}

function persistReviewedMap(next: Record<string, number>) {
  // Saving would drop the other gateways.
  if (!reviewed.isKnown()) throw new Error("The phone's storage could not be read.");
  const entries = Object.entries(next);
  if (entries.length > MAX_REVIEWED_ORIGINS) {
    entries.sort((a, b) => b[1] - a[1]);
    next = Object.fromEntries(entries.slice(0, MAX_REVIEWED_ORIGINS));
  }
  reviewed.set(next);
}

export function getSinceYouLeftLastReviewedAt(origin: string): number | null {
  const key = normalizeOriginKey(origin);
  if (!key) return null;
  const value = reviewed.get()[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function markSinceYouLeftReviewed(origin: string, timestamp: number = Date.now()): number {
  const key = normalizeOriginKey(origin);
  const ts =
    typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0
      ? Math.floor(timestamp)
      : Date.now();
  if (!key) return ts;
  persistReviewedMap({
    ...reviewed.get(),
    [key]: ts,
  });
  return ts;
}

export function clearSinceYouLeftHistory(origin: string): void {
  const key = normalizeOriginKey(origin);
  if (!key || (reviewed.isKnown() && !(key in reviewed.get()))) return;
  const next = { ...reviewed.get() };
  delete next[key];
  persistReviewedMap(next);
}

export function useSinceYouLeftLastReviewedAt(origin: string): number | null {
  const key = normalizeOriginKey(origin);
  return useSyncExternalStore(
    subscribeSinceYouLeft,
    () => getSinceYouLeftLastReviewedAt(key),
    () => null,
  );
}
