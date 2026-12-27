import { File } from "expo-file-system";
import type { PhoneFile } from "../components/fileAttachments";
import { copyPickedFile } from "./nativeSharing";

/** A file that this app has a copy of. */
export const savedFile = (uri: string, name: string, size: number): PhoneFile => ({
  name,
  size,
  bytes: () => new File(uri).bytes(),
});

/** Opens Android's file picker. Null if the owner chose nothing. */
export async function pickFile(): Promise<(PhoneFile & { remove: () => void }) | null> {
  const picked = await File.pickFileAsync();
  if (picked.canceled) return null;
  const copy = await copyPickedFile(picked.result.uri);
  if ("error" in copy) throw new Error(copy.error);
  return {
    ...savedFile(copy.uri, copy.name, copy.size),
    remove: () => {
      try {
        new File(copy.uri).delete();
      } catch {
        // The sweep of temporary files gets it later.
      }
    },
  };
}
