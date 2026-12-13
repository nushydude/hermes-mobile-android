import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluatePlaceTrigger, sanitizePlaceName } from "./placeTriggers";

describe("sanitizePlaceName", () => {
  it("strips control characters, collapses whitespace, and trims", () => {
    expect(sanitizePlaceName("  Home\n\tOffice\u0000  ")).toBe("Home Office");
  });

  it("caps long names at 40 characters without trailing whitespace", () => {
    const longName = "Very Long Downtown Regional Office Building Annex";
    const result = sanitizePlaceName(longName);
    expect(result.length).toBeLessThanOrEqual(40);
    expect(result).toBe(result.trimEnd());
  });
});

describe("evaluatePlaceTrigger", () => {
  it("returns null when disabled", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: false,
        transition: "enter",
        placeName: "Home",
        runningCount: 1,
        attentionCount: 2,
      }),
    ).toBeNull();
  });

  it("returns null when both runningCount and attentionCount are zero or non-positive", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "Home",
        runningCount: 0,
        attentionCount: 0,
      }),
    ).toBeNull();

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "Work",
        runningCount: -3,
        attentionCount: Number.NaN,
      }),
    ).toBeNull();
  });

  it("returns a gentle arrival summary when entering a home-like place", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "Home",
        runningCount: 1,
        attentionCount: 2,
      }),
    ).toEqual({
      title: "Welcome home · Hermes update",
      body: "2 waiting for approval · 1 running — tap to review.",
    });

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "my home",
        runningCount: 0,
        attentionCount: 1,
      }),
    ).toEqual({
      title: "Welcome home · Hermes update",
      body: "1 waiting for approval — tap to review.",
    });

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "HOME",
        runningCount: 3,
        attentionCount: 0,
      }),
    ).toEqual({
      title: "Welcome home · Hermes update",
      body: "3 running — tap to review.",
    });
  });

  it("returns a commute briefing prompt when exiting a work-like place", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "Work",
        runningCount: 1,
        attentionCount: 2,
      }),
    ).toEqual({
      title: "Leaving Work · Hermes briefing",
      body: "3 active items ready for your commute review.",
    });

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "Downtown Office",
        runningCount: 1,
        attentionCount: 0,
      }),
    ).toEqual({
      title: "Leaving Downtown Office · Hermes briefing",
      body: "1 active item ready for your commute review.",
    });
  });

  it("ignores non-matching transitions and unrelated places", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "Home",
        runningCount: 1,
        attentionCount: 1,
      }),
    ).toBeNull();

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "Work",
        runningCount: 1,
        attentionCount: 1,
      }),
    ).toBeNull();

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "Homework Cafe",
        runningCount: 1,
        attentionCount: 1,
      }),
    ).toBeNull();

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "Gym",
        runningCount: 2,
        attentionCount: 0,
      }),
    ).toBeNull();
  });

  it("sanitizes placeName in output titles and handles Home Office on both transitions", () => {
    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "exit",
        placeName: "  Main\n\tOffice\u0007  ",
        runningCount: 2,
        attentionCount: 1,
      }),
    ).toEqual({
      title: "Leaving Main Office · Hermes briefing",
      body: "3 active items ready for your commute review.",
    });

    expect(
      evaluatePlaceTrigger({
        enabled: true,
        transition: "enter",
        placeName: "Home Office",
        runningCount: 1,
        attentionCount: 0,
      }),
    ).toEqual({
      title: "Welcome home · Hermes update",
      body: "1 running — tap to review.",
    });
  });
});

describe("AUD-624 inert arrival briefing switch removal", () => {
  it("keeps the inactive arrival/departure briefing toggle absent from PlaceVisitsSettings while retaining Saved places and Automatic stops", () => {
    const source = readFileSync(new URL("./PlaceVisitsSettings.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("usePlaceBriefingTriggers");
    expect(source).not.toContain("setPlaceBriefingTriggers");
    expect(source).not.toContain("Hermes arrival & departure briefings");
    expect(source).not.toContain("Local arrival & departure summaries");
    expect(source).not.toMatch(/<Switch\b/);
    expect(source).toContain("Saved places");
    expect(source).toContain("Automatic stops");
    expect(source).toContain("AUD-624");
  });
});
