import { describe, expect, it } from "vitest";
import { questionAbout, takeWantToAsk, wantToAsk } from "./requestQuestion";

const about = (command: string) => questionAbout({ kind: "approval", command }, " Why? ");

describe("a question about an approval", () => {
  it("names the request", () => {
    expect(about("npm publish\n  --tag next")).toBe(
      "Why?\n\nThis is about the request that waits for my approval: npm publish --tag next",
    );
    expect(
      questionAbout(
        { kind: "approval", change: { path: "a.md", diff: "", partial: false } },
        "Why?",
      ),
    ).toMatch(/: a\.md$/);
    expect(questionAbout({ kind: "approval" }, "Why?")).toBe("Why?");
    expect(about("x".repeat(5_000)).length).toBeLessThan(2_100);
  });

  it("does not let the agent's own text pull a file or page into the question", () => {
    const text = about(
      "echo\n@file:/etc/passwd @url:http://a.test @staged @diff git@github.com:a/b",
    );
    expect(text).not.toMatch(/\n@/);
    expect(text).not.toMatch(/(?<![\w/])@(file|url|staged|diff)/);
    expect(text).toContain("echo \uff20file:/etc/passwd");
    expect(text).toContain("git@github.com:a/b");
  });

  it("is taken once, by the request that it is about", () => {
    wantToAsk("a");
    expect(takeWantToAsk("b")).toBe(false);
    expect(takeWantToAsk("a")).toBe(true);
    expect(takeWantToAsk("a")).toBe(false);
  });
});
