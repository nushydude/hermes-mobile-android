import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindJump } from "./findJump";

/** A list of 100 rows that knows the height of the rows up to `measured` only. */
function list(measured = 99) {
  const calls: string[] = [];
  const state = { measured, gone: false };
  const jump = new FindJump({
    toMessage: (key, animated) => {
      const index = Number(key);
      calls.push(`${key}${animated ? " animated" : ""}`);
      if (state.gone) return false;
      if (index > state.measured) jump.missed({ index, highestMeasuredFrameIndex: state.measured });
      return true;
    },
    toRow: (index) => {
      calls.push(`row ${index}`);
      state.measured = Math.min(99, state.measured + 30); // drawn, and so measured
      return true;
    },
    failed: () => calls.push("failed"),
  });
  return { jump, calls, state };
}

describe("FindJump", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("aims again when the rows around the message are measured", () => {
    const { jump, calls } = list();
    jump.start("40");
    expect(calls).toEqual(["40 animated"]);
    vi.runAllTimers();
    expect(calls).toEqual(["40 animated", "40", "40"]);
  });

  it("stops when the owner scrolls or steps to another message", () => {
    const { jump, calls } = list();
    jump.start("40");
    vi.advanceTimersByTime(100);
    jump.start("50");
    vi.advanceTimersByTime(400);
    jump.cancel();
    vi.runAllTimers();
    expect(calls).toEqual(["40 animated", "50 animated", "50"]);
  });

  it("goes by measured rows to a message below them, and then aims again", () => {
    const { jump, calls } = list(20);
    jump.start("70");
    vi.runAllTimers();
    expect(calls).toEqual([
      "70 animated",
      "row 20",
      "70 animated",
      "row 50",
      "70 animated",
      "70",
      "70",
    ]);
  });

  it("says nothing when a message goes away after the jump to it", () => {
    const { jump, calls, state } = list();
    jump.start("40");
    state.gone = true;
    vi.runAllTimers();
    expect(calls).toEqual(["40 animated", "40"]);
  });

  it("gives up once when the message is gone or no more rows get measured", () => {
    const { jump, calls, state } = list();
    state.gone = true;
    jump.start("40");
    vi.runAllTimers();
    expect(calls).toEqual(["40 animated", "failed"]);

    const stuck = list(20);
    stuck.jump.start("70");
    vi.advanceTimersByTime(0);
    stuck.state.gone = true;
    vi.runAllTimers();
    expect(stuck.calls).toEqual(["70 animated", "row 20", "70 animated", "failed"]);
    // A failure without a jump is not one of this search.
    stuck.jump.missed({ index: 70, highestMeasuredFrameIndex: 20 });
    vi.runAllTimers();
    expect(stuck.calls).toHaveLength(4);
  });
});
