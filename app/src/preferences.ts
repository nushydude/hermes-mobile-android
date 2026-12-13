import { useSyncExternalStore } from "react";
import { readPreference, writePreference } from "./preferenceDatabase";

const row = readPreference("show_activity");
let showActivity = row === "1";
const listeners = new Set<() => void>();

export function setShowActivity(value: boolean) {
  writePreference("show_activity", value ? "1" : "0");
  showActivity = value;
  listeners.forEach((listener) => listener());
}
export function useShowActivity() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => showActivity,
    () => false,
  );
}

export type MonitorMode = "off" | "whileturnruns" | "always";
const monitorRow = readPreference("monitor_mode");
let monitorMode: MonitorMode =
  monitorRow === "always" || monitorRow === "whileturnruns" ? monitorRow : "off";
const monitorListeners = new Set<() => void>();
export function getMonitorMode() {
  return monitorMode;
}
export function subscribeMonitorMode(listener: () => void) {
  monitorListeners.add(listener);
  return () => {
    monitorListeners.delete(listener);
  };
}
export function setMonitorMode(value: MonitorMode) {
  writePreference("monitor_mode", value);
  monitorMode = value;
  monitorListeners.forEach((listener) => listener());
}
export function useMonitorMode() {
  return useSyncExternalStore(subscribeMonitorMode, getMonitorMode, () => "off" as MonitorMode);
}

// Only the opt-in choice is stored; the timings themselves stay in memory.
export function getCollectTimings() {
  return readPreference("collect_timings") === "1";
}
export function setCollectTimings(value: boolean) {
  writePreference("collect_timings", value ? "1" : "0");
}

// Unset retains the pre-existing behavior: voice replies spoken, typed replies silent.
const speakRow = readPreference("speak_replies");
let speakReplies: boolean | null = speakRow === "1" ? true : speakRow === "0" ? false : null;
const speakListeners = new Set<() => void>();
export function getSpeakReplies() {
  return speakReplies;
}
export function subscribeSpeakReplies(listener: () => void) {
  speakListeners.add(listener);
  return () => {
    speakListeners.delete(listener);
  };
}
export function setSpeakReplies(value: boolean) {
  writePreference("speak_replies", value ? "1" : "0");
  speakReplies = value;
  speakListeners.forEach((listener) => listener());
}
export function useSpeakReplies() {
  return useSyncExternalStore(subscribeSpeakReplies, getSpeakReplies, () => null);
}

const backgroundAudioRow = readPreference("background_audio");
let backgroundAudio = backgroundAudioRow === "1";
const backgroundAudioListeners = new Set<() => void>();
export function getBackgroundAudio() {
  return backgroundAudio;
}
export function subscribeBackgroundAudio(listener: () => void) {
  backgroundAudioListeners.add(listener);
  return () => {
    backgroundAudioListeners.delete(listener);
  };
}
export function setBackgroundAudio(value: boolean) {
  writePreference("background_audio", value ? "1" : "0");
  backgroundAudio = value;
  backgroundAudioListeners.forEach((listener) => listener());
}
export function useBackgroundAudio() {
  return useSyncExternalStore(subscribeBackgroundAudio, getBackgroundAudio, () => false);
}

const placeBriefingTriggersRow = readPreference("place_briefing_triggers");
let placeBriefingTriggers = placeBriefingTriggersRow === "1";
const placeBriefingTriggersListeners = new Set<() => void>();
export function getPlaceBriefingTriggers() {
  return placeBriefingTriggers;
}
export function subscribePlaceBriefingTriggers(listener: () => void) {
  placeBriefingTriggersListeners.add(listener);
  return () => {
    placeBriefingTriggersListeners.delete(listener);
  };
}
export function setPlaceBriefingTriggers(value: boolean) {
  writePreference("place_briefing_triggers", value ? "1" : "0");
  placeBriefingTriggers = value;
  placeBriefingTriggersListeners.forEach((listener) => listener());
}
export function usePlaceBriefingTriggers() {
  return useSyncExternalStore(
    subscribePlaceBriefingTriggers,
    getPlaceBriefingTriggers,
    () => false,
  );
}

const widgetShowTitlesRow = readPreference("widget_show_titles");
let widgetShowTitles = widgetShowTitlesRow === "1";
const widgetShowTitlesListeners = new Set<() => void>();
export function getWidgetShowTitles() {
  return widgetShowTitles;
}
export function subscribeWidgetShowTitles(listener: () => void) {
  widgetShowTitlesListeners.add(listener);
  return () => {
    widgetShowTitlesListeners.delete(listener);
  };
}
export function setWidgetShowTitles(value: boolean) {
  writePreference("widget_show_titles", value ? "1" : "0");
  widgetShowTitles = value;
  widgetShowTitlesListeners.forEach((listener) => listener());
}
export function useWidgetShowTitles() {
  return useSyncExternalStore(subscribeWidgetShowTitles, getWidgetShowTitles, () => false);
}

const SINCE_YOU_LEFT_PREF_KEY = "since_you_left_reviewed_v1";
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

let reviewedByOrigin: Record<string, number> = parseReviewedMap(
  readPreference(SINCE_YOU_LEFT_PREF_KEY),
);
const sinceYouLeftListeners = new Set<() => void>();

function normalizeOriginKey(origin: string): string {
  return typeof origin === "string" ? origin.trim() : "";
}

function persistReviewedMap(next: Record<string, number>) {
  const entries = Object.entries(next);
  if (entries.length > MAX_REVIEWED_ORIGINS) {
    entries.sort((a, b) => b[1] - a[1]);
    next = Object.fromEntries(entries.slice(0, MAX_REVIEWED_ORIGINS));
  }
  reviewedByOrigin = next;
  writePreference(SINCE_YOU_LEFT_PREF_KEY, JSON.stringify(next));
  sinceYouLeftListeners.forEach((listener) => listener());
}

export function getSinceYouLeftLastReviewedAt(origin: string): number | null {
  const key = normalizeOriginKey(origin);
  if (!key) return null;
  const value = reviewedByOrigin[key];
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
    ...reviewedByOrigin,
    [key]: ts,
  });
  return ts;
}

export function clearSinceYouLeftHistory(origin: string): void {
  const key = normalizeOriginKey(origin);
  if (!key || !(key in reviewedByOrigin)) return;
  const next = { ...reviewedByOrigin };
  delete next[key];
  persistReviewedMap(next);
}

export function subscribeSinceYouLeft(listener: () => void) {
  sinceYouLeftListeners.add(listener);
  return () => {
    sinceYouLeftListeners.delete(listener);
  };
}

export function useSinceYouLeftLastReviewedAt(origin: string): number | null {
  const key = normalizeOriginKey(origin);
  return useSyncExternalStore(
    subscribeSinceYouLeft,
    () => getSinceYouLeftLastReviewedAt(key),
    () => null,
  );
}
