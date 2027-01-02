import { useSyncExternalStore } from "react";

/** One visit of a chat. A new chat keeps it when it gets its real ID. */
type Visit = { epoch: number; navigation: number };

/** The upload that runs now. The chat screen can close meanwhile, for example for Setup. */
let running: { visit: Visit; cancel: () => void } | null = null;
const listeners = new Set<() => void>();
const change = (next: typeof running) => {
  running = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Shows an upload of images or a file until `end`. A cancel ends it and aborts the signal. */
export function startUpload(visit: Visit) {
  const abort = new AbortController();
  const end = () => {
    if (running === upload) change(null);
  };
  const upload = {
    visit,
    cancel: () => {
      abort.abort();
      end();
    },
  };
  change(upload);
  return { signal: abort.signal, end };
}
/** Cancels the upload of this visit, or null when none runs. */
export const uploadCancel = ({ epoch, navigation }: Visit) =>
  running?.visit.epoch === epoch && running.visit.navigation === navigation ? running.cancel : null;
export const useUploadCancel = (visit: Visit) =>
  useSyncExternalStore(subscribe, () => uploadCancel(visit));
