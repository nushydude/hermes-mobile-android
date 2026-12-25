import { expect, it } from "vitest";
import { createTapGuard, DOUBLE_TAP_MS } from "./tapGuard";

it("ignores taps that follow a counted tap too closely, and only those", () => {
  let time = 0;
  const { isSecondTap, holdTaps } = createTapGuard(() => time);
  expect(isSecondTap()).toBe(false);
  time = DOUBLE_TAP_MS - 1;
  expect(isSecondTap()).toBe(true);
  // An ignored tap does not extend the wait.
  time = DOUBLE_TAP_MS;
  expect(isSecondTap()).toBe(false);
  time += 1;
  expect(isSecondTap()).toBe(true);
  // A tap that is only checked does not start a wait.
  time += DOUBLE_TAP_MS;
  expect(isSecondTap(false)).toBe(false);
  expect(isSecondTap()).toBe(false);
  expect(isSecondTap(false)).toBe(true);
  // Buttons that move start the wait again.
  time += DOUBLE_TAP_MS - 1;
  holdTaps();
  time += DOUBLE_TAP_MS - 1;
  expect(isSecondTap()).toBe(true);
  time += 1;
  expect(isSecondTap()).toBe(false);
});
