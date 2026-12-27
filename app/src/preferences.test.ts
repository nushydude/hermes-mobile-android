import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const disk = vi.hoisted(() => ({ fails: false, opened: 0 }));
vi.mock("expo-sqlite", () => ({
  openDatabaseSync: () => ({
    execSync: () => {
      disk.opened++;
      if (disk.fails) throw new Error("disk I/O error");
    },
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

describe("storage that cannot be opened", () => {
  let now = 0;
  beforeEach(() => {
    storage.value = undefined;
    vi.resetModules();
    disk.fails = true;
    disk.opened = 0;
    now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
  });
  afterEach(() => {
    disk.fails = false;
    vi.restoreAllMocks();
  });

  it("starts with defaults and reads the saved values once storage works again", async () => {
    storage.map.set("monitor_mode", "always");
    storage.map.set("since_you_left_reviewed_v1", '{"https://a.test":5}');
    const preferences = await import("./preferences");
    expect(disk.opened).toBe(0); // importing opens nothing
    expect(preferences.getMonitorMode()).toBe("off");
    expect(preferences.getSinceYouLeftLastReviewedAt("https://a.test")).toBeNull();
    expect(disk.opened).toBe(1); // and a failure is not tried again for every setting
    disk.fails = false;
    now += 5_000;
    expect(preferences.getMonitorMode()).toBe("always");
    expect(preferences.getSinceYouLeftLastReviewedAt("https://a.test")).toBe(5);
  });

  it("keeps the app lock on, and says so, until it can read that the owner turned it off", async () => {
    const preferences = await import("./preferences");
    expect(preferences.isAppLockWanted()).toBe(true);
    expect(preferences.useAppLockWanted()).toBe(true);
    disk.fails = false;
    now += 5_000;
    expect(preferences.isAppLockWanted()).toBe(false);
    expect(preferences.useAppLockWanted()).toBe(false);
    preferences.saveAppLockWanted(true);
    expect(preferences.isAppLockWanted()).toBe(true);
  });

  it("refuses a change that it cannot save, and saves as soon as storage works", async () => {
    const preferences = await import("./preferences");
    expect(preferences.getMonitorMode()).toBe("off");
    expect(preferences.isMonitorModeKnown()).toBe(false);
    expect(() => preferences.setMonitorMode("always")).toThrow();
    expect(preferences.getMonitorMode()).toBe("off");
    disk.fails = false; // no wait: only reads hold back after a failure
    preferences.setMonitorMode("always");
    expect(preferences.getMonitorMode()).toBe("always");
    expect(preferences.isMonitorModeKnown()).toBe(true);
    expect(storage.map.get("monitor_mode")).toBe("always");
  });

  it("does not replace review times that could not be read", async () => {
    storage.map.set("since_you_left_reviewed_v1", '{"https://a.test":5}');
    const preferences = await import("./preferences");
    expect(preferences.getSinceYouLeftLastReviewedAt("https://a.test")).toBeNull();
    expect(() => preferences.markSinceYouLeftReviewed("https://b.test", 9)).toThrow("be read");
    disk.fails = false;
    now += 5_000;
    preferences.markSinceYouLeftReviewed("https://b.test", 9);
    expect(JSON.parse(storage.map.get("since_you_left_reviewed_v1")!)).toEqual({
      "https://a.test": 5,
      "https://b.test": 9,
    });
  });

  it("does not replace favourites that could not be read", async () => {
    const choice = { provider: "p", model: "m" };
    storage.map.set("model_favourites", JSON.stringify([JSON.stringify(["p", "saved"])]));
    const favourites = await import("./modelFavourites");
    expect(favourites.useModelFavourites()).toEqual([]);
    expect(favourites.useModelFavourites()).toBe(favourites.useModelFavourites());
    expect(() => favourites.toggleModelFavourite(choice)).toThrow("could not be read");
    disk.fails = false;
    now += 5_000;
    favourites.toggleModelFavourite(choice);
    expect(JSON.parse(storage.map.get("model_favourites")!)).toHaveLength(2);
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

describe("a setting that could not be read", () => {
  it("tells its readers when it can be read again", async () => {
    storage.map.clear();
    storage.map.set("widget_show_titles", "1");
    vi.resetModules();
    disk.fails = true;
    const p = await import("./preferences");
    const listener = vi.fn();
    const unsubscribe = p.subscribeWidgetShowTitles(listener);
    try {
      expect(p.getWidgetShowTitles()).toBe(false);
    } finally {
      disk.fails = false;
    }
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 60_000);
    expect(p.getWidgetShowTitles()).toBe(true);
    // Not at once, because a render can be the one that reads.
    expect(listener).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    p.getWidgetShowTitles();
    await Promise.resolve();
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    vi.restoreAllMocks();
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
