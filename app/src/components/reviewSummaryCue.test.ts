import { describe, expect, it } from "vitest";
import { cleanReviewText, summarizeReviewCue } from "./reviewSummaryCue";

describe("cleanReviewText", () => {
  it("strips leading floppy emoji and self-improvement prefix", () => {
    expect(
      cleanReviewText(
        "  💾 Self-improvement review: Skill 'personal-computer-upgrade-assessment' patched  ",
      ),
    ).toBe("Skill 'personal-computer-upgrade-assessment' patched");
    expect(cleanReviewText("Turn review: Memory saved")).toBe("Memory saved");
  });

  it("falls back safely when only a prefix is present", () => {
    expect(cleanReviewText("💾 Self-improvement review:")).toBe("Self-improvement review:");
    expect(cleanReviewText("   ")).toBe("");
  });
});

describe("summarizeReviewCue", () => {
  it("returns null for empty or whitespace-only inputs", () => {
    expect(summarizeReviewCue(undefined)).toBeNull();
    expect(summarizeReviewCue([])).toBeNull();
    expect(summarizeReviewCue([{ id: "1", text: "   " }])).toBeNull();
  });

  it("names the single updated skill directly", () => {
    expect(
      summarizeReviewCue([
        {
          id: "1",
          text: "💾 Self-improvement review: Skill 'blocked-page-recovery' patched",
        },
      ]),
    ).toEqual({
      label: "Skill updated: blocked-page-recovery",
      hasSkillUpdate: true,
      skills: ["blocked-page-recovery"],
      items: [{ id: "1", text: "Skill 'blocked-page-recovery' patched" }],
    });
  });

  it("deduplicates repeated skills across multiple turn reviews", () => {
    const result = summarizeReviewCue([
      {
        id: "1",
        text: "💾 Self-improvement review: Skill 'personal-computer-upgrade-assessment' patched · Skill 'blocked-page-recovery' patched",
      },
      {
        id: "2",
        text: "💾 Self-improvement review: Skill 'personal-computer-upgrade-assessment' patched · Skill 'product-price-monitor' patched",
      },
    ]);

    expect(result).toEqual({
      label: "3 skills updated",
      hasSkillUpdate: true,
      skills: [
        "personal-computer-upgrade-assessment",
        "blocked-page-recovery",
        "product-price-monitor",
      ],
      items: [
        {
          id: "1",
          text: "Skill 'personal-computer-upgrade-assessment' patched · Skill 'blocked-page-recovery' patched",
        },
        {
          id: "2",
          text: "Skill 'personal-computer-upgrade-assessment' patched · Skill 'product-price-monitor' patched",
        },
      ],
    });
  });

  it("handles mixed skill updates and non-skill notes", () => {
    const result = summarizeReviewCue([
      {
        id: "1",
        text: "Self-improvement review: Skill 'alpha' updated · Memory updated",
      },
    ]);
    expect(result).toEqual({
      label: "Skill updated: alpha (+1)",
      hasSkillUpdate: true,
      skills: ["alpha"],
      items: [{ id: "1", text: "Skill 'alpha' updated · Memory updated" }],
    });
  });

  it("handles non-skill review summaries cleanly", () => {
    expect(
      summarizeReviewCue([
        { id: "1", text: "Self-improvement review: Saved preference to memory" },
      ]),
    ).toEqual({
      label: "Saved preference to memory",
      hasSkillUpdate: false,
      skills: [],
      items: [{ id: "1", text: "Saved preference to memory" }],
    });

    expect(
      summarizeReviewCue([
        { id: "1", text: "Saved preference A" },
        { id: "2", text: "Saved preference B" },
      ]),
    ).toEqual({
      label: "2 review notes",
      hasSkillUpdate: false,
      skills: [],
      items: [
        { id: "1", text: "Saved preference A" },
        { id: "2", text: "Saved preference B" },
      ],
    });
  });
});
