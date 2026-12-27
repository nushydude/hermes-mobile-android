import type { PhoneFile } from "../components/fileAttachments";

/** The files of the browser preview have data addresses. */
export const savedFile = (uri: string, name: string, size: number): PhoneFile => ({
  name,
  size,
  bytes: async () => new Uint8Array(await (await fetch(uri)).arrayBuffer()),
});

/** Stands for a choice in Android's file picker. */
export const pickFile = async (): Promise<(PhoneFile & { remove: () => void }) | null> => ({
  ...savedFile("data:,%PDF-1.7", "Trip to Zürich.pdf", 2_411_724),
  remove: () => {},
});
