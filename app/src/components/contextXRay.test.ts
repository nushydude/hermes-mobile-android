import { describe, expect, it } from "vitest";
import { colors } from "../theme";
import { formatContextXRay, formatTokenCount } from "./contextXRay";

describe("formatTokenCount", () => {
  it("formats small, thousand, and million token counts cleanly", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(842)).toBe("842");
    expect(formatTokenCount(1000)).toBe("1k");
    expect(formatTokenCount(1500)).toBe("1.5k");
    expect(formatTokenCount(42300)).toBe("42.3k");
    expect(formatTokenCount(200000)).toBe("200k");
    expect(formatTokenCount(1_000_000)).toBe("1M");
    expect(formatTokenCount(1_250_000)).toBe("1.3M");
  });

  it("clamps negative or non-finite values to 0", () => {
    expect(formatTokenCount(-50)).toBe("0");
    expect(formatTokenCount(Number.NaN)).toBe("0");
    expect(formatTokenCount(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("formatContextXRay", () => {
  it("normalizes percentages, token summary, sorted Warm Forest categories, and top files", () => {
    const result = formatContextXRay(
      {
        model: "claude-sonnet-4",
        context_used: 42300,
        context_max: 200000,
        context_percent: 21.15,
        estimated_total: 42300,
        context_estimated: false,
        context_source: "provider",
        categories: [
          { id: "tools", label: "Tool schemas", tokens: 6000, color: "#ff0000" },
          { id: "messages", label: "Conversation", tokens: 24300, color: "#00ff00" },
          { id: "system", label: "System prompt", tokens: 12000, color: "#0000ff" },
          { id: "empty", label: "Empty", tokens: 0, color: "#111111" },
        ],
        context_files: [
          {
            label: "README.md",
            path: "README.md",
            chars: 1200,
            est_tokens: 300,
            loaded: true,
            status: "loaded",
          },
          {
            label: "AGENTS.md",
            path: "AGENTS.md",
            chars: 8000,
            est_tokens: 2000,
            loaded: true,
            status: "loaded",
          },
          {
            label: "CLAUDE.md",
            path: "CLAUDE.md",
            chars: 4000,
            est_tokens: 1000,
            loaded: false,
            status: "skipped",
          },
        ],
        prompt_cache: {
          guaranteed_until: 1_700_000_300,
          estimated_until: 1_700_000_600,
          tier: "5m",
          confidence: "proven",
          reason: "recent hit",
        },
      },
      { nowSeconds: 1_700_000_000, maxFiles: 2 },
    );

    expect(result.tokenSummary).toBe("42.3k / 200k");
    expect(result.percent).toBe(21.2);
    expect(result.severity).toBe("normal");
    expect(result.model).toBe("claude-sonnet-4");

    // Sorted descending by tokens, zero-token categories excluded, Warm Forest colors applied
    expect(result.categories.map((c) => c.id)).toEqual(["messages", "system", "tools"]);
    expect(result.categories[0].color).toBe(colors.accent);
    expect(result.categories[1].color).toBe(colors.lavender);
    expect(result.categories[2].color).toBe(colors.peach);
    expect(result.categories[0].formattedTokens).toBe("24.3k");

    // Top files sorted descending and capped to maxFiles
    expect(result.totalContextFiles).toBe(3);
    expect(result.contextFiles.map((f) => f.path)).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(result.contextFiles[0].formattedTokens).toBe("2k");

    // Prompt cache warm
    expect(result.promptCache).toEqual({
      state: "warm",
      label: "Cache warm",
      detail: "5m left · 5m",
    });
  });

  it("classifies prompt cache states (warm, cold, off, pending, unknown)", () => {
    const now = 1_700_000_000;

    expect(formatContextXRay({ prompt_cache: null }, { nowSeconds: now }).promptCache.state).toBe(
      "unknown",
    );

    const coldExpired = formatContextXRay(
      {
        prompt_cache: {
          guaranteed_until: now - 30,
          estimated_until: now - 10,
          tier: "5m",
          confidence: "proven",
          reason: "",
        },
      },
      { nowSeconds: now },
    );
    expect(coldExpired.promptCache.state).toBe("cold");
    expect(coldExpired.promptCache.label).toBe("Cache cold");
    expect(coldExpired.promptCache.detail).toBe("Prefix expired");

    const off = formatContextXRay(
      {
        prompt_cache: {
          guaranteed_until: null,
          estimated_until: null,
          tier: null,
          confidence: "unknown",
          reason: "Disabled by profile",
          warming_off: true,
        },
      },
      { nowSeconds: now },
    );
    expect(off.promptCache.state).toBe("cold");
    expect(off.promptCache.label).toBe("Cache off");
    expect(off.promptCache.detail).toBe("Disabled by profile");

    const maybeWarm = formatContextXRay(
      {
        prompt_cache: {
          guaranteed_until: now - 10,
          estimated_until: now + 120,
          tier: "1h",
          confidence: "assumed",
          reason: "estimated window",
        },
      },
      { nowSeconds: now },
    );
    expect(maybeWarm.promptCache.state).toBe("maybe");
    expect(maybeWarm.promptCache.label).toBe("Cache warm");
    expect(maybeWarm.promptCache.detail).toBe("~2m left · 1h");

    const pending = formatContextXRay(
      {
        prompt_cache: {
          guaranteed_until: null,
          estimated_until: null,
          tier: null,
          confidence: "unknown",
          reason: "Awaiting first turn",
          tier_pending: true,
        },
      },
      { nowSeconds: now },
    );
    expect(pending.promptCache.state).toBe("pending");
    expect(pending.promptCache.label).toBe("Cache warming");
  });

  it("computes percentage and severity when context_percent is absent or high", () => {
    const warn = formatContextXRay({
      context_used: 150000,
      context_max: 200000,
    });
    expect(warn.percent).toBe(75);
    expect(warn.severity).toBe("warning");

    const crit = formatContextXRay({
      context_used: 195000,
      context_max: 200000,
      context_percent: 112,
    });
    expect(crit.percent).toBe(100);
    expect(crit.severity).toBe("critical");
  });
});
