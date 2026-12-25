import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  saved: [] as { id: string }[],
  chats: {} as Record<string, { importedShareIds?: string[] }>,
  save: vi.fn(async (_chat: string, _share: string) => {}),
  discard: vi.fn(async (_share: string) => {}),
}));
vi.mock("../state", () => ({
  appManager: { getState: () => ({ chats: m.chats }), importSharedDraft: m.save },
}));
vi.mock("./nativeSharing", () => ({
  getPendingShares: async () => m.saved,
  discardShare: m.discard,
}));
import { readPendingShares } from "./pendingShares";

const read = async () => (await readPendingShares(() => true))?.map(({ id }) => id);
beforeEach(() => {
  m.saved = ["draft-1", "new-1", "draft-2", "new-2"].map((id) => ({ id }));
  m.chats = { a: { importedShareIds: ["draft-1"] }, b: { importedShareIds: ["draft-2"] }, c: {} };
  m.save.mockReset();
  m.discard.mockReset();
});

it("lists new shares and removes those that a draft already has", async () => {
  expect(await read()).toEqual(["new-1", "new-2"]);
  expect(m.save.mock.calls.map(([chat, share]) => [chat, share])).toEqual([
    ["a", "draft-1"],
    ["b", "draft-2"],
  ]);
  expect(m.discard.mock.calls).toEqual([["draft-1"], ["draft-2"]]);
});

it("still lists the others when one share cannot be saved or removed", async () => {
  m.save.mockRejectedValueOnce(new Error("disk full"));
  expect(await read()).toEqual(["new-1", "new-2"]);
  // Its source stays while the draft is not saved.
  expect(m.discard.mock.calls).toEqual([["draft-2"]]);

  m.discard.mockRejectedValueOnce(new Error("busy"));
  expect(await read()).toEqual(["new-1", "new-2"]);
});

it("stops when the gateway changed meanwhile", async () => {
  let current = true;
  m.save.mockImplementationOnce(async () => {
    current = false;
  });
  expect(await readPendingShares(() => current)).toBeNull();
  expect(m.discard).not.toHaveBeenCalled();
});
