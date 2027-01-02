import { expect, it } from "vitest";
import { typesInLittleSpace } from "./typingSpace";

it("says when typing leaves little space, sooner with large text", () => {
  const phone = (keyboard: number, fontScale: number) =>
    typesInLittleSpace(800, keyboard, fontScale);
  expect(phone(300, 1)).toBe(false);
  expect(phone(300, 1.3)).toBe(true);
  expect(phone(400, 1)).toBe(true);
  // Without the keyboard there is always room for the buttons, also on a small window.
  expect(typesInLittleSpace(360, 0, 2)).toBe(false);
});
