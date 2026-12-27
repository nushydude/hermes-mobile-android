import { test } from "node:test";
import assert from "node:assert/strict";
import { compare, toBaseline } from "./compare.mjs";

const rows = (writes, size) => [
  ["Send", "writes", writes],
  ["Send", "chars", size],
];
const baseline = toBaseline(rows(2, 1000));

test("lets small changes in size pass, and names every other one", () => {
  assert.deepEqual(compare(rows(2, 1050), baseline), { worse: [], better: [] });
  assert.deepEqual(compare(rows(3, 1051), baseline).worse, [
    "Send: writes: 2 -> 3",
    "Send: chars: 1000 -> 1051",
  ]);
  assert.deepEqual(compare(rows(1, 900), baseline), {
    worse: [],
    better: ["Send: writes: 2 -> 1", "Send: chars: 1000 -> 900"],
  });
  // What cost nothing must go on costing nothing.
  assert.deepEqual(compare(rows(1, 0), toBaseline(rows(0, 0))).worse, ["Send: writes: 0 -> 1"]);
});

test("fails when the baseline has other rows than the benchmark", () => {
  const { worse } = compare([["Send", "writes", 2], ["Open", "chars", 0]], baseline);
  assert.deepEqual(worse, ["Open: chars is not in the baseline", "Send: chars is no longer measured"]);
});
