import type { GatewayEvent } from "@hermes-mobile/protocol";
import { describe, expect, it } from "vitest";
import { appendActivity } from "../state/reducer";
import { activityRows, objectKey } from "./activityRows";

const event = (type: string, payload: object, more: object = {}) =>
  ({ type, payload: { turn_id: "t1", ...payload }, ...more }) as unknown as GatewayEvent;
const add = (blocks: GatewayEvent[], ...events: GatewayEvent[]) =>
  events.reduce(appendActivity, blocks);

describe("activityRows", () => {
  const start = add(
    [],
    event("reasoning.delta", { text: "First" }),
    event("tool.start", { tool_call_id: "a", name: "read" }),
  );
  it("keeps the same array while text arrives for a card that is there", () => {
    const rows = activityRows(true);
    const before = rows(start);
    expect(before.map((row) => row.key)).toEqual(["b:t1:reasoning", "b:t1:a"]);
    const more = add(
      start,
      event("reasoning.delta", { text: " second" }),
      event("tool.delta", { tool_call_id: "a", percent: 40 }),
    );
    expect(more).not.toBe(start);
    expect(rows(more)).toBe(before);
  });
  it("adds a row for a new card and keeps the others", () => {
    const rows = activityRows(true);
    const before = rows(start);
    const after = rows(add(start, event("tool.start", { tool_call_id: "b", name: "write" })));
    expect(after.map((row) => row.index)).toEqual([0, 1, 2]);
    expect(after.slice(0, 2)).toEqual(before);
    expect(after[0]).toBe(before[0]);
    expect(rows([])).toEqual([]);
    expect(rows(undefined)).toEqual([]);
  });
  it("points at the event in the chat when others before it are hidden", () => {
    const rows = activityRows(false)(add(start, event("status.update", {}, { seq: 7 })));
    expect(rows).toEqual([{ key: "b:t1:7", kind: "activity", index: 2 }]);
  });
});

it("objectKey is the same for the same object only", () => {
  const value = {};
  expect(objectKey(value)).toBe(objectKey(value));
  expect(objectKey({})).not.toBe(objectKey(value));
  expect(objectKey("x")).toBe("x");
});
