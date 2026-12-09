import { describe, expect, it } from "vitest";
import { colors } from "../theme";
import { markdownStylesAssistant, markdownStylesUser } from "./markdownStyles";

function hexToLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const channels = [0, 2, 4].map((offset) => {
    const v = parseInt(full.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = hexToLuminance(fg);
  const l2 = hexToLuminance(bg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe("markdownStyles", () => {
  const colorBearingKeys = [
    "blockquote",
    "hr",
    "code_inline",
    "code_block",
    "fence",
    "table",
    "tr",
    "blocklink",
  ] as const;

  it("overrides every color-bearing default style in react-native-markdown-display", () => {
    for (const styles of [markdownStylesAssistant, markdownStylesUser]) {
      for (const key of colorBearingKeys) {
        expect(styles).toHaveProperty(key);
      }
      expect(styles.blockquote.backgroundColor.toLowerCase()).not.toBe("#f5f5f5");
      expect(styles.blockquote.borderColor.toLowerCase()).not.toBe("#ccc");
      expect(styles.hr.backgroundColor.toLowerCase()).not.toBe("#000000");
      expect(styles.table.borderColor.toLowerCase()).not.toBe("#000000");
      expect(styles.tr.borderColor.toLowerCase()).not.toBe("#000000");
      expect(styles.blocklink.borderColor.toLowerCase()).not.toBe("#000000");
      expect(styles.code_inline.borderWidth).toBe(0);
    }
  });

  it("maintains high contrast for assistant dark-theme markdown blocks and inline code", () => {
    expect(contrastRatio(markdownStylesAssistant.body.color, colors.surface)).toBeGreaterThan(7);
    expect(
      contrastRatio(
        markdownStylesAssistant.body.color,
        markdownStylesAssistant.blockquote.backgroundColor,
      ),
    ).toBeGreaterThan(7);
    expect(
      contrastRatio(
        markdownStylesAssistant.code_inline.color,
        markdownStylesAssistant.code_inline.backgroundColor,
      ),
    ).toBeGreaterThan(7);
    expect(
      contrastRatio(
        markdownStylesAssistant.link.color,
        markdownStylesAssistant.blockquote.backgroundColor,
      ),
    ).toBeGreaterThan(7);
    expect(markdownStylesAssistant.blockquote.backgroundColor).not.toBe(
      markdownStylesAssistant.code_inline.backgroundColor,
    );
  });

  it("maintains readable contrast for user bubble markdown blocks and inline code", () => {
    expect(contrastRatio(markdownStylesUser.body.color, colors.userBubble)).toBeGreaterThan(7);
    expect(
      contrastRatio(markdownStylesUser.body.color, markdownStylesUser.blockquote.backgroundColor),
    ).toBeGreaterThan(7);
    expect(
      contrastRatio(
        markdownStylesUser.code_inline.color,
        markdownStylesUser.code_inline.backgroundColor,
      ),
    ).toBeGreaterThan(7);
    expect(
      contrastRatio(markdownStylesUser.link.color, markdownStylesUser.blockquote.backgroundColor),
    ).toBeGreaterThan(4.5);
  });

  it("keeps heading lineHeight >= fontSize and lets links inherit their accent color", () => {
    const headings = [
      "heading1",
      "heading2",
      "heading3",
      "heading4",
      "heading5",
      "heading6",
    ] as const;
    for (const styles of [markdownStylesAssistant, markdownStylesUser]) {
      for (const heading of headings) {
        expect(styles[heading].lineHeight).toBeGreaterThanOrEqual(styles[heading].fontSize);
      }
      expect("text" in styles).toBe(false);
    }
  });
});
