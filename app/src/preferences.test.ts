import { beforeEach, describe, expect, it, vi } from "vitest";
const storage = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock("expo-sqlite", () => ({
  openDatabaseSync: () => ({
    execSync: vi.fn(),
    getFirstSync: () => (storage.value === undefined ? null : { value: storage.value }),
    runSync: (_sql: string, _key: string, value: string) => {
      storage.value = value;
    },
  }),
}));
vi.mock("react", () => ({
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => boolean) => getSnapshot(),
}));

describe("activity preference", () => {
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
  });
  it("defaults off and persists changes across store reloads", async () => {
    let preferences = await import("./preferences");
    expect(preferences.useShowActivity()).toBe(false);
    preferences.setShowActivity(true);
    vi.resetModules();
    preferences = await import("./preferences");
    expect(preferences.useShowActivity()).toBe(true);
    preferences.setShowActivity(false);
    vi.resetModules();
    preferences = await import("./preferences");
    expect(preferences.useShowActivity()).toBe(false);
  });
});

describe("collect timings preference", () => {
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
  });
  it("defaults off and persists explicit on and off across reloads", async () => {
    let p = await import("./preferences");
    expect(p.getCollectTimings()).toBe(false);
    p.setCollectTimings(true);
    expect(storage.value).toBe("1");
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getCollectTimings()).toBe(true);
    p.setCollectTimings(false);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getCollectTimings()).toBe(false);
  });
  it("treats an unexpected stored value as off", async () => {
    storage.value = "yes";
    const p = await import("./preferences");
    expect(p.getCollectTimings()).toBe(false);
  });
});

describe("speak replies preference", () => {
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
  });
  it("leaves legacy behavior unset and persists explicit on and off", async () => {
    let p = await import("./preferences");
    expect(p.getSpeakReplies()).toBeNull();
    p.setSpeakReplies(true);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getSpeakReplies()).toBe(true);
    p.setSpeakReplies(false);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getSpeakReplies()).toBe(false);
  });
});

describe("background audio preference", () => {
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
  });
  it("defaults off, notifies subscribers, and persists across reloads", async () => {
    let p = await import("./preferences");
    expect(p.getBackgroundAudio()).toBe(false);
    expect(p.useBackgroundAudio()).toBe(false);
    const listener = vi.fn();
    const unsub = p.subscribeBackgroundAudio(listener);
    p.setBackgroundAudio(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(p.getBackgroundAudio()).toBe(true);
    expect(p.useBackgroundAudio()).toBe(true);
    expect(storage.value).toBe("1");
    unsub();
    p.setBackgroundAudio(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.value).toBe("0");

    p.setBackgroundAudio(true);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getBackgroundAudio()).toBe(true);
    expect(p.useBackgroundAudio()).toBe(true);
  });
  it("treats unexpected stored values as off", async () => {
    storage.value = "yes";
    const p = await import("./preferences");
    expect(p.getBackgroundAudio()).toBe(false);
  });
});

describe("place briefing triggers preference", () => {
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
  });
  it("defaults off, notifies subscribers, and persists across reloads", async () => {
    let p = await import("./preferences");
    expect(p.getPlaceBriefingTriggers()).toBe(false);
    expect(p.usePlaceBriefingTriggers()).toBe(false);
    const listener = vi.fn();
    const unsub = p.subscribePlaceBriefingTriggers(listener);
    p.setPlaceBriefingTriggers(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(p.getPlaceBriefingTriggers()).toBe(true);
    expect(p.usePlaceBriefingTriggers()).toBe(true);
    expect(storage.value).toBe("1");
    unsub();
    p.setPlaceBriefingTriggers(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.value).toBe("0");

    p.setPlaceBriefingTriggers(true);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getPlaceBriefingTriggers()).toBe(true);
    expect(p.usePlaceBriefingTriggers()).toBe(true);
  });
  it("treats unexpected stored values as off", async () => {
    storage.value = "yes";
    const p = await import("./preferences");
    expect(p.getPlaceBriefingTriggers()).toBe(false);
  });
});
