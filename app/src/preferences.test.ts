import { beforeEach, describe, expect, it, vi } from "vitest";
const storage = vi.hoisted(() => ({
  map: new Map<string, string>(),
  get value(): string | undefined {
    const last = Array.from(this.map.values()).pop();
    return last;
  },
  set value(v: string | undefined) {
    this.map.clear();
    if (v !== undefined) {
      for (const k of [
        "show_activity",
        "collect_timings",
        "speak_replies",
        "background_audio",
        "place_briefing_triggers",
        "widget_show_titles",
      ]) {
        this.map.set(k, v);
      }
    }
  },
}));
vi.mock("expo-sqlite", () => ({
  openDatabaseSync: () => ({
    execSync: vi.fn(),
    getFirstSync: (_sql: string, key: string) => {
      const value = storage.map.get(key);
      return value === undefined ? null : { value };
    },
    runSync: (_sql: string, key: string, value: string) => {
      storage.map.set(key, value);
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

describe("widget show titles preference", () => {
  beforeEach(() => {
    storage.map.clear();
    vi.resetModules();
  });
  it("defaults strictly to false, notifies subscribers, and persists across reloads", async () => {
    let p = await import("./preferences");
    expect(p.getWidgetShowTitles()).toBe(false);
    expect(p.useWidgetShowTitles()).toBe(false);
    const listener = vi.fn();
    const unsub = p.subscribeWidgetShowTitles(listener);
    p.setWidgetShowTitles(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(p.getWidgetShowTitles()).toBe(true);
    expect(p.useWidgetShowTitles()).toBe(true);
    expect(storage.map.get("widget_show_titles")).toBe("1");
    unsub();
    p.setWidgetShowTitles(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(storage.map.get("widget_show_titles")).toBe("0");

    p.setWidgetShowTitles(true);
    vi.resetModules();
    p = await import("./preferences");
    expect(p.getWidgetShowTitles()).toBe(true);
  });
  it("treats unexpected stored values as off", async () => {
    storage.map.set("widget_show_titles", "yes");
    const p = await import("./preferences");
    expect(p.getWidgetShowTitles()).toBe(false);
  });
});

describe("since-you-left review markers", () => {
  beforeEach(() => {
    storage.map.clear();
    vi.resetModules();
  });
  it("persists and clears lastReviewedAt per gateway origin without cross-origin leakage", async () => {
    let p = await import("./preferences");
    const originA = "https://gateway-a.example";
    const originB = "https://gateway-b.example";

    expect(p.getSinceYouLeftLastReviewedAt(originA)).toBeNull();
    expect(p.getSinceYouLeftLastReviewedAt("")).toBeNull();

    const listener = vi.fn();
    const unsub = p.subscribeSinceYouLeft(listener);
    p.markSinceYouLeftReviewed(originA, 1700000100000);
    p.markSinceYouLeftReviewed(originB, 1700000200000);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(p.getSinceYouLeftLastReviewedAt(originA)).toBe(1700000100000);
    expect(p.getSinceYouLeftLastReviewedAt(originB)).toBe(1700000200000);

    vi.resetModules();
    p = await import("./preferences");
    expect(p.getSinceYouLeftLastReviewedAt(originA)).toBe(1700000100000);
    expect(p.getSinceYouLeftLastReviewedAt(originB)).toBe(1700000200000);

    p.clearSinceYouLeftHistory(originA);
    expect(p.getSinceYouLeftLastReviewedAt(originA)).toBeNull();
    expect(p.getSinceYouLeftLastReviewedAt(originB)).toBe(1700000200000);

    vi.resetModules();
    p = await import("./preferences");
    expect(p.getSinceYouLeftLastReviewedAt(originA)).toBeNull();
    expect(p.getSinceYouLeftLastReviewedAt(originB)).toBe(1700000200000);
    unsub();
  });
  it("ignores corrupted JSON safely", async () => {
    storage.map.set("since_you_left_reviewed_v1", "{not-json");
    const p = await import("./preferences");
    expect(p.getSinceYouLeftLastReviewedAt("https://gateway-a.example")).toBeNull();
  });
});
