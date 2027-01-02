import { beforeEach, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ saved: undefined as string | undefined | null }));
vi.mock("./preferenceDatabase", () => ({
  readPreference: () => disk.saved,
  writePreference: (_key: string, value: string) => void (disk.saved = value),
}));
vi.mock("react", () => ({
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
const onDisk = () => JSON.parse(disk.saved!);
let store: typeof import("./savedPrompts");
beforeEach(async () => {
  disk.saved = undefined;
  vi.resetModules();
  store = await import("./savedPrompts");
});

it("adds, changes and deletes prompts, the newest first", () => {
  store.savePrompt("  Summarize my mail\n");
  store.savePrompt("What is new?");
  expect(onDisk()).toEqual(["What is new?", "Summarize my mail"]);
  store.savePrompt("Summarize my mail in five lines", "Summarize my mail");
  store.savePrompt("What is new?", "What is new?");
  expect(store.useSavedPrompts()).toEqual(["What is new?", "Summarize my mail in five lines"]);
  store.deletePrompt("What is new?");
  expect(onDisk()).toEqual(["Summarize my mail in five lines"]);
});

it("refuses an empty, a long, a double and one prompt too many", () => {
  store.savePrompt("One");
  expect(() => store.savePrompt(" \n")).toThrow("empty");
  expect(() => store.savePrompt("x".repeat(4_001))).toThrow("4000 characters");
  expect(() => store.savePrompt("One ")).toThrow("already");
  store.savePrompt("Two");
  expect(() => store.savePrompt("One", "Two")).toThrow("already");
  for (let i = 3; i <= 50; i++) store.savePrompt(`Prompt ${i}`);
  expect(() => store.savePrompt("One more")).toThrow("up to 50");
  store.savePrompt("One changed", "One");
  expect(onDisk()).toHaveLength(50);
});

it("does not replace prompts that could not be read", () => {
  disk.saved = null;
  expect(store.useSavedPrompts()).toEqual([]);
  expect(store.areSavedPromptsKnown()).toBe(false);
  expect(() => store.savePrompt("New")).toThrow("could not be read");
  expect(() => store.deletePrompt("New")).toThrow("could not be read");
  expect(disk.saved).toBeNull();
});

it("reads what is damaged as nothing", async () => {
  for (const [saved, prompts] of [
    ["{", []],
    ['{"a":1}', []],
    ['["ok",3,"",null]', ["ok"]],
  ] as const) {
    vi.resetModules();
    disk.saved = saved;
    expect((await import("./savedPrompts")).useSavedPrompts()).toEqual(prompts);
  }
});

it("adds a prompt to what is typed", () => {
  expect(store.withPrompt(" ", "What is new?")).toBe("What is new?");
  expect(store.withPrompt("Hello \n", "What is new?")).toBe("Hello\nWhat is new?");
  expect(store.withPrompt("Oslo in May", "/trip-planner")).toBe("/trip-planner Oslo in May");
  expect(store.withPrompt("/status", "/trip-planner")).toBe("/trip-planner ");
});
