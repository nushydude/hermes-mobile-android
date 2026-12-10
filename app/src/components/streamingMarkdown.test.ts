import { describe, expect, it } from "vitest";
import { splitStreamingMarkdown } from "./streamingMarkdown";

describe("splitStreamingMarkdown", () => {
  it("handles empty and whitespace-only strings", () => {
    expect(splitStreamingMarkdown("")).toEqual({ settled: [], tail: "" });
    expect(splitStreamingMarkdown("   ")).toEqual({ settled: [], tail: "" });
    expect(splitStreamingMarkdown("\n\n\n")).toEqual({ settled: [], tail: "" });
  });

  it("keeps a single paragraph or single trailing newline in tail", () => {
    expect(splitStreamingMarkdown("Hello world")).toEqual({
      settled: [],
      tail: "Hello world",
    });
    expect(splitStreamingMarkdown("Hello world\n")).toEqual({
      settled: [],
      tail: "Hello world\n",
    });
    expect(splitStreamingMarkdown("Line 1\nLine 2")).toEqual({
      settled: [],
      tail: "Line 1\nLine 2",
    });
  });

  it("splits top-level paragraphs at blank-line boundaries", () => {
    expect(splitStreamingMarkdown("First paragraph\n\nSecond paragraph")).toEqual({
      settled: ["First paragraph"],
      tail: "Second paragraph",
    });
    expect(splitStreamingMarkdown("One\n\nTwo\n\nThree")).toEqual({
      settled: ["One", "Two"],
      tail: "Three",
    });
    expect(splitStreamingMarkdown("Completed paragraph\n\n")).toEqual({
      settled: ["Completed paragraph"],
      tail: "",
    });
  });

  it("collapses multiple consecutive blank lines without empty settled blocks", () => {
    expect(splitStreamingMarkdown("\n\nFirst\n\n\n\nSecond")).toEqual({
      settled: ["First"],
      tail: "Second",
    });
  });

  it("normalizes CRLF and CR line endings", () => {
    expect(splitStreamingMarkdown("First\r\n\r\nSecond\r\nThird")).toEqual({
      settled: ["First"],
      tail: "Second\nThird",
    });
    expect(splitStreamingMarkdown("A\r\rB")).toEqual({
      settled: ["A"],
      tail: "B",
    });
  });

  it("does not split inside an unclosed backtick or tilde code fence", () => {
    const unclosedBacktick = "Intro\n\n```ts\nconst a = 1;\n\nconst b = 2;";
    expect(splitStreamingMarkdown(unclosedBacktick)).toEqual({
      settled: ["Intro"],
      tail: "```ts\nconst a = 1;\n\nconst b = 2;",
    });

    const unclosedTilde = "Intro\n\n~~~python\ndef f():\n\n    return 1";
    expect(splitStreamingMarkdown(unclosedTilde)).toEqual({
      settled: ["Intro"],
      tail: "~~~python\ndef f():\n\n    return 1",
    });
  });

  it("settles a closed fenced code block once a top-level blank line follows", () => {
    const text = "```js\nconst x = 1;\n\nconst y = 2;\n```\n\nAfter code";
    expect(splitStreamingMarkdown(text)).toEqual({
      settled: ["```js\nconst x = 1;\n\nconst y = 2;\n```"],
      tail: "After code",
    });

    const tildeText = "~~~\nline 1\n\nline 2\n~~~\n\nDone";
    expect(splitStreamingMarkdown(tildeText)).toEqual({
      settled: ["~~~\nline 1\n\nline 2\n~~~"],
      tail: "Done",
    });
  });

  it("handles nested backticks inside longer fences", () => {
    const nested = "````md\n```js\nfoo()\n```\n\nbar()\n````\n\nTrailing";
    expect(splitStreamingMarkdown(nested)).toEqual({
      settled: ["````md\n```js\nfoo()\n```\n\nbar()\n````"],
      tail: "Trailing",
    });

    const stillOpen = "````md\n```js\nfoo()\n```\n\nbar()";
    expect(splitStreamingMarkdown(stillOpen)).toEqual({
      settled: [],
      tail: stillOpen,
    });
  });

  it("does not treat inline triple backticks on a single line as an opening fence", () => {
    const text = "```inline```\n\nNext paragraph";
    expect(splitStreamingMarkdown(text)).toEqual({
      settled: ["```inline```"],
      tail: "Next paragraph",
    });
  });

  it("keeps an open table block in tail until a non-table block follows", () => {
    const streamingTable = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    expect(splitStreamingMarkdown(streamingTable)).toEqual({
      settled: [],
      tail: streamingTable,
    });

    const trailingBlankAfterTable = "| A | B |\n| --- | --- |\n| 1 | 2 |\n\n";
    expect(splitStreamingMarkdown(trailingBlankAfterTable)).toEqual({
      settled: [],
      tail: trailingBlankAfterTable,
    });

    const closedTable = "Intro\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nSummary";
    expect(splitStreamingMarkdown(closedTable)).toEqual({
      settled: ["Intro", "| A | B |\n| --- | --- |\n| 1 | 2 |"],
      tail: "Summary",
    });
  });

  it("does not mistake a normal paragraph containing a pipe for a table", () => {
    const text = "Use a | b for bitwise OR.\n\nNext paragraph";
    expect(splitStreamingMarkdown(text)).toEqual({
      settled: ["Use a | b for bitwise OR."],
      tail: "Next paragraph",
    });
  });

  it("handles a very long single paragraph without splitting", () => {
    const longParagraph = "word ".repeat(4000).trim();
    expect(splitStreamingMarkdown(longParagraph)).toEqual({
      settled: [],
      tail: longParagraph,
    });
  });

  it("keeps settled blocks identical across incremental streaming deltas", () => {
    const step1 = splitStreamingMarkdown("Para 1\n\nPara 2 start");
    const step2 = splitStreamingMarkdown("Para 1\n\nPara 2 start and more");
    const step3 = splitStreamingMarkdown("Para 1\n\nPara 2 start and more\n\nPara 3");

    expect(step1.settled).toEqual(["Para 1"]);
    expect(step2.settled).toEqual(["Para 1"]);
    expect(step2.tail).toBe("Para 2 start and more");
    expect(step3.settled).toEqual(["Para 1", "Para 2 start and more"]);
    expect(step3.tail).toBe("Para 3");
  });
});
