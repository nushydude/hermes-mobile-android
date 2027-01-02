import { File, Paths } from "expo-file-system";

/** Copies a shared image to the cache of this app, because its source goes with the share. */
export function copySharedImage(source: string, name: string) {
  const copy = new File(Paths.cache, name);
  new File(source).copy(copy);
  return {
    uri: copy.uri,
    size: copy.size,
    base64: () => copy.base64(),
    remove: () => {
      try {
        if (copy.exists) copy.delete();
      } catch {
        // The sweep of temporary files gets it later.
      }
    },
  };
}
