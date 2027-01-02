import { AppState } from "react-native";
import { Directory, type File, Paths } from "expo-file-system";
import { appManager } from "./state";

/** Photos, recordings and spoken replies in the app's cache folder. */
const OURS = /^(?:hermes-.*|ImagePicker|ImageManipulator|Audio)$/;
/** Pictures and lists that Android keeps, so that it need not load them again. */
const LOADED = /^(?:http-cache|image_cache)$/;
const cached = (names: RegExp) =>
  new Directory(Paths.cache).list().filter(({ name }) => names.test(name));
/** Leaves out the files in `keep`, given by their address. */
export function eraseTemporaryFiles(keep: string[] = []) {
  const erase = (entry: File | Directory) => {
    if (entry instanceof Directory && keep.some((uri) => uri.startsWith(entry.uri)))
      entry.list().forEach(erase);
    else if (!keep.includes(entry.uri)) entry.delete();
  };
  for (const entry of [...cached(OURS), ...cached(LOADED)]) erase(entry);
}

const HOUR = 60 * 60_000;
/**
 * Deletes what no draft shows any more: sent and removed images, and what a crash left behind. A
 * recent file can still be on its way into a draft.
 */
export async function sweepTemporaryFiles() {
  const before = Date.now() - HOUR;
  const sweep = async (entry: File | Directory): Promise<void> => {
    try {
      if (entry instanceof Directory) for (const child of entry.list()) await sweep(child);
      else if ((entry.modificationTime ?? Infinity) < before)
        if (!(await appManager.isDraftImage(entry.uri))) entry.delete();
    } catch {
      // Something else deleted it first. The other files must still go.
    }
  };
  for (const entry of cached(OURS)) await sweep(entry);
}
/** Whenever the app goes to the background, because then nobody waits for the disk. */
export function watchTemporaryFiles(): () => void {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") void sweepTemporaryFiles().catch(() => {});
  });
  return () => subscription.remove();
}
