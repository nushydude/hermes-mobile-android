import { expect, it } from "vitest";
import { isUploading, startImageUpload } from "./imageUpload";

it("belongs to one visit of a chat, and ends only itself", () => {
  const first = { epoch: 1, navigation: 1 },
    second = { epoch: 1, navigation: 2 };
  expect(isUploading(first)).toBe(false);
  const endFirst = startImageUpload(first);
  // The screen closed and opened again.
  expect(isUploading({ ...first })).toBe(true);
  expect(isUploading(second)).toBe(false);
  expect(isUploading({ ...first, epoch: 2 })).toBe(false);
  const endSecond = startImageUpload(second);
  endFirst();
  expect(isUploading(second)).toBe(true);
  endSecond();
  expect(isUploading(second)).toBe(false);
});
