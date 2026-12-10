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
