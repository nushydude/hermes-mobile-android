import { useSyncExternalStore } from "react";

/** One visit of a chat. A new chat keeps it when it gets its real ID. */
type Visit = { epoch: number; navigation: number };

/** The visit whose images upload now. The chat screen can close meanwhile, for example for Setup. */
let running: Visit | null = null;
const listeners = new Set<() => void>();
const change = (next: Visit | null) => {
  running = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Returns what ends it. */
export function startImageUpload(visit: Visit) {
  change(visit);
  return () => {
    if (running === visit) change(null);
  };
}
export const isUploading = ({ epoch, navigation }: Visit) =>
  running?.epoch === epoch && running.navigation === navigation;
export const useIsUploading = (visit: Visit) =>
  useSyncExternalStore(subscribe, () => isUploading(visit));
