import { expect, it } from "vitest";
import { timeLeft } from "./timeLeftText";

const S = 1_000;
const M = 60 * S;
const H = 60 * M;

it("rounds the time down and gives a warning near the end", () => {
  const cases: [number, string, boolean][] = [
    [72 * H, "3 days left", false],
    [48 * H, "2 days left", false],
    [48 * H - 1, "47 hours left", false],
    [H, "1 hour left", false],
    [H - 1, "59 minutes left", false],
    [5 * M - 1, "4 minutes left", false],
    [2 * M, "2 minutes left", false],
    [2 * M - 1, "1 minute left", true],
    [M - 1, "Less than a minute left", true],
    [0, "Time may be up", true],
    [-H, "Time may be up", true],
  ];
  for (const [left, text, soon] of cases)
    expect(timeLeft(left, 0), String(left)).toMatchObject({ text, soon });
});

it("says when the text changes next, and not before", () => {
  for (const left of [72 * H, 48 * H, 47.5 * H, H, H - 1, 4.5 * M, M, M - 1, 1]) {
    const { text, changesIn } = timeLeft(left, 0);
    expect(timeLeft(left, changesIn! - 1).text, `before ${left}`).toBe(text);
    expect(timeLeft(left, changesIn!).text, `after ${left}`).not.toBe(text);
  }
  expect(timeLeft(0, 0).changesIn).toBeNull();
});
