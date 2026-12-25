import { beforeEach, expect, it, vi } from "vitest";

type Entry = { name: string; uri: string; modificationTime?: number | null; list?: () => Entry[] };
const m = vi.hoisted(() => ({
  cache: [] as any[],
  deleted: [] as string[],
  drafts: new Set<string>(),
  change: undefined as undefined | ((state: string) => void),
  Directory: class {},
}));
vi.mock("expo-file-system", () => {
  class Directory extends m.Directory {
    list = () => m.cache;
  }
  return { Directory, Paths: { cache: "cache" } };
});
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_name: string, listener: (state: string) => void) => {
      m.change = listener;
      return { remove: () => (m.change = undefined) };
    },
  },
}));
vi.mock("./state", () => ({
  appManager: { isDraftImage: async (uri: string) => m.drafts.has(uri) },
}));
import { Directory } from "expo-file-system";
import { sweepTemporaryFiles, watchTemporaryFiles } from "./temporaryFiles";

const HOUR = 3_600_000;
const file = (path: string, hours: number | null): Entry => ({
  name: path.split("/").at(-1)!,
  uri: `file:///cache/${path}`,
  modificationTime: hours === null ? null : Date.now() - hours * HOUR,
  ...{ delete: () => void m.deleted.push(path) },
});
const folder = (name: string, ...files: Entry[]): Entry =>
  Object.assign(Object.create(Directory.prototype), {
    name,
    uri: `file:///cache/${name}/`,
    list: () => files,
    delete: () => void m.deleted.push(name),
  });
beforeEach(() => {
  m.deleted = [];
  m.drafts = new Set([
    "file:///cache/ImagePicker/draft.jpg",
    "file:///cache/hermes-share-draft.png",
  ]);
  m.cache = [
    folder(
      "ImagePicker",
      file("ImagePicker/sent.jpg", 2),
      file("ImagePicker/draft.jpg", 200),
      file("ImagePicker/uploading.jpg", 0.5),
      file("ImagePicker/unknown.jpg", null),
    ),
    folder("http-cache", file("http-cache/page", 200)),
    file("hermes-share-sent.png", 2),
    file("hermes-share-draft.png", 200),
    file("hermes-voice-1.mp3", 2),
  ];
});

it("deletes files that no draft uses, and leaves recent ones and other folders", async () => {
  await sweepTemporaryFiles();
  expect(m.deleted).toEqual([
    "ImagePicker/sent.jpg",
    "hermes-share-sent.png",
    "hermes-voice-1.mp3",
  ]);
});

it("goes on when a file is already gone", async () => {
  m.cache.unshift({
    ...file("hermes-voice-0.mp3", 2),
    delete: () => {
      throw new Error("The file does not exist");
    },
  });
  await sweepTemporaryFiles();
  expect(m.deleted).toHaveLength(3);
});

it("runs when the app goes to the background", async () => {
  const stop = watchTemporaryFiles();
  m.change!("inactive");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(m.deleted).toEqual([]);
  m.change!("background");
  await vi.waitFor(() => expect(m.deleted).toContain("hermes-voice-1.mp3"));
  stop();
  expect(m.change).toBeUndefined();
});
