import { describe, expect, it } from "vitest";
import { safeAreaKeyboardOffset } from "./keyboardOffset";

describe("safeAreaKeyboardOffset", () => {
  it("preserves positive finite top insets and clamps non-positive or non-finite values to 0", () => {
    expect(safeAreaKeyboardOffset(56)).toBe(56);
    expect(safeAreaKeyboardOffset(0)).toBe(0);
    expect(safeAreaKeyboardOffset(-12)).toBe(0);
    expect(safeAreaKeyboardOffset(Number.NaN)).toBe(0);
    expect(safeAreaKeyboardOffset(Number.POSITIVE_INFINITY)).toBe(0);
    expect(safeAreaKeyboardOffset(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it("computes the expected KeyboardAvoidingView displacement inside CoveredView", () => {
    const displacement = (frameY: number, frameHeight: number, screenY: number, topInset: number) =>
      Math.max(frameY + frameHeight - (screenY - safeAreaKeyboardOffset(topInset)), 0);

    const screenHeight = 915;
    const topInset = 56;
    const bottomInset = 24;
    const imeBottom = 320;
    const screenY = screenHeight - imeBottom;

    // Edge-to-edge unresized window: CoveredView gives parent-relative frame.y = 0.
    const unresizedHeight = screenHeight - topInset - bottomInset;
    expect(displacement(0, unresizedHeight, screenY, topInset)).toBe(imeBottom - bottomInset);
    // Without the offset, padding is under-applied by topInset.
    expect(displacement(0, unresizedHeight, screenY, 0)).toBe(imeBottom - bottomInset - topInset);

    // Already resized window: frame height stops at the top of the IME.
    const resizedHeight = screenHeight - imeBottom - topInset;
    expect(displacement(0, resizedHeight, screenY, topInset)).toBe(0);
  });
});
