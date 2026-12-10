import { describe, expect, it } from "vitest";
import { extractSpeakableChunk } from "./streamingTts";

describe("extractSpeakableChunk", () => {
  it("waits until at least 48 characters accumulate before emitting while streaming", () => {
    const short = "Hello there. ";
    expect(extractSpeakableChunk(short)).toEqual({ spoken: null, remainder: short });
    expect(extractSpeakableChunk(short, true)).toEqual({
      spoken: "Hello there.",
      remainder: "",
    });
  });

  it("emits the first clean sentence ending once 48 characters are reached", () => {
    const buffer =
      "The deployment finished cleanly with all health checks passing. Next we will check metrics.";
    const result = extractSpeakableChunk(buffer);
    expect(result).toEqual({
      spoken: "The deployment finished cleanly with all health checks passing.",
      remainder: "Next we will check metrics.",
    });
  });

  it("skips early sentence endings under 48 chars and splits on ! ? or paragraph breaks", () => {
    const exclaim =
      "Done. The verification suite ran across every package and passed with zero warnings! More details follow.";
    expect(extractSpeakableChunk(exclaim)).toEqual({
      spoken:
        "Done. The verification suite ran across every package and passed with zero warnings!",
      remainder: "More details follow.",
    });

    const question =
      "Would you like me to apply the migration to staging right now? I can also run a dry run.";
    expect(extractSpeakableChunk(question)).toEqual({
      spoken: "Would you like me to apply the migration to staging right now?",
      remainder: "I can also run a dry run.",
    });

    const paragraph =
      "Here is the first paragraph with enough detail to be spoken aloud\n\nSecond paragraph starts here.";
    expect(extractSpeakableChunk(paragraph)).toEqual({
      spoken: "Here is the first paragraph with enough detail to be spoken aloud",
      remainder: "Second paragraph starts here.",
    });
  });

  it("caps long run-on text at 320 chars without cutting mid-word", () => {
    const words = Array.from({ length: 70 }, (_, i) => `token${i}`).join(" ");
    const { spoken, remainder } = extractSpeakableChunk(words);
    expect(spoken).not.toBeNull();
    expect(spoken!.length).toBeLessThanOrEqual(320);
    expect(spoken!.length).toBeGreaterThanOrEqual(48);
    // Neither side should have a partial token split mid-word.
    expect(spoken!.split(" ").every((w) => /^token\d+$/.test(w))).toBe(true);
    expect(remainder.split(" ").every((w) => /^token\d+$/.test(w))).toBe(true);
    expect(`${spoken} ${remainder}`).toBe(words);
  });

  it("holds back incomplete fenced code blocks while streaming and strips them on flush", () => {
    const incomplete = "```ts\nexport function run() {\n  return 42;\n}";
    expect(extractSpeakableChunk(incomplete)).toEqual({
      spoken: null,
      remainder: incomplete,
    });
    expect(extractSpeakableChunk(incomplete, true)).toEqual({
      spoken: null,
      remainder: "",
    });
  });

  it("emits completed prose before an incomplete code fence while preserving the fence", () => {
    const buffer =
      "Here is the updated implementation for the streaming chunker module.\n\n```ts\nconst a = 1;";
    expect(extractSpeakableChunk(buffer)).toEqual({
      spoken: "Here is the updated implementation for the streaming chunker module.",
      remainder: "```ts\nconst a = 1;",
    });
  });

  it("strips complete fenced code blocks and speaks surrounding prose cleanly", () => {
    const buffer =
      "```bash\nnpm test\n```\n\nAll unit tests passed cleanly with zero regressions reported across the workspace. Ready.";
    expect(extractSpeakableChunk(buffer)).toEqual({
      spoken: "All unit tests passed cleanly with zero regressions reported across the workspace.",
      remainder: "Ready.",
    });
  });

  it("handles incremental token-by-token streaming with a code block in the middle", () => {
    const full =
      "First I checked the build pipeline and confirmed all jobs are green. " +
      "```ts\nconst ok = true;\n```\n\n" +
      "Next I verified the mobile client state and everything synced cleanly.";
    let buffer = "";
    const chunks: string[] = [];
    for (let i = 0; i < full.length; i += 7) {
      buffer += full.slice(i, i + 7);
      while (true) {
        const { spoken, remainder } = extractSpeakableChunk(buffer);
        buffer = remainder;
        if (!spoken) break;
        chunks.push(spoken);
      }
    }
    while (buffer) {
      const { spoken, remainder } = extractSpeakableChunk(buffer, true);
      buffer = remainder;
      if (spoken) chunks.push(spoken);
      else break;
    }
    expect(chunks).toEqual([
      "First I checked the build pipeline and confirmed all jobs are green.",
      "Next I verified the mobile client state and everything synced cleanly.",
    ]);
  });

  it("flushes long buffers in chunks without exceeding 320 chars", () => {
    const longText =
      "This is sentence one with plenty of words to cross the minimum threshold cleanly. ".repeat(
        6,
      );
    let buffer = longText;
    const chunks: string[] = [];
    while (buffer) {
      const { spoken, remainder } = extractSpeakableChunk(buffer, true);
      buffer = remainder;
      if (spoken) chunks.push(spoken);
      else break;
    }
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(320);
    }
  });
});
