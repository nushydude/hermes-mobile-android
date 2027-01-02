import { expect, it } from "vitest";
import { startUpload, uploadCancel } from "./imageUpload";

it("belongs to one visit of a chat, and ends only itself", () => {
  const first = { epoch: 1, navigation: 1 },
    second = { epoch: 1, navigation: 2 };
  expect(uploadCancel(first)).toBeNull();
  const one = startUpload(first);
  // The screen closed and opened again.
  expect(uploadCancel({ ...first })).not.toBeNull();
  expect(uploadCancel(second)).toBeNull();
  expect(uploadCancel({ ...first, epoch: 2 })).toBeNull();
  const two = startUpload(second);
  one.end();
  expect(uploadCancel(second)).not.toBeNull();
  two.end();
  expect(uploadCancel(second)).toBeNull();
  expect(one.signal.aborted || two.signal.aborted).toBe(false);
});

it("ends at once when it is cancelled, also before its request has stopped", () => {
  const visit = { epoch: 1, navigation: 1 };
  const old = startUpload(visit);
  uploadCancel(visit)!();
  expect(old.signal.aborted).toBe(true);
  expect(uploadCancel(visit)).toBeNull();
  const next = startUpload(visit);
  old.end();
  expect(uploadCancel(visit)).not.toBeNull();
  expect(next.signal.aborted).toBe(false);
  next.end();
});
