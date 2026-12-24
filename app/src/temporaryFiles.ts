import { Directory, type File, Paths } from "expo-file-system";

/** Photos, recordings and spoken replies in the app's cache folder. */
const OURS = /^(?:hermes-.*|ImagePicker|ImageManipulator|Audio)$/;
/** Leaves out the files in `keep`, given by their address. */
export function eraseTemporaryFiles(keep: string[] = []) {
  const erase = (entry: File | Directory) => {
    if (entry instanceof Directory && keep.some((uri) => uri.startsWith(entry.uri)))
      entry.list().forEach(erase);
    else if (!keep.includes(entry.uri)) entry.delete();
  };
  for (const entry of new Directory(Paths.cache).list()) if (OURS.test(entry.name)) erase(entry);
}
