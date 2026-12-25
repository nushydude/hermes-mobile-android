import { beforeEach, describe, expect, it, vi } from "vitest";

// Like Android: the lock takes a moment, and only a lock that is held can be released.
const m = vi.hoisted(() => ({ calls: [] as string[], locks: new Set<string>(), fail: false }));
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async (tag: string) => {
    await Promise.resolve();
    if (m.fail) throw new Error("no activity");
    m.calls.push("on");
    m.locks.add(tag);
  },
  deactivateKeepAwake: async (tag: string) => {
    if (!m.locks.delete(tag)) throw new Error("not held");
    m.calls.push("off");
  },
}));
import { keepScreenOn, voiceNeedsScreen } from "./screenAwake";
import type { VoicePhase } from "./voiceController";

const settled = () => new Promise((resolve) => setTimeout(resolve));
beforeEach(() => {
  m.calls = [];
  m.fail = false;
  expect(m.locks.size).toBe(0);
});

describe("voiceNeedsScreen", () => {
  const needed = (handsFree: boolean) =>
    (
      [
        "idle",
        "permission",
        "recording",
        "transcribing",
        "review",
        "sending",
        "sent",
        "playing",
        "error",
        "paused",
        "cooldown",
      ] as VoicePhase[]
    ).filter((phase) => voiceNeedsScreen(phase, "playing", handsFree));

  it("holds the screen while a hands-free conversation listens, thinks or speaks", () => {
    expect(needed(true)).toEqual([
      "permission",
      "recording",
      "transcribing",
      "sending",
      "sent",
      "playing",
      "cooldown",
    ]);
  });

  it("holds it only to read a reply outside a conversation", () => {
    expect(needed(false)).toEqual(["playing"]);
  });

  it("lets go while speech is paused", () => {
    expect(voiceNeedsScreen("playing", "paused", true)).toBe(false);
    expect(voiceNeedsScreen("playing", "preparing", true)).toBe(true);
  });
});

describe("keepScreenOn", () => {
  it("lets go when the release comes while the lock is still being taken", async () => {
    const release = keepScreenOn();
    await Promise.resolve();
    release();
    await settled();
    expect(m.locks.size).toBe(0);
    keepScreenOn()();
    await settled();
    expect(m.locks.size).toBe(0);
  });

  it("holds until the last one lets go", async () => {
    const voice = keepScreenOn();
    const reply = keepScreenOn();
    await settled();
    voice();
    await settled();
    expect(m.locks.size).toBe(1);
    reply();
    await settled();
    expect(m.calls).toEqual(["on", "off"]);
  });

  it("takes the lock again after a failure, and when an old one was left behind", async () => {
    m.fail = true;
    keepScreenOn()();
    const first = keepScreenOn();
    await settled();
    first();
    await settled();
    m.fail = false;
    m.locks.add("hermes voice"); // from a screen that is gone
    const second = keepScreenOn();
    await settled();
    expect(m.calls).toEqual(["off", "on"]);
    second();
    await settled();
    expect(m.locks.size).toBe(0);
  });
});
